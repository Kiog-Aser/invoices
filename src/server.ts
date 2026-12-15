import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { fileURLToPath } from "node:url";
import type { Duly } from "./duly.js";
import { createMcpServer } from "./mcp.js";
import { DulyError } from "./store.js";
import { verifyStripeSignature } from "./stripe.js";
import { clientView, dashboard, detail, locked, notFound } from "./web/pages.js";

const FONT_DIR = fileURLToPath(new URL("../assets/fonts/", import.meta.url));
const FONTS = new Set([
  "Inter_400Regular.ttf",
  "Inter_500Medium.ttf",
  "Inter_600SemiBold.ttf",
  "Newsreader_500Medium.ttf",
  "JetBrainsMono_400Regular.ttf",
]);
const LOOPBACK = new Set(["127.0.0.1", "::1", "localhost"]);

export function isLoopback(host: string) {
  return LOOPBACK.has(host);
}

function same(a: string, b: string) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

async function readBody(req: IncomingMessage, limit = 1_000_000): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > limit) throw new DulyError("Request too large");
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function send(res: ServerResponse, status: number, body: string | Buffer, type = "text/html; charset=utf-8", headers: Record<string, string> = {}) {
  res.writeHead(status, {
    "Content-Type": type,
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    ...headers,
  });
  res.end(body);
}

function cookie(req: IncomingMessage, name: string): string {
  const raw = req.headers.cookie ?? "";
  for (const part of raw.split(/;\s*/)) {
    const i = part.indexOf("=");
    if (part.slice(0, i) === name) return decodeURIComponent(part.slice(i + 1));
  }
  return "";
}

export function createHttpServer(duly: Duly): Server {
  const { token } = duly.config;

  const authorized = (req: IncomingMessage, url: URL, pathToken = "") => {
    if (!token) {
      // No token: only allow requests that really come to localhost (stops DNS rebinding).
      const host = (req.headers.host ?? "").replace(/:\d+$/, "").replace(/^\[|\]$/g, "");
      return isLoopback(host);
    }
    const bearer = (req.headers.authorization ?? "").replace(/^Bearer\s+/i, "");
    return [bearer, pathToken, url.searchParams.get("token") ?? "", cookie(req, "duly_token")].some((t) => t && same(t, token));
  };

  const handleMcp = async (req: IncomingMessage, res: ServerResponse) => {
    const body = req.method === "POST" ? JSON.parse((await readBody(req)) || "null") : undefined;
    const server = createMcpServer(duly);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on("close", () => {
      transport.close();
      server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(req, res, body);
  };

  const pdf = async (res: ServerResponse, ref: { number?: string; publicId?: string }) => {
    const inv = ref.publicId ? duly.store.getByPublicId(ref.publicId) : duly.store.getInvoice(ref.number!);
    if (!inv) return send(res, 404, notFound());
    const view = duly.store.view(inv);
    const { buffer } = await duly.pdf(view);
    send(res, 200, buffer, "application/pdf", { "Content-Disposition": `inline; filename="${view.number}.pdf"` });
  };

  const logo = (res: ServerResponse) => {
    const path = duly.store.getBusiness().logoPath;
    if (!path || !existsSync(path)) return send(res, 404, "");
    const type = /\.png$/i.test(path) ? "image/png" : /\.jpe?g$/i.test(path) ? "image/jpeg" : /\.svg$/i.test(path) ? "image/svg+xml" : "";
    if (!type) return send(res, 404, "");
    send(res, 200, readFileSync(path), type, { "Cache-Control": "public, max-age=3600" });
  };

  return createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    const path = url.pathname;
    try {
      if (path === "/healthz") return send(res, 200, "ok", "text/plain");

      if (path.startsWith("/assets/fonts/")) {
        const file = path.slice("/assets/fonts/".length);
        if (!FONTS.has(file)) return send(res, 404, "");
        return send(res, 200, readFileSync(FONT_DIR + file), "font/ttf", { "Cache-Control": "public, max-age=31536000, immutable" });
      }

      const mcp = /^\/mcp(?:\/([\w-]+))?\/?$/.exec(path);
      if (mcp) {
        if (!authorized(req, url, mcp[1])) return send(res, 401, JSON.stringify({ error: "unauthorized" }), "application/json");
        return await handleMcp(req, res);
      }

      if (path === "/webhooks/stripe" && req.method === "POST") {
        const secret = duly.config.stripeWebhookSecret;
        const payload = await readBody(req);
        if (!secret || !verifyStripeSignature(payload, String(req.headers["stripe-signature"] ?? ""), secret)) {
          return send(res, 400, "bad signature", "text/plain");
        }
        duly.handleStripeEvent(JSON.parse(payload));
        return send(res, 200, "{}", "application/json");
      }

      // ---- public client pages (the unguessable id is the access)
      const pub = /^\/i\/([\w-]{16})(\.pdf|\/logo)?$/.exec(path);
      if (pub) {
        const inv = duly.store.getByPublicId(pub[1]);
        if (!inv || inv.status === "draft") return send(res, 404, notFound());
        if (pub[2] === ".pdf") return await pdf(res, { publicId: pub[1] });
        if (pub[2] === "/logo") return logo(res);
        return send(res, 200, clientView(duly, duly.store.view(inv)));
      }

      // ---- the owner's dashboard
      if (!authorized(req, url)) return send(res, 401, locked());
      const fromQuery = url.searchParams.get("token");
      if (token && fromQuery && same(fromQuery, token)) {
        url.searchParams.delete("token");
        const secure = (req.headers["x-forwarded-proto"] ?? "") === "https" ? "; Secure" : "";
        return send(res, 303, "", "text/plain", {
          Location: url.pathname + (url.search || ""),
          "Set-Cookie": `duly_token=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000${secure}`,
        });
      }
      if (path === "/") {
        const show = url.searchParams.get("show");
        const filter = (["unpaid", "overdue", "draft", "paid"] as const).find((f) => f === show) ?? "all";
        return send(res, 200, dashboard(duly, filter));
      }
      if (path === "/logo") return logo(res);
      const inv = /^\/invoices\/([^/]+?)(\.pdf)?$/.exec(path);
      if (inv) {
        const ref = decodeURIComponent(inv[1]);
        if (inv[2]) return await pdf(res, { number: ref });
        return send(res, 200, detail(duly, duly.store.view(duly.store.getInvoice(ref))));
      }
      return send(res, 404, notFound());
    } catch (err) {
      if (err instanceof DulyError) return send(res, 404, notFound());
      process.stderr.write(`duly: ${(err as Error).stack ?? err}\n`);
      if (!res.headersSent) send(res, 500, "Something went wrong", "text/plain");
    }
  });
}

