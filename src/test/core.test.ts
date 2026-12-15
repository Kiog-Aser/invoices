import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fresh } from "./helpers.js";
import { loadConfig } from "../config.js";
import { addDays, today } from "../dates.js";
import { Duly, type Mail } from "../duly.js";
import { formatMoney, toMinor, totals } from "../money.js";
import { Store } from "../store.js";
import { Stripe, verifyStripeSignature } from "../stripe.js";


test("money: minor units, rounding and zero-decimal currencies", () => {
  assert.equal(toMinor(1200.5, "USD"), 120050);
  assert.equal(toMinor(0.1 + 0.2, "EUR"), 30);
  assert.equal(toMinor(1500, "JPY"), 1500);
  const t = totals([{ quantity: 3, unitAmount: 3333 }, { quantity: 1.5, unitAmount: 1001 }], 10);
  assert.deepEqual(t, { subtotal: 9999 + 1502, tax: 1150, total: 12651 });
  assert.equal(formatMoney(120050, "USD"), "$1,200.50");
});

test("store: numbering, drafts, payments and the summary", () => {
  const { store } = fresh();
  const acme = store.addClient({ name: "Acme Inc", email: "ap@acme.test" });
  const a = store.createInvoice({ clientId: acme.id, items: [{ description: "Logo", unitPrice: 800 }] });
  const b = store.createInvoice({ clientId: acme.id, items: [{ description: "Site", quantity: 10, unitPrice: 95 }], taxRate: 10 });
  assert.equal(a.number, "INV-0001");
  assert.equal(b.number, "INV-0002");
  assert.equal(b.total, 104500);
  assert.equal(a.dueDate, addDays(today(), 14));

  // deleting the newest draft gives its number back
  store.deleteDraft(b.number);
  const c = store.createInvoice({ clientId: acme.id, items: [{ description: "Site", unitPrice: 950 }] });
  assert.equal(c.number, "INV-0002");

  // drafts can be edited, sent invoices cannot
  store.updateDraft(a.id, { items: [{ description: "Logo and icon", unitPrice: 900 }] });
  assert.equal(store.view(store.getInvoice(a.id)).total, 90000);
  store.markSent(a.id);
  assert.throws(() => store.updateDraft(a.id, { notes: "x" }), /can't be edited/);
  assert.throws(() => store.deleteDraft(a.id), /Void it/);

  // an old sent invoice is overdue
  const old = store.createInvoice({
    clientId: acme.id,
    issueDate: addDays(today(), -40),
    dueInDays: 30,
    items: [{ description: "Retainer", unitPrice: 2000 }],
  });
  store.markSent(old.id);
  const s = store.summary();
  assert.equal(s.outstanding.USD, 90000 + 200000);
  assert.equal(s.overdue.USD, 200000);
  assert.equal(s.overdueInvoices[0].daysOverdue, 10);
  assert.equal(s.drafts.length, 1);

  store.markPaid(old.number);
  assert.equal(store.summary().paidThisYear.USD, 200000);
  assert.equal(store.listInvoices({ status: "overdue" }).length, 0);

  const copy = store.duplicate(old.id, today());
  assert.equal(copy.status, "draft");
  assert.equal(copy.total, 200000);
  assert.equal(copy.dueDate, addDays(today(), 30));
});

test("store: validation and client lookup", () => {
  const { store } = fresh();
  assert.throws(() => store.updateBusiness({ currency: "XYZ1" }), /currency/);
  const one = store.addClient({ name: "Brightside Ltd", email: "accounts@brightside.io" });
  store.addClient({ name: "Bright Ideas" });
  assert.equal(store.findClients("brightside").length, 1);
  assert.equal(store.findClients("accounts@brightside.io")[0].id, one.id);
  assert.equal(store.findClients("bright").length, 2);
  assert.throws(() => store.createInvoice({ clientId: one.id, items: [] }), /at least one/);
  assert.throws(
    () => store.createInvoice({ clientId: one.id, items: [{ description: "x", unitPrice: 1 }], issueDate: "2026-02-01", dueDate: "2026-01-01" }),
    /before the issue date/,
  );
});

test("duly: sending emails the PDF and marks the invoice sent", async () => {
  const { config, store } = fresh();
  const outbox: Mail[] = [];
  const duly = new Duly({ ...config, publicUrl: "https://inv.example.com" }, store, {
    mailer: async (m) => void outbox.push(m),
    stripe: null,
  });
  const client = store.addClient({ name: "Dana Reyes", email: "dana@example.com" });
  const inv = store.createInvoice({ clientId: client.id, items: [{ description: "Workshop", unitPrice: 1500 }] });
  const { invoice } = await duly.send(inv.id);
  assert.equal(invoice.status, "sent");
  assert.equal(outbox.length, 1);
  assert.equal(outbox[0].to, "dana@example.com");
  assert.equal(outbox[0].subject, "Invoice INV-0001 from Northwind Studio");
  assert.match(outbox[0].text, /^Hi Dana,/);
  assert.match(outbox[0].text, /View invoice: https:\/\/inv\.example\.com\/i\//);
  assert.equal(outbox[0].attachments[0].content.subarray(0, 4).toString(), "%PDF");

  await duly.remind(inv.id);
  assert.match(outbox[1].text, /A quick reminder/);
});

test("duly: without email set up, sending says so", async () => {
  const { config, store } = fresh();
  const duly = new Duly(config, store, { mailer: null, stripe: null });
  const client = store.addClient({ name: "Kai", email: "kai@example.com" });
  const inv = store.createInvoice({ clientId: client.id, items: [{ description: "Audit", unitPrice: 300 }] });
  await assert.rejects(duly.send(inv.id), /Email isn't set up/);
  assert.equal(store.getInvoice(inv.id).status, "draft");
});

test("stripe: payment links, sync and webhooks mark invoices paid", async () => {
  const { config, store } = fresh();
  const calls: { url: string; body: string }[] = [];
  const fakeFetch = (async (url: string, init: RequestInit) => {
    calls.push({ url, body: String(init.body ?? "") });
    const json = url.includes("/prices")
      ? { id: "price_1" }
      : url.endsWith("/payment_links")
        ? { id: "plink_1", url: "https://buy.stripe.com/test_1" }
        : url.includes("/checkout/sessions")
          ? { data: [{ payment_status: "paid", created: Date.UTC(2026, 11, 20) / 1000 }] }
          : {};
    return new Response(JSON.stringify(json), { status: 200 });
  }) as typeof fetch;
  const duly = new Duly({ ...config, stripeWebhookSecret: "whsec_test" }, store, {
    stripe: new Stripe("sk_test", fakeFetch),
    mailer: null,
  });
  const client = store.addClient({ name: "Acme" });
  const inv = store.createInvoice({ clientId: client.id, items: [{ description: "Build", unitPrice: 1234.56 }] });
  const { invoice } = await duly.preview(inv.id);
  assert.equal(invoice.paymentLinkUrl, "https://buy.stripe.com/test_1");
  assert.match(calls[0].body, /unit_amount=123456/);
  assert.match(calls[1].body, /restrictions%5Bcompleted_sessions%5D%5Blimit%5D=1/);

  store.markSent(inv.id);
  const paid = await duly.syncPayments();
  assert.equal(paid.length, 1);
  assert.equal(store.getInvoice(inv.id).paidAt, "2026-12-20");

  // webhook path, on a second invoice
  const inv2 = store.createInvoice({ clientId: client.id, items: [{ description: "More", unitPrice: 10 }] });
  store.setPaymentLink(inv2.id, "https://buy.stripe.com/x", "plink_2");
  store.markSent(inv2.id);
  const marked = duly.handleStripeEvent({
    type: "checkout.session.completed",
    data: { object: { payment_status: "paid", payment_link: "plink_2", created: Date.UTC(2026, 11, 21) / 1000 } },
  });
  assert.equal(marked?.number, inv2.number);
  assert.equal(store.getInvoice(inv2.id).status, "paid");
});

test("stripe: webhook signatures", () => {
  const payload = '{"id":"evt_1"}';
  const t = Math.floor(Date.now() / 1000);
  const sig = createHmac("sha256", "whsec_x").update(`${t}.${payload}`).digest("hex");
  assert.equal(verifyStripeSignature(payload, `t=${t},v1=${sig}`, "whsec_x"), true);
  assert.equal(verifyStripeSignature(payload, `t=${t},v1=${sig}`, "whsec_other"), false);
  assert.equal(verifyStripeSignature(payload, `t=${t - 3600},v1=${sig}`, "whsec_x"), false);
});
