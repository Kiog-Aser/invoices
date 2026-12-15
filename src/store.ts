import { DatabaseSync } from "node:sqlite";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { addDays, daysBetween, isIsoDate, today } from "./dates.js";
import { isCurrency, toMajor, toMinor, totals } from "./money.js";

export type Design = "clean" | "serif" | "mono";
export const DESIGNS: Design[] = ["clean", "serif", "mono"];
export type Status = "draft" | "sent" | "paid" | "void";

export interface Business {
  name: string;
  email: string;
  address: string;
  taxId: string;
  currency: string;
  locale: string;
  paymentTermsDays: number;
  invoicePrefix: string;
  nextNumber: number;
  bankDetails: string;
  paymentUrl: string;
  footer: string;
  design: Design;
  accentColor: string;
  logoPath: string;
}

export interface Client {
  id: string;
  name: string;
  email: string;
  address: string;
  taxId: string;
  currency: string;
  notes: string;
  createdAt: string;
}

export interface Item {
  description: string;
  quantity: number;
  /** minor units */
  unitAmount: number;
}

export interface Invoice {
  id: string;
  number: string;
  clientId: string;
  status: Status;
  currency: string;
  issueDate: string;
  dueDate: string;
  taxRate: number;
  notes: string;
  publicId: string;
  paymentLinkUrl: string;
  paymentLinkId: string;
  sentAt: string;
  paidAt: string;
  createdAt: string;
  updatedAt: string;
  items: Item[];
}

export interface InvoiceView extends Invoice {
  client: Client;
  subtotal: number;
  tax: number;
  total: number;
  overdue: boolean;
  daysOverdue: number;
}

export interface ItemInput {
  description: string;
  quantity?: number;
  /** price per unit in major units, e.g. 120.5 */
  unitPrice: number;
}

export interface InvoiceInput {
  clientId: string;
  items: ItemInput[];
  issueDate?: string;
  dueDate?: string;
  dueInDays?: number;
  taxRate?: number;
  notes?: string;
  currency?: string;
}

export class DulyError extends Error {}

const BUSINESS_DEFAULTS: Business = {
  name: "",
  email: "",
  address: "",
  taxId: "",
  currency: "USD",
  locale: "en-US",
  paymentTermsDays: 14,
  invoicePrefix: "INV-",
  nextNumber: 1,
  bankDetails: "",
  paymentUrl: "",
  footer: "",
  design: "clean",
  accentColor: "#111111",
  logoPath: "",
};

