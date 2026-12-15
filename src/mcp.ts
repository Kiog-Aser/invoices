import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import { formatDate } from "./dates.js";
import type { Duly } from "./duly.js";
import { formatMoney, formatQuantity, lineTotal } from "./money.js";
import { DESIGNS, DulyError, type Client, type InvoiceView } from "./store.js";

export const VERSION = "0.1.0";

const INSTRUCTIONS = `Duly keeps the user's invoices, clients and payments.
- First use: if get_business shows no business name, ask the user for their business name, email and currency, then call setup_business.
- To bill someone, call create_invoice. It returns a draft with a PDF. Show the user the client, line items and total, and ask whether to send it.
- Only call send_invoice or send_reminder after the user has approved that specific invoice in this conversation. Never send on your own initiative.
- Prices are in normal units (1200.50 means 1,200.50), not cents.
- For "who owes me", "what's overdue" or "how much did I make", call who_owes_me or list_invoices.
- Sent invoices can't be edited. To change one, void it and create a new one.`;

type Text = { type: "text"; text: string };
type Link = { type: "resource_link"; uri: string; name: string; mimeType: string; description?: string };

export function createMcpServer(duly: Duly): McpServer {
  const server = new McpServer({ name: "duly", version: VERSION }, { instructions: INSTRUCTIONS });
  const store = duly.store;

  const ok = (text: string, extra: Link[] = []) => ({ content: [{ type: "text", text } as Text, ...extra] });
  const run =
    <A,>(fn: (args: A) => Promise<{ content: (Text | Link)[] }> | { content: (Text | Link)[] }) =>
    async (args: A) => {
      try {
        return await fn(args);
      } catch (err) {
        if (err instanceof DulyError || err instanceof Error) {
          return { content: [{ type: "text" as const, text: err.message }], isError: true };
        }
        throw err;
      }
    };

  const money = (minor: number, currency: string) => formatMoney(minor, currency, store.getBusiness().locale);
  const date = (d: string) => formatDate(d, store.getBusiness().locale);

  const statusLabel = (inv: InvoiceView) =>
    inv.status === "sent"
      ? inv.overdue
        ? `Overdue ${inv.daysOverdue} day${inv.daysOverdue === 1 ? "" : "s"}`
        : "Sent, unpaid"
      : inv.status === "paid"
        ? `Paid ${date(inv.paidAt)}`
        : inv.status === "void"
          ? "Void"
          : "Draft (not sent)";

  const describe = (inv: InvoiceView, pdfPath?: string) => {
    const b = store.getBusiness();
    const lines = [
      `${inv.number} · ${statusLabel(inv)} · ${inv.client.name}`,
      `Total ${money(inv.total, inv.currency)} ${inv.currency}` +
        (inv.tax ? ` (${money(inv.subtotal, inv.currency)} + ${formatQuantity(inv.taxRate)}% tax ${money(inv.tax, inv.currency)})` : ""),
      `Issued ${date(inv.issueDate)} · Due ${date(inv.dueDate)}`,
      "Items:",
      ...inv.items.map(
        (it) =>
          `- ${it.description}: ${formatQuantity(it.quantity, b.locale)} × ${money(it.unitAmount, inv.currency)} = ${money(lineTotal(it), inv.currency)}`,
      ),
    ];
    if (inv.notes) lines.push(`Notes: ${inv.notes}`);
    const pay = inv.paymentLinkUrl || b.paymentUrl;
    if (pay && inv.status !== "paid") lines.push(`Pay link: ${pay}`);
    const links = duly.links(inv);
    if (links) lines.push(`Client view: ${links.view}`, `PDF: ${links.pdf}`);
    else if (pdfPath) lines.push(`PDF: ${pdfPath}`);
    if (!inv.client.email && inv.status === "draft") lines.push(`${inv.client.name} has no email yet; it's needed to send.`);
    return lines.join("\n");
  };

  const pdfLink = (inv: InvoiceView, path: string): Link => {
    const links = duly.links(inv);
    return {
      type: "resource_link",
      uri: links ? links.pdf : pathToFileURL(path).href,
      name: `${inv.number}.pdf`,
      mimeType: "application/pdf",
      description: `Invoice ${inv.number} for ${inv.client.name}`,
    };
  };

  const resolveClient = (query: string, create?: Partial<Client>): Client => {
    const found = store.findClients(query);
    if (found.length === 1) return found[0];
    if (found.length > 1) {
      throw new DulyError(
        `"${query}" matches several clients: ${found.map((c) => `${c.name}${c.email ? ` <${c.email}>` : ""} (id ${c.id})`).join("; ")}. Pass the id.`,
      );
    }
    if (create) return store.addClient({ ...create, name: query });
    throw new DulyError(`No client matches "${query}". Use list_clients to see them, or add_client.`);
  };

  const businessText = () => {
    const b = store.getBusiness();
    if (!b.name) return "No business set up yet. Ask the user for their business name, email and currency, then call setup_business.";
    return [
      `${b.name}${b.email ? ` <${b.email}>` : ""}`,
      b.address && `Address: ${b.address.replace(/\n/g, ", ")}`,
      b.taxId && `Tax ID: ${b.taxId}`,
      `Currency ${b.currency} · Locale ${b.locale} · Payment terms ${b.paymentTermsDays} days`,
      `Next invoice number: ${b.invoicePrefix}${String(b.nextNumber).padStart(4, "0")}`,
      `Design: ${b.design}, accent ${b.accentColor}${b.logoPath ? `, logo ${b.logoPath}` : ""}`,
      b.bankDetails ? `Bank details: ${b.bankDetails.replace(/\n/g, " / ")}` : "No bank details on invoices yet.",
      duly.stripe ? "Stripe connected: invoices get a pay link." : b.paymentUrl ? `Pay link on every invoice: ${b.paymentUrl}` : "No online payment set up.",
      duly.mailer ? "Email sending is set up." : "Email sending isn't set up; the user sends PDFs themselves.",
    ]
      .filter(Boolean)
      .join("\n");
  };

  // ---------------- business ----------------

  server.registerTool(
    "get_business",
    {
      title: "Get business profile",
      description: "Shows the user's business details that appear on invoices, and what is set up (payments, email).",
      annotations: { readOnlyHint: true },
    },
    run(async () => ok(businessText())),
  );

  server.registerTool(
    "setup_business",
    {
      title: "Set up business profile",
      description: "Saves the user's business details shown on every invoice. Only pass the fields the user gave you.",
      inputSchema: {
        name: z.string().optional().describe("Business or trading name"),
        email: z.string().optional().describe("Email clients reply to"),
        address: z.string().optional().describe("Postal address, lines separated by \\n"),
        tax_id: z.string().optional().describe("VAT, ABN, EIN or similar, with its label, e.g. 'VAT GB123456789'"),
        currency: z.string().optional().describe("Default ISO currency code, e.g. USD, EUR, AUD"),
        locale: z.string().optional().describe("Formatting locale, e.g. en-US, en-GB, de-DE"),
        payment_terms_days: z.number().int().optional().describe("Default days until an invoice is due"),
        invoice_prefix: z.string().optional().describe("Prefix for invoice numbers, e.g. 'INV-' or '2026-'"),
        next_number: z.number().int().positive().optional().describe("Next invoice number, when moving from another tool"),
        bank_details: z.string().optional().describe("Bank transfer details printed on invoices"),
        payment_url: z.string().optional().describe("A pay link to print on every invoice when Stripe isn't connected"),
        footer: z.string().optional().describe("Small print at the bottom of every page"),
        design: z.enum(DESIGNS as [string, ...string[]]).optional().describe("Invoice design: clean, serif or mono"),
        accent_color: z.string().optional().describe("Hex colour for the pay button, e.g. #0f5c4d"),
        logo_path: z.string().optional().describe("Path to a PNG or JPEG logo on this computer"),
      },
    },
    run(async (a) => {
      store.updateBusiness({
        name: a.name,
        email: a.email,
        address: a.address,
        taxId: a.tax_id,
        currency: a.currency,
        locale: a.locale,
        paymentTermsDays: a.payment_terms_days,
        invoicePrefix: a.invoice_prefix,
        nextNumber: a.next_number,
        bankDetails: a.bank_details,
        paymentUrl: a.payment_url,
        footer: a.footer,
        design: a.design as never,
        accentColor: a.accent_color,
        logoPath: a.logo_path,
      });
      return ok(`Saved.\n${businessText()}`);
    }),
  );

  // ---------------- clients ----------------

  server.registerTool(
    "list_clients",
    { title: "List clients", description: "Lists all clients.", annotations: { readOnlyHint: true } },
    run(async () => {
      const list = store.listClients();
      if (!list.length) return ok("No clients yet.");
      return ok(list.map((c) => `- ${c.name}${c.email ? ` <${c.email}>` : ""} (id ${c.id})`).join("\n"));
    }),
  );

  const clientFields = {
    email: z.string().optional(),
    address: z.string().optional().describe("Postal address, lines separated by \\n"),
    tax_id: z.string().optional(),
    currency: z.string().optional().describe("Bill this client in this currency instead of the default"),
    notes: z.string().optional().describe("Private notes, never printed"),
  };

  server.registerTool(
    "add_client",
    { title: "Add client", description: "Adds a client.", inputSchema: { name: z.string(), ...clientFields } },
    run(async (a) => {
      const c = store.addClient({ name: a.name, email: a.email, address: a.address, taxId: a.tax_id, currency: a.currency, notes: a.notes });
      return ok(`Added ${c.name} (id ${c.id}).`);
    }),
  );

  server.registerTool(
    "update_client",
    {
      title: "Update client",
      description: "Changes a client's details. Affects drafts and future invoices; sent invoices keep what they showed.",
      inputSchema: { client: z.string().describe("Client name, email or id"), name: z.string().optional(), ...clientFields },
    },
    run(async (a) => {
      const c = resolveClient(a.client);
      const next = store.updateClient(c.id, { name: a.name, email: a.email, address: a.address, taxId: a.tax_id, currency: a.currency, notes: a.notes });
      return ok(`Updated ${next.name}.`);
    }),
  );

  // ---------------- invoices ----------------

  const itemSchema = z.object({
    description: z.string(),
    quantity: z.number().positive().optional().describe("Defaults to 1. Hours, days or units."),
    unit_price: z.number().describe("Price per unit in normal units, e.g. 95 or 1200.50"),
  });

  server.registerTool(
    "create_invoice",
    {
      title: "Create invoice draft",
      description:
        "Creates a draft invoice and its PDF. Nothing is sent. Show the user the result and ask before calling send_invoice. If the client doesn't exist yet, it is added.",
      inputSchema: {
        client: z.string().describe("Client name, email or id"),
        client_email: z.string().optional().describe("Used when the client is new"),
        client_address: z.string().optional().describe("Used when the client is new"),
        items: z.array(itemSchema).min(1),
        due_in_days: z.number().int().min(0).optional(),
        due_date: z.string().optional().describe("YYYY-MM-DD"),
        issue_date: z.string().optional().describe("YYYY-MM-DD, defaults to today"),
        tax_rate: z.number().min(0).max(100).optional().describe("Percent, e.g. 10 for 10% GST/VAT"),
        currency: z.string().optional(),
        notes: z.string().optional().describe("Printed on the invoice, e.g. a project reference or thanks"),
      },
    },
    run(async (a) => {
      if (!store.isSetUp()) throw new DulyError("Set up the business first: ask the user for their business name, email and currency, then call setup_business.");
      const client = resolveClient(a.client, { email: a.client_email, address: a.client_address });
      const created = store.createInvoice({
        clientId: client.id,
        items: a.items.map((i) => ({ description: i.description, quantity: i.quantity, unitPrice: i.unit_price })),
        dueInDays: a.due_in_days,
        dueDate: a.due_date,
        issueDate: a.issue_date,
        taxRate: a.tax_rate,
        currency: a.currency,
        notes: a.notes,
      });
      const { invoice, pdfPath } = await duly.preview(created.id);
      return ok(`Draft ready. Ask the user to approve it before sending.\n\n${describe(invoice, pdfPath)}`, [pdfLink(invoice, pdfPath)]);
    }),
  );

  server.registerTool(
    "update_invoice",
    {
      title: "Edit draft",
      description: "Edits a draft. Passing items replaces all line items. Sent invoices can't be edited.",
      inputSchema: {
        invoice: z.string().describe("Invoice number or id"),
        client: z.string().optional(),
        items: z.array(itemSchema).min(1).optional(),
        due_in_days: z.number().int().min(0).optional(),
        due_date: z.string().optional(),
        issue_date: z.string().optional(),
        tax_rate: z.number().min(0).max(100).optional(),
        currency: z.string().optional(),
        notes: z.string().optional(),
      },
    },
    run(async (a) => {
      const updated = store.updateDraft(a.invoice, {
        clientId: a.client ? resolveClient(a.client).id : undefined,
        items: a.items?.map((i) => ({ description: i.description, quantity: i.quantity, unitPrice: i.unit_price })),
        dueInDays: a.due_in_days,
        dueDate: a.due_date,
        issueDate: a.issue_date,
        taxRate: a.tax_rate,
        currency: a.currency,
        notes: a.notes,
      });
      const { invoice, pdfPath } = await duly.preview(updated.id);
      return ok(`Updated.\n\n${describe(invoice, pdfPath)}`, [pdfLink(invoice, pdfPath)]);
    }),
  );

  server.registerTool(
    "get_invoice",
    {
      title: "Get invoice",
      description: "Shows one invoice and its PDF.",
      inputSchema: { invoice: z.string().describe("Invoice number or id") },
      annotations: { readOnlyHint: true },
    },
    run(async (a) => {
      const inv = store.view(store.getInvoice(a.invoice));
      const { path } = await duly.pdf(inv);
      return ok(describe(inv, path), [pdfLink(inv, path)]);
    }),
  );

  server.registerTool(
    "list_invoices",
    {
      title: "List invoices",
      description: "Lists invoices, newest first.",
      inputSchema: {
        status: z.enum(["draft", "sent", "paid", "void", "overdue", "unpaid"]).optional(),
        client: z.string().optional().describe("Client name, email or id"),
        limit: z.number().int().positive().max(200).optional(),
      },
      annotations: { readOnlyHint: true },
    },
    run(async (a) => {
      const list = store.listInvoices({
        status: a.status,
        clientId: a.client ? resolveClient(a.client).id : undefined,
        limit: a.limit ?? 50,
      });
      if (!list.length) return ok("No invoices match.");
      return ok(
        list
          .map((i) => `- ${i.number} · ${i.client.name} · ${money(i.total, i.currency)} ${i.currency} · ${statusLabel(i)} · due ${date(i.dueDate)}`)
          .join("\n"),
      );
    }),
  );

  server.registerTool(
    "who_owes_me",
    {
      title: "Who owes me",
      description: "Unpaid and overdue invoices with totals per currency, open drafts, and what was paid this year.",
      annotations: { readOnlyHint: true },
    },
    run(async () => {
      const s = store.summary();
      const fmt = (by: Record<string, number>) =>
        Object.entries(by)
          .map(([cur, v]) => `${money(v, cur)} ${cur}`)
          .join(" + ") || "nothing";
      const lines = [`Outstanding: ${fmt(s.outstanding)}`, `Overdue: ${fmt(s.overdue)}`];
      for (const i of s.overdueInvoices) {
        lines.push(`- ${i.client.name}: ${i.number}, ${money(i.total, i.currency)}, ${i.daysOverdue} days late`);
      }
      const notLate = s.unpaid.filter((i) => !i.overdue);
      if (notLate.length) {
        lines.push("Not due yet:");
        for (const i of notLate) lines.push(`- ${i.client.name}: ${i.number}, ${money(i.total, i.currency)}, due ${date(i.dueDate)}`);
      }
      if (s.drafts.length) lines.push(`Unsent drafts: ${s.drafts.map((d) => `${d.number} (${d.client.name})`).join(", ")}`);
      lines.push(`Paid this year: ${fmt(s.paidThisYear)}`);
      return ok(lines.join("\n"));
    }),
  );

  server.registerTool(
    "send_invoice",
    {
      title: "Send invoice",
      description:
        "Emails the invoice PDF to the client and marks it sent. Only call this after the user approved this exact invoice in the conversation.",
      inputSchema: {
        invoice: z.string().describe("Invoice number or id"),
        to: z.string().optional().describe("Override the client's email"),
        message: z.string().optional().describe("Short note from the user, in their words"),
      },
      annotations: { destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    run(async (a) => {
      const { invoice, to } = await duly.send(a.invoice, { to: a.to, message: a.message });
      return ok(`Sent ${invoice.number} to ${to}.\n\n${describe(invoice)}`);
    }),
  );

  server.registerTool(
    "send_reminder",
    {
      title: "Send payment reminder",
      description: "Emails a polite reminder with the invoice attached. Only after the user asked for it or approved it.",
      inputSchema: {
        invoice: z.string().describe("Invoice number or id"),
        message: z.string().optional().describe("The user's own wording, if they gave one"),
      },
      annotations: { destructiveHint: false, openWorldHint: true },
    },
    run(async (a) => {
      const { invoice, to } = await duly.remind(a.invoice, { message: a.message });
      return ok(`Reminder for ${invoice.number} sent to ${to}.`);
    }),
  );

  server.registerTool(
    "mark_sent",
    {
      title: "Mark as sent",
      description: "For when the user sent the PDF themselves.",
      inputSchema: { invoice: z.string() },
    },
    run(async (a) => ok(describe(store.markSent(a.invoice)))),
  );

  server.registerTool(
    "mark_paid",
    {
      title: "Mark as paid",
      description: "Records a payment the user received, e.g. by bank transfer.",
      inputSchema: { invoice: z.string(), paid_on: z.string().optional().describe("YYYY-MM-DD, defaults to today") },
    },
    run(async (a) => {
      const inv = store.markPaid(a.invoice, a.paid_on);
      if (inv.paymentLinkId) duly.stripe?.deactivate(inv.paymentLinkId).catch(() => {});
      return ok(describe(inv));
    }),
  );

  server.registerTool(
    "mark_unpaid",
    { title: "Undo paid", description: "Undoes mark_paid.", inputSchema: { invoice: z.string() } },
    run(async (a) => ok(describe(store.markUnpaid(a.invoice)))),
  );

  server.registerTool(
    "void_invoice",
    {
      title: "Void invoice",
      description: "Cancels a sent invoice but keeps it on record. Ask the user first.",
      inputSchema: { invoice: z.string() },
      annotations: { destructiveHint: true },
    },
    run(async (a) => {
      const inv = store.voidInvoice(a.invoice);
      if (inv.paymentLinkId) duly.stripe?.deactivate(inv.paymentLinkId).catch(() => {});
      return ok(`${inv.number} is void.`);
    }),
  );

  server.registerTool(
    "delete_draft",
    {
      title: "Delete draft",
      description: "Deletes an unsent draft.",
      inputSchema: { invoice: z.string() },
      annotations: { destructiveHint: true },
    },
    run(async (a) => ok(`Deleted draft ${store.deleteDraft(a.invoice)}.`)),
  );

  server.registerTool(
    "duplicate_invoice",
    {
      title: "Duplicate invoice",
      description: "Copies an invoice into a new draft dated today, e.g. for a monthly retainer.",
      inputSchema: { invoice: z.string(), issue_date: z.string().optional().describe("YYYY-MM-DD") },
    },
    run(async (a) => {
      const copy = store.duplicate(a.invoice, a.issue_date);
      const { invoice, pdfPath } = await duly.preview(copy.id);
      return ok(`New draft. Ask the user to approve it before sending.\n\n${describe(invoice, pdfPath)}`, [pdfLink(invoice, pdfPath)]);
    }),
  );

  server.registerTool(
    "sync_payments",
    {
      title: "Check Stripe for payments",
      description: "Asks Stripe which pay links were paid and marks those invoices paid.",
      annotations: { idempotentHint: true, openWorldHint: true },
    },
    run(async () => {
      if (!duly.stripe) return ok("Stripe isn't connected. Payments are recorded with mark_paid.");
      const paid = await duly.syncPayments();
      return ok(paid.length ? `Marked paid: ${paid.map((i) => `${i.number} (${i.client.name})`).join(", ")}` : "No new payments.");
    }),
  );

  return server;
}
