import { formatDate } from "../dates.js";
import type { Duly } from "../duly.js";
import { formatMoney, formatQuantity, lineTotal } from "../money.js";
import type { Business, InvoiceView } from "../store.js";
import { html, LOCKIN_URL, page, raw, REPO_URL, type Raw } from "./html.js";

type Filter = "all" | "unpaid" | "overdue" | "draft" | "paid";

function statusPill(inv: InvoiceView, locale: string): Raw {
  if (inv.status === "paid") return html`<span class="pill paid">Paid ${formatDate(inv.paidAt, locale)}</span>`;
  if (inv.status === "void") return html`<span class="pill draft">Void</span>`;
  if (inv.status === "draft") return html`<span class="pill draft">Draft</span>`;
  if (inv.overdue) return html`<span class="pill late">${inv.daysOverdue} ${inv.daysOverdue === 1 ? "day" : "days"} overdue</span>`;
  return html`<span class="pill sent">Due ${formatDate(inv.dueDate, locale)}</span>`;
}

function sumLine(by: Record<string, number>, locale: string, fallback: string): Raw {
  const entries = Object.entries(by).sort(([a], [b]) => (a === fallback ? -1 : b === fallback ? 1 : 0));
  if (!entries.length) return html`${formatMoney(0, fallback, locale)}`;
  const [first, ...rest] = entries;
  return html`${formatMoney(first[1], first[0], locale)}<small>${first[0]}</small>${rest.length ? html`<div class="sub">+ ${rest.map(([c, v]) => `${formatMoney(v, c, locale)} ${c}`).join(" + ")}</div>` : ""}`;
}

function mark(): Raw {
  return html`<a class="mark" href="/"><i></i>Duly</a>`;
}

function footer(): Raw {
  return html`<footer class="foot">
    <span>Duly is free and open source. <a href="${REPO_URL}">Source</a></span>
    <span>Invoices sorted? Let your AI block distractions too, with <a href="${LOCKIN_URL}">LockIn</a>.</span>
  </footer>`;
}

export function dashboard(duly: Duly, filter: Filter): string {
  const b = duly.store.getBusiness();
  const s = duly.store.summary();
  const all = duly.store.listInvoices();
  const counts: Record<Filter, number> = {
    all: all.length,
    unpaid: all.filter((i) => i.status === "sent").length,
    overdue: all.filter((i) => i.overdue).length,
    draft: all.filter((i) => i.status === "draft").length,
    paid: all.filter((i) => i.status === "paid").length,
  };
  const list =
    filter === "all" ? all : duly.store.listInvoices({ status: filter === "draft" ? "draft" : filter === "paid" ? "paid" : filter });
  const tab = (f: Filter, label: string) =>
    html`<a href="${f === "all" ? "/" : `/?show=${f}`}" ${filter === f ? raw('aria-current="page"') : ""}>${label}<span>${counts[f]}</span></a>`;

  const body = html`<div class="wrap">
    <header class="top">${mark()}<span class="who">${b.name || "Not set up yet"}</span></header>
    ${all.length
      ? html`<section class="stats">
          <div class="stat"><div class="k">Outstanding</div><div class="v">${sumLine(s.outstanding, b.locale, b.currency)}</div><div class="sub">${s.unpaid.length} unpaid</div></div>
          <div class="stat"><div class="k">Overdue</div><div class="v ${s.overdueInvoices.length ? "late" : ""}">${sumLine(s.overdue, b.locale, b.currency)}</div><div class="sub">${s.overdueInvoices.length ? `${s.overdueInvoices.length} late, oldest ${s.overdueInvoices[0].daysOverdue} days` : "Nothing late"}</div></div>
          <div class="stat"><div class="k">Paid this year</div><div class="v">${sumLine(s.paidThisYear, b.locale, b.currency)}</div><div class="sub">${counts.paid} invoices</div></div>
        </section>
        <nav class="tabs">${tab("all", "All")}${tab("unpaid", "Unpaid")}${tab("overdue", "Overdue")}${tab("draft", "Drafts")}${tab("paid", "Paid")}</nav>
        ${list.length
          ? html`<table>
              <thead><tr><th>Client</th><th class="hide-sm">Number</th><th class="hide-sm">Issued</th><th>Status</th><th class="num">Amount</th></tr></thead>
              <tbody>${list.map(
                (i) => html`<tr class="row" onclick="location.href='/invoices/${encodeURIComponent(i.number)}'">
                  <td><a href="/invoices/${encodeURIComponent(i.number)}">${i.client.name}</a></td>
                  <td class="hide-sm id">${i.number}</td>
                  <td class="hide-sm">${formatDate(i.issueDate, b.locale)}</td>
                  <td>${statusPill(i, b.locale)}</td>
                  <td class="num">${formatMoney(i.total, i.currency, b.locale)}</td>
                </tr>`,
              )}</tbody></table>`
          : html`<p class="sub" style="padding:24px 0">Nothing here.</p>`}`
      : emptyState(duly)}
    ${footer()}
  </div>`;
  return page(b.name ? `Invoices · ${b.name}` : "Duly", body);
}

