import { createHmac, timingSafeEqual } from "node:crypto";
import type { InvoiceView } from "./store.js";

/**
 * Minimal Stripe client for payment links. Uses the REST API directly so Duly
 * has no Stripe SDK dependency. A restricted key needs write access to
 * Products, Prices and Payment Links, and read access to Checkout Sessions.
 */
export class Stripe {
  constructor(
    private key: string,
    private fetchFn: typeof fetch = fetch,
  ) {}

  private async call<T>(method: "GET" | "POST", path: string, params: Record<string, string | number> = {}): Promise<T> {
    const body = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)]));
    const url = `https://api.stripe.com/v1/${path}${method === "GET" && body.size ? `?${body}` : ""}`;
    const res = await this.fetchFn(url, {
      method,
      headers: {
        Authorization: `Bearer ${this.key}`,
        "Content-Type": "application/x-www-form-urlencoded",
        "Stripe-Version": "2024-06-20",
      },
      body: method === "POST" ? body : undefined,
    });
    const json = (await res.json()) as T & { error?: { message?: string } };
    if (!res.ok) throw new Error(`Stripe: ${json.error?.message ?? res.statusText}`);
    return json;
  }

  /** Creates a one-time payment link for the invoice total. The link closes after one payment. */
  async createPaymentLink(inv: InvoiceView, businessName: string): Promise<{ id: string; url: string }> {
    const price = await this.call<{ id: string }>("POST", "prices", {
      currency: inv.currency.toLowerCase(),
      unit_amount: inv.total,
      "product_data[name]": `Invoice ${inv.number}${businessName ? ` from ${businessName}` : ""}`,
    });
    const link = await this.call<{ id: string; url: string }>("POST", "payment_links", {
      "line_items[0][price]": price.id,
      "line_items[0][quantity]": 1,
      "restrictions[completed_sessions][limit]": 1,
      "metadata[duly_invoice]": inv.id,
      "metadata[duly_number]": inv.number,
      "payment_intent_data[metadata][duly_invoice]": inv.id,
      "payment_intent_data[description]": `Invoice ${inv.number}`,
    });
    return { id: link.id, url: link.url };
  }

  /** Returns the paid date (YYYY-MM-DD) if the payment link has a completed, paid session. */
  async paidOn(linkId: string): Promise<string | null> {
    const list = await this.call<{ data: { payment_status: string; created: number }[] }>("GET", "checkout/sessions", {
      payment_link: linkId,
      status: "complete",
      limit: 3,
    });
    const paid = list.data.find((s) => s.payment_status === "paid");
    return paid ? new Date(paid.created * 1000).toISOString().slice(0, 10) : null;
  }

  async deactivate(linkId: string): Promise<void> {
    await this.call("POST", `payment_links/${linkId}`, { active: "false" });
  }
}

/** Verifies a Stripe webhook signature (the Stripe-Signature header). */
export function verifyStripeSignature(payload: string, header: string, secret: string, toleranceSec = 300, now = Date.now()): boolean {
  const parts = Object.fromEntries(
    header.split(",").map((p) => {
      const i = p.indexOf("=");
      return [p.slice(0, i), p.slice(i + 1)];
    }),
  );
  const t = Number(parts.t);
  if (!t || Math.abs(now / 1000 - t) > toleranceSec) return false;
  const expected = createHmac("sha256", secret).update(`${t}.${payload}`).digest("hex");
  const candidates = header
    .split(",")
    .filter((p) => p.startsWith("v1="))
    .map((p) => p.slice(3));
  return candidates.some((sig) => {
    const a = Buffer.from(sig, "hex");
    const b = Buffer.from(expected, "hex");
    return a.length === b.length && timingSafeEqual(a, b);
  });
}
