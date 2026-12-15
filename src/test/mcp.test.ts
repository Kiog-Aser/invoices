import assert from "node:assert/strict";
import { test } from "node:test";
import { request } from "node:http";
import type { AddressInfo } from "node:net";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { Duly } from "../duly.js";
import { createMcpServer } from "../mcp.js";
import { createHttpServer } from "../server.js";
import { fresh } from "./helpers.js";

type Content = { type: string; text?: string; uri?: string }[];

async function connect(duly: Duly) {
  const [a, b] = InMemoryTransport.createLinkedPair();
  await createMcpServer(duly).connect(a);
  const client = new Client({ name: "test", version: "1" });
  await client.connect(b);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = await client.callTool({ name, arguments: args });
    return { text: (r.content as Content).map((c) => c.text ?? "").join("\n"), content: r.content as Content, isError: Boolean(r.isError) };
  };
  return { client, call };
}

test("mcp: an assistant can set up, invoice, and ask who owes money", async () => {
  const { config, store } = fresh();
  store.updateBusiness({ name: "" });
  const duly = new Duly(config, store, { mailer: null, stripe: null });
  const { client, call } = await connect(duly);

  const tools = (await client.listTools()).tools.map((t) => t.name);
  for (const name of ["create_invoice", "send_invoice", "who_owes_me", "mark_paid", "setup_business"]) assert.ok(tools.includes(name), name);

  const early = await call("create_invoice", { client: "Acme", items: [{ description: "x", unit_price: 1 }] });
  assert.ok(early.isError);
  assert.match(early.text, /Set up the business first/);

  await call("setup_business", { name: "Northwind Studio", email: "hello@northwind.studio", currency: "eur", locale: "en-IE" });
  const created = await call("create_invoice", {
    client: "Brightside Ltd",
    client_email: "accounts@brightside.io",
    items: [
      { description: "Website redesign", unit_price: 3200 },
      { description: "Support", quantity: 6, unit_price: 120 },
    ],
    tax_rate: 23,
  });
  assert.equal(created.isError, false, created.text);
  assert.match(created.text, /Draft ready/);
  assert.match(created.text, /INV-0001 · Draft \(not sent\) · Brightside Ltd/);
  assert.match(created.text, /Total €4,821\.60 EUR/);
  const link = created.content.find((c) => c.type === "resource_link");
  assert.ok(link?.uri?.startsWith("file://") && link.uri.endsWith("INV-0001.pdf"));

  const send = await call("send_invoice", { invoice: "INV-0001" });
  assert.ok(send.isError);
  assert.match(send.text, /Email isn't set up/);

  await call("mark_sent", { invoice: "inv-0001" });
  const owes = await call("who_owes_me");
  assert.match(owes.text, /Outstanding: €4,821\.60 EUR/);
  assert.match(owes.text, /Brightside Ltd: INV-0001/);

  const paid = await call("mark_paid", { invoice: "INV-0001" });
  assert.match(paid.text, /Paid/);
  assert.match((await call("who_owes_me")).text, /Outstanding: nothing/);

  // ambiguous client names are not guessed
  store.addClient({ name: "Brightside Labs" });
  const amb = await call("create_invoice", { client: "brightside", items: [{ description: "x", unit_price: 1 }] });
  assert.ok(amb.isError);
  assert.match(amb.text, /matches several clients/);
  await client.close();
});

test("http: token protects the dashboard and MCP; client links are public", async () => {
  const { config, store } = fresh();
  const duly = new Duly({ ...config, token: "secret-token-123", publicUrl: "http://example.test" }, store, { mailer: null, stripe: null });
  const c = store.addClient({ name: "Acme", email: "a@acme.test" });
  const draft = store.createInvoice({ clientId: c.id, items: [{ description: "Build", unitPrice: 500 }] });

  const server = createHttpServer(duly).listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    assert.equal((await fetch(`${base}/`)).status, 401);
    const login = await fetch(`${base}/?token=secret-token-123`, { redirect: "manual" });
    assert.equal(login.status, 303);
    const cookie = login.headers.get("set-cookie")!.split(";")[0];
    const dash = await fetch(`${base}/`, { headers: { cookie } });
    assert.equal(dash.status, 200);
    assert.match(await dash.text(), /Acme/);
    const pdf = await fetch(`${base}/invoices/${draft.number}.pdf`, { headers: { cookie } });
    assert.equal(pdf.headers.get("content-type"), "application/pdf");

    // drafts are not visible to clients; sent invoices are
    assert.equal((await fetch(`${base}/i/${draft.publicId}`)).status, 404);
    store.markSent(draft.id);
    const pub = await fetch(`${base}/i/${draft.publicId}`);
    assert.equal(pub.status, 200);
    assert.match(await pub.text(), /Invoice INV-0001 from Northwind Studio/);

    const rpc = { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} };
    const headers = { "content-type": "application/json", accept: "application/json, text/event-stream" };
    assert.equal((await fetch(`${base}/mcp`, { method: "POST", headers, body: JSON.stringify(rpc) })).status, 401);
    const init = {
      jsonrpc: "2.0",
      id: 0,
      method: "initialize",
      params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } },
    };
    const ok = await fetch(`${base}/mcp/secret-token-123`, { method: "POST", headers, body: JSON.stringify(init) });
    assert.equal(ok.status, 200);
    const body = (await ok.json()) as { result: { serverInfo: { name: string } } };
    assert.equal(body.result.serverInfo.name, "duly");
  } finally {
    server.close();
  }
});

test("http: without a token only localhost requests get in", async () => {
  const { config, store } = fresh();
  const duly = new Duly(config, store, { mailer: null, stripe: null });
  const server = createHttpServer(duly).listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const port = (server.address() as AddressInfo).port;
  try {
    assert.equal((await fetch(`http://127.0.0.1:${port}/`)).status, 200);
    // fetch() won't fake a Host header, so use node:http for the DNS-rebinding case
    const status = await new Promise<number>((resolve, reject) =>
      request({ host: "127.0.0.1", port, path: "/", headers: { host: "evil.example" } }, (res) => {
        res.resume();
        resolve(res.statusCode ?? 0);
      })
        .on("error", reject)
        .end(),
    );
    assert.equal(status, 401);
  } finally {
    server.close();
  }
});
