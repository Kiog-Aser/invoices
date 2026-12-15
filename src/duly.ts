import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import nodemailer from "nodemailer";
import type { Config } from "./config.js";
import { formatDate, today } from "./dates.js";
import { formatMoney } from "./money.js";
import { renderPdf } from "./pdf.js";
import { DulyError, Store, type InvoiceView } from "./store.js";
import { Stripe } from "./stripe.js";

export interface Mail {
  from: string;
  to: string;
  replyTo?: string;
  subject: string;
  text: string;
  attachments: { filename: string; content: Buffer }[];
}
export type Mailer = (mail: Mail) => Promise<void>;

export interface Deps {
  stripe?: Stripe | null;
  mailer?: Mailer | null;
}

/** Everything Duly can do, shared by the MCP tools and the web app. */
export class Duly {
  readonly stripe: Stripe | null;
  readonly mailer: Mailer | null;

  constructor(
    readonly config: Config,
    readonly store: Store,
    deps: Deps = {},
  ) {
    this.stripe = deps.stripe !== undefined ? deps.stripe : config.stripeKey ? new Stripe(config.stripeKey) : null;
    this.mailer =
      deps.mailer !== undefined
        ? deps.mailer
        : config.smtpUrl
          ? smtpMailer(config.smtpUrl)
          : null;
  }

  money(inv: InvoiceView, minor = inv.total) {
    return formatMoney(minor, inv.currency, this.store.getBusiness().locale);
  }

  links(inv: InvoiceView) {
    if (!this.config.publicUrl) return null;
    const base = `${this.config.publicUrl}/i/${inv.publicId}`;
    return { view: base, pdf: `${base}.pdf` };
  }

  async pdf(inv: InvoiceView): Promise<{ buffer: Buffer; path: string }> {
    const buffer = await renderPdf(inv, this.store.getBusiness());
    const dir = join(this.config.dataDir, "pdfs");
    mkdirSync(dir, { recursive: true });
    const path = join(dir, `${inv.number.replace(/[^\w.-]+/g, "_")}.pdf`);
    writeFileSync(path, buffer);
    return { buffer, path };
  }

  /** Adds a Stripe payment link when Stripe is connected and the invoice has none. */
  async ensurePaymentLink(inv: InvoiceView): Promise<InvoiceView> {
    if (!this.stripe || inv.paymentLinkUrl || inv.status === "paid" || inv.status === "void" || inv.total <= 0) return inv;
    const link = await this.stripe.createPaymentLink(inv, this.store.getBusiness().name);
    return this.store.setPaymentLink(inv.id, link.url, link.id);
  }

  /** Renders the draft so the user can approve it. */
  async preview(ref: string): Promise<{ invoice: InvoiceView; pdfPath: string }> {
    let inv = this.store.view(this.store.getInvoice(ref));
    try {
      inv = await this.ensurePaymentLink(inv);
    } catch (err) {
      // a payment link is a nice-to-have; the invoice still works without one
      process.stderr.write(`duly: could not create a payment link: ${(err as Error).message}\n`);
    }
    const { path } = await this.pdf(inv);
    return { invoice: inv, pdfPath: path };
  }

  async send(ref: string, opts: { to?: string; message?: string } = {}): Promise<{ invoice: InvoiceView; to: string }> {
    const business = this.store.getBusiness();
    let inv = this.store.view(this.store.getInvoice(ref));
    if (inv.status === "void") throw new DulyError(`${inv.number} is void`);
    if (inv.status === "paid") throw new DulyError(`${inv.number} is already paid`);
    const to = (opts.to || inv.client.email).trim();
    if (!to) throw new DulyError(`${inv.client.name} has no email address. Add one with update_client, or pass "to".`);
    if (!this.mailer) {
      throw new DulyError(
        "Email isn't set up, so Duly can't send this itself. Set SMTP_URL and MAIL_FROM, or share the PDF yourself and then call mark_sent.",
      );
    }
    inv = await this.ensurePaymentLink(inv);
    const { buffer } = await this.pdf(inv);
    const links = this.links(inv);
    const greeting = `Hi ${inv.client.name.split(/\s+/)[0]},`;
    const intro =
      opts.message?.trim() ||
      `Here's invoice ${inv.number} for ${this.money(inv)} ${inv.currency}, due ${formatDate(inv.dueDate, business.locale)}.`;
    const lines = [greeting, "", intro, ""];
    const pay = inv.paymentLinkUrl || business.paymentUrl;
    if (pay) lines.push(`Pay online: ${pay}`);
    if (links) lines.push(`View invoice: ${links.view}`);
    if (pay || links) lines.push("");
    lines.push("The PDF is attached.", "", "Thanks,", business.name);
    await this.mailer({
      from: this.config.mailFrom || business.email,
      to,
      replyTo: business.email || undefined,
      subject: `Invoice ${inv.number} from ${business.name}`,
      text: lines.join("\n"),
      attachments: [{ filename: `${inv.number}.pdf`, content: buffer }],
    });
    return { invoice: this.store.markSent(inv.id), to };
  }

  async remind(ref: string, opts: { message?: string } = {}): Promise<{ invoice: InvoiceView; to: string }> {
    const inv = this.store.view(this.store.getInvoice(ref));
    if (inv.status !== "sent") throw new DulyError(`${inv.number} isn't waiting on payment (it's ${inv.status})`);
    const business = this.store.getBusiness();
    const when = inv.overdue
      ? `was due on ${formatDate(inv.dueDate, business.locale)}`
      : `is due on ${formatDate(inv.dueDate, business.locale)}`;
    return this.send(inv.id, {
      message:
        opts.message?.trim() ||
        `A quick reminder that invoice ${inv.number} for ${this.money(inv)} ${inv.currency} ${when}. If it's already on its way, thank you and please ignore this.`,
    });
  }

  /** Asks Stripe whether open invoices have been paid, and marks them. */
  async syncPayments(): Promise<InvoiceView[]> {
    if (!this.stripe) return [];
    const marked: InvoiceView[] = [];
    for (const inv of this.store.listInvoices({ status: "unpaid" })) {
      if (!inv.paymentLinkId) continue;
      const paidOn = await this.stripe.paidOn(inv.paymentLinkId);
      if (paidOn) {
        marked.push(this.store.markPaid(inv.id, paidOn));
        await this.stripe.deactivate(inv.paymentLinkId).catch(() => {});
      }
    }
    return marked;
  }

  /** Handles a verified Stripe webhook event. Returns the invoice it marked paid, if any. */
  handleStripeEvent(event: { type: string; data: { object: Record<string, unknown> } }): InvoiceView | null {
    if (event.type !== "checkout.session.completed" && event.type !== "checkout.session.async_payment_succeeded") return null;
    const session = event.data.object;
    if (session.payment_status !== "paid") return null;
    const inv = this.store.getByPaymentLinkId(String(session.payment_link ?? ""));
    if (!inv || inv.status === "paid") return null;
    const paidOn = typeof session.created === "number" ? new Date(session.created * 1000).toISOString().slice(0, 10) : today();
    const marked = this.store.markPaid(inv.id, paidOn);
    this.stripe?.deactivate(inv.paymentLinkId).catch(() => {});
    return marked;
  }
}

function smtpMailer(url: string): Mailer {
  const transport = nodemailer.createTransport(url);
  return async (mail) => {
    await transport.sendMail(mail);
  };
}
