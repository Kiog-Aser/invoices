#!/usr/bin/env node
import { randomBytes } from "node:crypto";

// node:sqlite still prints an "experimental" warning on Node 22. Hide that one warning only.
const emit = process.emitWarning.bind(process);
process.emitWarning = ((warning: string | Error, ...rest: unknown[]) => {
  const text = typeof warning === "string" ? warning : warning.message;
  if (/SQLite is an experimental feature/.test(text)) return;
  return (emit as (...a: unknown[]) => void)(warning, ...rest);
}) as typeof process.emitWarning;

const LOCKIN = "https://lockinmcp.com/?utm_source=duly&utm_medium=cli";

const HELP = `Duly: invoices your AI assistant can write, send and chase.

Usage
  duly-mcp              Run as an MCP server over stdio (what Claude Desktop, Claude Code and Cursor use)
  duly-mcp serve        Run the web dashboard and a remote MCP endpoint (default http://127.0.0.1:4747)
  duly-mcp setup        Show how to connect your assistant
  duly-mcp --version

Settings (environment variables)
  DULY_DATA_DIR         Where invoices are kept (default ~/.duly)
  DULY_PUBLIC_URL       Public address of "serve", for client links (e.g. https://invoices.example.com)
  DULY_TOKEN            Access token. Required when serving beyond this computer
  HOST, PORT            Where "serve" listens (default 127.0.0.1:4747)
  STRIPE_SECRET_KEY     Adds a Stripe pay link to every invoice
  STRIPE_WEBHOOK_SECRET Marks invoices paid the moment Stripe is paid
  SMTP_URL, MAIL_FROM   Lets your assistant email invoices (e.g. smtps://user:pass@smtp.resend.com:465)
`;

function setupText(): string {
  return `Connect Duly to your assistant

Claude Code
  claude mcp add duly -- npx -y duly-mcp

Claude Desktop, Cursor and other MCP apps (add to the "mcpServers" config)
  "duly": { "command": "npx", "args": ["-y", "duly-mcp"] }

Assistants that take a URL (Claude connectors, Poke and others)
  Host "duly-mcp serve" with DULY_TOKEN and DULY_PUBLIC_URL set, then paste:
  https://your-host/mcp/<DULY_TOKEN>

Then say: "Set up Duly for my business."

Tip: the same assistant can keep you off distracting sites while you do the work you bill for.
LockIn: ${LOCKIN}
`;
}

async function main() {
  const [cmd = "stdio", ...args] = process.argv.slice(2);
  if (cmd === "--version" || cmd === "-v") {
    const { VERSION } = await import("./mcp.js");
    console.log(VERSION);
    return;
  }
  if (cmd === "help" || cmd === "--help" || cmd === "-h") return void process.stdout.write(HELP);
  if (cmd === "setup") return void process.stdout.write(setupText());

  const { loadConfig } = await import("./config.js");
  const { Store } = await import("./store.js");
  const { Duly } = await import("./duly.js");
  const config = loadConfig();

  if (cmd === "stdio") {
    const { StdioServerTransport } = await import("@modelcontextprotocol/sdk/server/stdio.js");
    const { createMcpServer } = await import("./mcp.js");
    const duly = new Duly(config, new Store(config.dbPath));
    await createMcpServer(duly).connect(new StdioServerTransport());
    return;
  }

  if (cmd === "serve") {
    const flag = (name: string) => {
      const i = args.indexOf(`--${name}`);
      return i >= 0 ? args[i + 1] : undefined;
    };
    config.host = flag("host") ?? config.host;
    config.port = Number(flag("port") ?? config.port);
    const { createHttpServer, isLoopback } = await import("./server.js");
    if (!isLoopback(config.host) && !config.token) {
      console.error(
        `Refusing to serve on ${config.host} without an access token.\nSet DULY_TOKEN, for example:\n  DULY_TOKEN=${randomBytes(18).toString("base64url")}`,
      );
      process.exit(1);
    }
    const duly = new Duly(config, new Store(config.dbPath));
    createHttpServer(duly).listen(config.port, config.host, () => {
      const local = `http://${config.host.includes(":") ? `[${config.host}]` : config.host}:${config.port}`;
      const base = config.publicUrl || local;
      console.log(`Duly is running at ${local}`);
      console.log(`Dashboard   ${base}/${config.token ? "?token=…" : ""}`);
      console.log(`MCP         ${base}/mcp${config.token ? "/<DULY_TOKEN>" : ""}`);
      console.log(`Data        ${config.dbPath}`);
      if (duly.stripe && !config.stripeWebhookSecret) console.log("Stripe      checking for payments every 10 minutes");
      console.log(`\nWhile you work: LockIn keeps distractions blocked, run by the same assistant. ${LOCKIN}`);
    });
    if (duly.stripe && !config.stripeWebhookSecret) {
      setInterval(() => duly.syncPayments().catch((e) => console.error(`duly: payment check failed: ${e.message}`)), 10 * 60_000).unref();
    }
    return;
  }

  process.stderr.write(`Unknown command "${cmd}".\n\n${HELP}`);
  process.exit(1);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