function emptyState(duly: Duly): Raw {
  const setUp = duly.store.isSetUp();
  return html`<section class="empty">
    <h2>${setUp ? "No invoices yet" : "Talk to your assistant to begin"}</h2>
    <p>Duly has no buttons to learn. Your AI assistant writes the invoices, and they show up here.</p>
    ${setUp ? "" : html`<p class="say">Set up Duly for my business. It's Northwind Studio, hello@northwind.studio, and I bill in USD.</p>`}
    <p class="say">Invoice Brightside $3,200 for the website redesign, due in 14 days.</p>
    <p class="say">Who still owes me money?</p>
  </section>`;
}

export function invoicePaper(inv: InvoiceView, b: Business, opts: { logoUrl?: string } = {}): Raw {
  const m = (minor: number) => formatMoney(minor, inv.currency, b.locale);
  const d = (s: string) => formatDate(s, b.locale);
  const pay = inv.status === "sent" || inv.status === "draft" ? inv.paymentLinkUrl || b.paymentUrl : "";
  const lines = (...xs: string[]) => xs.filter(Boolean).join("\n");
  return html`<article class="paper ${b.design}">
    <div class="head">
      <div class="biz">${opts.logoUrl ? html`<img src="${opts.logoUrl}" alt="${b.name}">` : b.name}</div>
      <div class="no">Invoice<b>${inv.number}</b></div>
    </div>
    <div class="due">
      <div class="k">${inv.status === "paid" ? "Paid" : inv.status === "void" ? "Void" : "Amount due"}</div>
      <div class="amt">${m(inv.total)}</div>
      <div class="sub ${inv.status === "paid" ? "status-paid" : ""}">${inv.status === "paid" ? `Paid ${d(inv.paidAt)}` : inv.status === "void" ? "This invoice was cancelled" : `Due ${d(inv.dueDate)}`} · ${inv.currency}</div>
    </div>
    <div class="meta">
      <div><div class="k">Billed to</div>${lines(inv.client.name, inv.client.address, inv.client.email, inv.client.taxId && `Tax ID ${inv.client.taxId}`)}</div>
      <div><div class="k">From</div>${lines(b.name, b.address, b.email, b.taxId && `Tax ID ${b.taxId}`)}</div>
      <div class="r"><div class="k">Issued</div>${d(inv.issueDate)}<div class="k" style="margin-top:14px">Due</div>${d(inv.dueDate)}</div>
    </div>
    <table>
      <thead><tr><th>Description</th><th class="num qp">Qty</th><th class="num qp">Price</th><th class="num">Amount</th></tr></thead>
      <tbody>${inv.items.map(
        (it) => html`<tr><td>${it.description}<span class="each">${formatQuantity(it.quantity, b.locale)} × ${m(it.unitAmount)}</span></td><td class="num qp">${formatQuantity(it.quantity, b.locale)}</td><td class="num qp">${m(it.unitAmount)}</td><td class="num">${m(lineTotal(it))}</td></tr>`,
      )}</tbody>
    </table>
    <div class="totals">
      ${inv.tax ? html`<div><span>Subtotal</span><span>${m(inv.subtotal)}</span></div><div><span>Tax ${formatQuantity(inv.taxRate, b.locale)}%</span><span>${m(inv.tax)}</span></div>` : ""}
      <div class="t"><span>Total</span><span>${m(inv.total)}</span></div>
    </div>
    ${pay ? html`<div class="pay"><a class="btn" href="${pay}" rel="noopener">Pay ${m(inv.total)}</a></div>` : ""}
    <div class="blocks">
      ${b.bankDetails && inv.status !== "paid" ? html`<div><div class="k">Bank transfer</div>${b.bankDetails}</div>` : ""}
      ${inv.notes ? html`<div><div class="k">Notes</div>${inv.notes}</div>` : ""}
    </div>
  </article>`;
}

export function detail(duly: Duly, inv: InvoiceView): string {
  const b = duly.store.getBusiness();
  const links = duly.links(inv);
  const body = html`<div class="wrap">
    <header class="top">${mark()}<span class="who">${b.name}</span></header>
    <a class="back" href="/">← All invoices</a>
    <div class="detail">
      ${invoicePaper(inv, b, { logoUrl: b.logoPath ? "/logo" : undefined })}
      <aside class="side">
        <div class="k">Status</div><div>${statusPill(inv, b.locale)}</div>
        <div class="k">Client</div><div>${inv.client.name}${inv.client.email ? html`<div class="sub">${inv.client.email}</div>` : ""}</div>
        ${inv.sentAt ? html`<div class="k">Sent</div><div>${formatDate(inv.sentAt.slice(0, 10), b.locale)}</div>` : ""}
        ${links ? html`<div class="k">Client link</div><div class="sub"><a href="${links.view}">${links.view.replace(/^https?:\/\//, "")}</a></div>` : ""}
        <div class="k">Ask your assistant</div>
        <div class="sub">${inv.status === "draft" ? `“Send ${inv.number}”` : inv.status === "sent" ? `“Remind ${inv.client.name.split(" ")[0]} about ${inv.number}” or “${inv.number} is paid”` : `“Duplicate ${inv.number} for next month”`}</div>
        <div style="margin-top:24px" class="btns"><a class="btn" href="/invoices/${encodeURIComponent(inv.number)}.pdf">Download PDF</a></div>
      </aside>
    </div>
    ${footer()}
  </div>`;
  return page(`${inv.number} · ${inv.client.name}`, body, { accent: b.accentColor });
}

export function clientView(duly: Duly, inv: InvoiceView): string {
  const b = duly.store.getBusiness();
  const body = html`<main class="client-page">
    <div class="client-actions">
      <span class="sub">${b.name}</span>
      <a class="btn ghost" href="/i/${inv.publicId}.pdf">Download PDF</a>
    </div>
    ${invoicePaper(inv, b, { logoUrl: b.logoPath ? `/i/${inv.publicId}/logo` : undefined })}
    <a class="badge" href="${REPO_URL}">Sent with Duly</a>
  </main>`;
  return page(`Invoice ${inv.number} from ${b.name}`, body, { accent: b.accentColor });
}

export function notFound(): string {
  return page("Not found", html`<main class="client-page"><h2 style="font-weight:600">Not found</h2><p class="sub">This link doesn't lead to an invoice.</p></main>`);
}

export function locked(): string {
  return page(
    "Duly",
    html`<main class="client-page" style="max-width:420px;padding-top:120px">
      ${mark()}
      <p class="sub" style="margin:20px 0">Open the link with your access token, or add <code>?token=…</code> to this address.</p>
    </main>`,
  );
}