const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS clients (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  tax_id TEXT NOT NULL DEFAULT '',
  currency TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS invoices (
  id TEXT PRIMARY KEY,
  number TEXT NOT NULL UNIQUE,
  client_id TEXT NOT NULL REFERENCES clients(id),
  status TEXT NOT NULL DEFAULT 'draft',
  currency TEXT NOT NULL,
  issue_date TEXT NOT NULL,
  due_date TEXT NOT NULL,
  tax_rate REAL NOT NULL DEFAULT 0,
  notes TEXT NOT NULL DEFAULT '',
  public_id TEXT NOT NULL UNIQUE,
  payment_link_url TEXT NOT NULL DEFAULT '',
  payment_link_id TEXT NOT NULL DEFAULT '',
  sent_at TEXT NOT NULL DEFAULT '',
  paid_at TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS items (
  invoice_id TEXT NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  description TEXT NOT NULL,
  quantity REAL NOT NULL,
  unit_amount INTEGER NOT NULL,
  PRIMARY KEY (invoice_id, position)
);
CREATE INDEX IF NOT EXISTS invoices_client ON invoices(client_id);
`;

type Row = Record<string, unknown>;

function clientFrom(r: Row): Client {
  return {
    id: r.id as string,
    name: r.name as string,
    email: r.email as string,
    address: r.address as string,
    taxId: r.tax_id as string,
    currency: r.currency as string,
    notes: r.notes as string,
    createdAt: r.created_at as string,
  };
}

function shortId(): string {
  return randomUUID().replace(/-/g, "").slice(0, 12);
}

function normalize(s: string): string {
  return s.toLowerCase().normalize("NFKD").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

export class Store {
  readonly db: DatabaseSync;

  constructor(path: string) {
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");
    this.db.exec(SCHEMA);
  }

  close() {
    this.db.close();
  }

  private tx<T>(fn: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const out = fn();
      this.db.exec("COMMIT");
      return out;
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
  }

  // ---------- business ----------

  getBusiness(): Business {
    const rows = this.db.prepare("SELECT key, value FROM settings").all() as Row[];
    const stored = Object.fromEntries(rows.map((r) => [r.key as string, JSON.parse(r.value as string)]));
    return { ...BUSINESS_DEFAULTS, ...stored };
  }

  isSetUp(): boolean {
    const b = this.getBusiness();
    return Boolean(b.name);
  }

  updateBusiness(patch: Partial<Business>): Business {
    if (patch.currency !== undefined) {
      patch.currency = patch.currency.toUpperCase();
      if (!isCurrency(patch.currency)) throw new DulyError(`Unknown currency code: ${patch.currency}`);
    }
    if (patch.design !== undefined && !DESIGNS.includes(patch.design)) {
      throw new DulyError(`Design must be one of: ${DESIGNS.join(", ")}`);
    }
    if (patch.accentColor !== undefined && !/^#[0-9a-fA-F]{6}$/.test(patch.accentColor)) {
      throw new DulyError("Accent colour must be a hex colour like #1a7f5a");
    }
    if (patch.paymentTermsDays !== undefined && (patch.paymentTermsDays < 0 || patch.paymentTermsDays > 365)) {
      throw new DulyError("Payment terms must be between 0 and 365 days");
    }
    const upsert = this.db.prepare(
      "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    );
    this.tx(() => {
      for (const [key, value] of Object.entries(patch)) {
        if (value === undefined || !(key in BUSINESS_DEFAULTS)) continue;
        upsert.run(key, JSON.stringify(value));
      }
    });
    return this.getBusiness();
  }

  // ---------- clients ----------

  addClient(input: Partial<Client> & { name: string }): Client {
    if (!input.name.trim()) throw new DulyError("A client needs a name");
    const currency = (input.currency ?? "").toUpperCase();
    if (currency && !isCurrency(currency)) throw new DulyError(`Unknown currency code: ${currency}`);
    const client: Client = {
      id: shortId(),
      name: input.name.trim(),
      email: input.email?.trim() ?? "",
      address: input.address?.trim() ?? "",
      taxId: input.taxId?.trim() ?? "",
      currency,
      notes: input.notes?.trim() ?? "",
      createdAt: new Date().toISOString(),
    };
    this.db
      .prepare(
        "INSERT INTO clients (id, name, email, address, tax_id, currency, notes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      )
      .run(client.id, client.name, client.email, client.address, client.taxId, client.currency, client.notes, client.createdAt);
    return client;
  }

  updateClient(id: string, patch: Partial<Omit<Client, "id" | "createdAt">>): Client {
    const current = this.getClient(id);
    const next = { ...current, ...Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)) };
    next.currency = next.currency.toUpperCase();
    if (next.currency && !isCurrency(next.currency)) throw new DulyError(`Unknown currency code: ${next.currency}`);
    this.db
      .prepare("UPDATE clients SET name = ?, email = ?, address = ?, tax_id = ?, currency = ?, notes = ? WHERE id = ?")
      .run(next.name, next.email, next.address, next.taxId, next.currency, next.notes, id);
    return next;
  }

  getClient(id: string): Client {
    const row = this.db.prepare("SELECT * FROM clients WHERE id = ?").get(id) as Row | undefined;
    if (!row) throw new DulyError(`No client with id ${id}`);
    return clientFrom(row);
  }

  listClients(): Client[] {
    return (this.db.prepare("SELECT * FROM clients ORDER BY name COLLATE NOCASE").all() as Row[]).map(clientFrom);
  }

  /** Finds clients by id, exact name, email, or a partial name. */
  findClients(query: string): Client[] {
    const q = query.trim();
    const byId = this.db.prepare("SELECT * FROM clients WHERE id = ?").get(q) as Row | undefined;
    if (byId) return [clientFrom(byId)];
    const all = this.listClients();
    const nq = normalize(q);
    const exact = all.filter((c) => normalize(c.name) === nq || c.email.toLowerCase() === q.toLowerCase());
    if (exact.length) return exact;
    return all.filter((c) => normalize(c.name).includes(nq) || nq.includes(normalize(c.name)));
  }

  // ---------- invoices ----------

  private loadItems(invoiceId: string): Item[] {
    return (
      this.db.prepare("SELECT * FROM items WHERE invoice_id = ? ORDER BY position").all(invoiceId) as Row[]
    ).map((r) => ({
      description: r.description as string,
      quantity: r.quantity as number,
      unitAmount: r.unit_amount as number,
    }));
  }

  private invoiceFrom(r: Row): Invoice {
    return {
      id: r.id as string,
      number: r.number as string,
      clientId: r.client_id as string,
      status: r.status as Status,
      currency: r.currency as string,
      issueDate: r.issue_date as string,
      dueDate: r.due_date as string,
      taxRate: r.tax_rate as number,
      notes: r.notes as string,
      publicId: r.public_id as string,
      paymentLinkUrl: r.payment_link_url as string,
      paymentLinkId: r.payment_link_id as string,
      sentAt: r.sent_at as string,
      paidAt: r.paid_at as string,
      createdAt: r.created_at as string,
      updatedAt: r.updated_at as string,
      items: this.loadItems(r.id as string),
    };
  }

  view(invoice: Invoice, on = today()): InvoiceView {
    const client = this.getClient(invoice.clientId);
    const t = totals(invoice.items, invoice.taxRate);
    const late = invoice.status === "sent" ? daysBetween(invoice.dueDate, on) : 0;
    return { ...invoice, client, ...t, overdue: late > 0, daysOverdue: Math.max(0, late) };
  }

  private validateItems(items: ItemInput[], currency: string): Item[] {
    if (!items.length) throw new DulyError("An invoice needs at least one line item");
    return items.map((it) => {
      const quantity = it.quantity ?? 1;
      if (!it.description?.trim()) throw new DulyError("Every line item needs a description");
      if (!(quantity > 0)) throw new DulyError(`Quantity must be above zero (${it.description})`);
      if (!Number.isFinite(it.unitPrice)) throw new DulyError(`Price is missing for ${it.description}`);
      return { description: it.description.trim(), quantity, unitAmount: toMinor(it.unitPrice, currency) };
    });
  }

  private writeItems(invoiceId: string, items: Item[]) {
    this.db.prepare("DELETE FROM items WHERE invoice_id = ?").run(invoiceId);
    const insert = this.db.prepare(
      "INSERT INTO items (invoice_id, position, description, quantity, unit_amount) VALUES (?, ?, ?, ?, ?)",
    );
    items.forEach((it, i) => insert.run(invoiceId, i, it.description, it.quantity, it.unitAmount));
  }

  createInvoice(input: InvoiceInput): InvoiceView {
    const business = this.getBusiness();
    const client = this.getClient(input.clientId);
    const currency = (input.currency || client.currency || business.currency).toUpperCase();
    if (!isCurrency(currency)) throw new DulyError(`Unknown currency code: ${currency}`);
    const issueDate = input.issueDate ?? today();
    if (!isIsoDate(issueDate)) throw new DulyError("Issue date must look like 2026-01-31");
    const dueDate = input.dueDate ?? addDays(issueDate, input.dueInDays ?? business.paymentTermsDays);
    if (!isIsoDate(dueDate)) throw new DulyError("Due date must look like 2026-01-31");
    if (dueDate < issueDate) throw new DulyError("The due date is before the issue date");
    const taxRate = input.taxRate ?? 0;
    if (taxRate < 0 || taxRate > 100) throw new DulyError("Tax rate is a percentage between 0 and 100");
    const items = this.validateItems(input.items, currency);

    return this.tx(() => {
      const b = this.getBusiness();
      const number = this.nextFreeNumber(b);
      const now = new Date().toISOString();
      const id = shortId();
      this.db
        .prepare(
          `INSERT INTO invoices (id, number, client_id, status, currency, issue_date, due_date, tax_rate, notes, public_id, created_at, updated_at)
           VALUES (?, ?, ?, 'draft', ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(id, number.value, client.id, currency, issueDate, dueDate, taxRate, input.notes?.trim() ?? "",
          randomBytes(12).toString("base64url"), now, now);
      this.writeItems(id, items);
      this.db
        .prepare("INSERT INTO settings (key, value) VALUES ('nextNumber', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
        .run(JSON.stringify(number.next));
      return this.view(this.getInvoice(id));
    });
  }

  private nextFreeNumber(b: Business): { value: string; next: number } {
    let n = b.nextNumber;
    const exists = this.db.prepare("SELECT 1 FROM invoices WHERE number = ?");
    let value = `${b.invoicePrefix}${String(n).padStart(4, "0")}`;
    while (exists.get(value)) {
      n += 1;
      value = `${b.invoicePrefix}${String(n).padStart(4, "0")}`;
    }
    return { value, next: n + 1 };
  }

  getInvoice(ref: string): Invoice {
    const row = this.db
      .prepare("SELECT * FROM invoices WHERE id = ? OR number = ? COLLATE NOCASE")
      .get(ref.trim(), ref.trim()) as Row | undefined;
    if (!row) throw new DulyError(`No invoice ${ref}`);
    return this.invoiceFrom(row);
  }

  getByPublicId(publicId: string): Invoice | undefined {
    const row = this.db.prepare("SELECT * FROM invoices WHERE public_id = ?").get(publicId) as Row | undefined;
    return row ? this.invoiceFrom(row) : undefined;
  }

  getByPaymentLinkId(linkId: string): Invoice | undefined {
    if (!linkId) return undefined;
    const row = this.db.prepare("SELECT * FROM invoices WHERE payment_link_id = ?").get(linkId) as Row | undefined;
    return row ? this.invoiceFrom(row) : undefined;
  }

  updateDraft(ref: string, patch: Partial<Omit<InvoiceInput, "clientId">> & { clientId?: string }): InvoiceView {
    const inv = this.getInvoice(ref);
    if (inv.status !== "draft") {
      throw new DulyError(`${inv.number} has been sent, so it can't be edited. Void it and create a new one instead.`);
    }
    const clientId = patch.clientId ?? inv.clientId;
    this.getClient(clientId);
    const currency = (patch.currency ?? inv.currency).toUpperCase();
    if (!isCurrency(currency)) throw new DulyError(`Unknown currency code: ${currency}`);
    const issueDate = patch.issueDate ?? inv.issueDate;
    let dueDate = patch.dueDate ?? inv.dueDate;
    if (patch.dueInDays !== undefined) dueDate = addDays(issueDate, patch.dueInDays);
    if (!isIsoDate(issueDate) || !isIsoDate(dueDate)) throw new DulyError("Dates must look like 2026-01-31");
    if (dueDate < issueDate) throw new DulyError("The due date is before the issue date");
    const taxRate = patch.taxRate ?? inv.taxRate;
    if (taxRate < 0 || taxRate > 100) throw new DulyError("Tax rate is a percentage between 0 and 100");
    let items = inv.items;
    if (patch.items) items = this.validateItems(patch.items, currency);
    else if (currency !== inv.currency) {
      throw new DulyError("Changing currency needs the line items again, in the new currency");
    }
    this.tx(() => {
      this.db
        .prepare(
          `UPDATE invoices SET client_id = ?, currency = ?, issue_date = ?, due_date = ?, tax_rate = ?, notes = ?,
           payment_link_url = '', payment_link_id = '', updated_at = ? WHERE id = ?`,
        )
        .run(clientId, currency, issueDate, dueDate, taxRate, patch.notes ?? inv.notes, new Date().toISOString(), inv.id);
      this.writeItems(inv.id, items);
    });
    return this.view(this.getInvoice(inv.id));
  }

  deleteDraft(ref: string): string {
    const inv = this.getInvoice(ref);
    if (inv.status !== "draft") throw new DulyError(`${inv.number} has been sent. Void it instead of deleting it.`);
    this.tx(() => {
      this.db.prepare("DELETE FROM invoices WHERE id = ?").run(inv.id);
      const b = this.getBusiness();
      // give the number back if it was the latest one, so numbering stays gapless
      if (inv.number === `${b.invoicePrefix}${String(b.nextNumber - 1).padStart(4, "0")}`) {
        this.db.prepare("UPDATE settings SET value = ? WHERE key = 'nextNumber'").run(JSON.stringify(b.nextNumber - 1));
      }
    });
    return inv.number;
  }

  setPaymentLink(ref: string, url: string, linkId = ""): InvoiceView {
    const inv = this.getInvoice(ref);
    this.db
      .prepare("UPDATE invoices SET payment_link_url = ?, payment_link_id = ?, updated_at = ? WHERE id = ?")
      .run(url, linkId, new Date().toISOString(), inv.id);
    return this.view(this.getInvoice(inv.id));
  }

  markSent(ref: string): InvoiceView {
    const inv = this.getInvoice(ref);
    if (inv.status === "void") throw new DulyError(`${inv.number} is void`);
    if (inv.status === "draft") {
      this.db
        .prepare("UPDATE invoices SET status = 'sent', sent_at = ?, updated_at = ? WHERE id = ?")
        .run(new Date().toISOString(), new Date().toISOString(), inv.id);
    }
    return this.view(this.getInvoice(inv.id));
  }

  markPaid(ref: string, paidOn = today()): InvoiceView {
    const inv = this.getInvoice(ref);
    if (inv.status === "void") throw new DulyError(`${inv.number} is void`);
    if (!isIsoDate(paidOn)) throw new DulyError("Paid date must look like 2026-01-31");
    this.db
      .prepare(
        "UPDATE invoices SET status = 'paid', paid_at = ?, sent_at = CASE WHEN sent_at = '' THEN ? ELSE sent_at END, updated_at = ? WHERE id = ?",
      )
      .run(paidOn, new Date().toISOString(), new Date().toISOString(), inv.id);
    return this.view(this.getInvoice(inv.id));
  }

  markUnpaid(ref: string): InvoiceView {
    const inv = this.getInvoice(ref);
    if (inv.status !== "paid") throw new DulyError(`${inv.number} isn't marked paid`);
    this.db.prepare("UPDATE invoices SET status = 'sent', paid_at = '', updated_at = ? WHERE id = ?")
      .run(new Date().toISOString(), inv.id);
    return this.view(this.getInvoice(inv.id));
  }

  voidInvoice(ref: string): InvoiceView {
    const inv = this.getInvoice(ref);
    if (inv.status === "paid") throw new DulyError(`${inv.number} is paid. Mark it unpaid first if that was a mistake.`);
    this.db.prepare("UPDATE invoices SET status = 'void', updated_at = ? WHERE id = ?").run(new Date().toISOString(), inv.id);
    return this.view(this.getInvoice(inv.id));
  }

  /** Copies an invoice into a new draft, e.g. for a monthly retainer. */
  duplicate(ref: string, issueDate = today()): InvoiceView {
    const inv = this.getInvoice(ref);
    const terms = Math.max(0, daysBetween(inv.issueDate, inv.dueDate));
    return this.createInvoice({
      clientId: inv.clientId,
      currency: inv.currency,
      issueDate,
      dueInDays: terms,
      taxRate: inv.taxRate,
      notes: inv.notes,
      items: inv.items.map((it) => ({
        description: it.description,
        quantity: it.quantity,
        unitPrice: toMajor(it.unitAmount, inv.currency),
      })),
    });
  }

  listInvoices(filter: { status?: Status | "overdue" | "unpaid"; clientId?: string; limit?: number } = {}): InvoiceView[] {
    const rows = this.db
      .prepare("SELECT * FROM invoices ORDER BY issue_date DESC, number DESC")
      .all() as Row[];
    let list = rows.map((r) => this.view(this.invoiceFrom(r)));
    if (filter.clientId) list = list.filter((i) => i.clientId === filter.clientId);
    if (filter.status === "overdue") list = list.filter((i) => i.overdue);
    else if (filter.status === "unpaid") list = list.filter((i) => i.status === "sent");
    else if (filter.status) list = list.filter((i) => i.status === filter.status);
    return filter.limit ? list.slice(0, filter.limit) : list;
  }

  summary(on = today()) {
    const all = this.listInvoices();
    const year = on.slice(0, 4);
    const sum = (list: InvoiceView[]) => {
      const out: Record<string, number> = {};
      for (const i of list) out[i.currency] = (out[i.currency] ?? 0) + i.total;
      return out;
    };
    const unpaid = all.filter((i) => i.status === "sent");
    const overdue = unpaid.filter((i) => i.overdue).sort((a, b) => b.daysOverdue - a.daysOverdue);
    const paidThisYear = all.filter((i) => i.status === "paid" && i.paidAt.startsWith(year));
    return {
      outstanding: sum(unpaid),
      overdue: sum(overdue),
      paidThisYear: sum(paidThisYear),
      unpaid,
      overdueInvoices: overdue,
      drafts: all.filter((i) => i.status === "draft"),
    };
  }
}
