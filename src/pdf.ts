import PDFDocument from "pdfkit";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { formatDate } from "./dates.js";
import { formatMoney, formatQuantity, lineTotal } from "./money.js";
import type { Business, Design, InvoiceView } from "./store.js";

const FONT_DIR = fileURLToPath(new URL("../assets/fonts/", import.meta.url));

interface Faces {
  body: string;
  medium: string;
  strong: string;
  display: string;
  displaySize: number;
  numbers: string;
}

const FACES: Record<Design, Faces> = {
  clean: { body: "Inter", medium: "Inter-Medium", strong: "Inter-SemiBold", display: "Inter-SemiBold", displaySize: 30, numbers: "Inter-Medium" },
  serif: { body: "Inter", medium: "Inter-Medium", strong: "Inter-SemiBold", display: "Newsreader-Medium", displaySize: 34, numbers: "Inter-Medium" },
  mono: { body: "Mono", medium: "Mono-Medium", strong: "Mono-Medium", display: "Mono-Medium", displaySize: 26, numbers: "Mono" },
};

const INK = "#111111";
const MUTED = "#6b6b6b";
const RULE = "#e4e4e4";

function registerFonts(doc: PDFKit.PDFDocument) {
  const f = (file: string) => `${FONT_DIR}${file}`;
  doc.registerFont("Inter", f("Inter_400Regular.ttf"));
  doc.registerFont("Inter-Medium", f("Inter_500Medium.ttf"));
  doc.registerFont("Inter-SemiBold", f("Inter_600SemiBold.ttf"));
  doc.registerFont("Newsreader-Medium", f("Newsreader_500Medium.ttf"));
  doc.registerFont("Mono", f("JetBrainsMono_400Regular.ttf"));
  doc.registerFont("Mono-Medium", f("JetBrainsMono_500Medium.ttf"));
}

export function pageSizeFor(locale: string): "A4" | "LETTER" {
  return /-(US|CA)$/i.test(locale) ? "LETTER" : "A4";
}

export async function renderPdf(inv: InvoiceView, business: Business): Promise<Buffer> {
  const design = FACES[business.design] ?? FACES.clean;
  const locale = business.locale || "en-US";
  const money = (minor: number) => formatMoney(minor, inv.currency, locale);
  const doc = new PDFDocument({
    size: pageSizeFor(locale),
    margins: { top: 56, bottom: 56, left: 56, right: 56 },
    info: { Title: `Invoice ${inv.number}`, Author: business.name, Creator: "Duly" },
    bufferPages: true,
  });
  registerFonts(doc);
  const chunks: Buffer[] = [];
  doc.on("data", (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve) => doc.on("end", () => resolve(Buffer.concat(chunks))));

  const L = doc.page.margins.left;
  const R = doc.page.width - doc.page.margins.right;
  const W = R - L;
  const accent = business.accentColor || INK;

  const label = (text: string, x: number, y: number, width?: number, align: "left" | "right" = "left") =>
    doc.font(design.body).fontSize(8).fillColor(MUTED).text(text.toUpperCase(), x, y, { width, align, characterSpacing: 0.6 });
  const body = (text: string, x: number, y: number, opts: PDFKit.Mixins.TextOptions = {}) =>
    doc.font(design.body).fontSize(9.5).fillColor(INK).text(text, x, y, { lineGap: 2, ...opts });

  // ---- header: identity left, invoice number right
  let y = doc.page.margins.top;
  const logo = business.logoPath && existsSync(business.logoPath) ? business.logoPath : "";
  if (logo) {
    try {
      doc.image(logo, L, y, { fit: [140, 40] });
    } catch {
      doc.font(design.strong).fontSize(13).fillColor(INK).text(business.name, L, y);
    }
  } else {
    doc.font(design.strong).fontSize(13).fillColor(INK).text(business.name || "Your business", L, y, { width: W / 2 });
  }
  doc.font(design.body).fontSize(9.5).fillColor(MUTED).text("Invoice", L + W / 2, y + 1, { width: W / 2, align: "right" });
  doc.font(design.medium).fontSize(9.5).fillColor(INK).text(inv.number, L + W / 2, y + 15, { width: W / 2, align: "right" });

  // ---- amount due, large
  y += 92;
  const paid = inv.status === "paid";
  label(paid ? "Paid" : inv.status === "void" ? "Void" : "Amount due", L, y);
  doc.font(design.display).fontSize(design.displaySize).fillColor(INK).text(money(inv.total), L, y + 14, {
    width: W * 0.65,
    lineBreak: false,
  });
  const dueLine = paid
    ? `Paid ${formatDate(inv.paidAt, locale)}`
    : inv.status === "void"
      ? "This invoice was cancelled"
      : `Due ${formatDate(inv.dueDate, locale)}`;
  const codeNote = `${dueLine}  ·  ${inv.currency}`;
  doc.font(design.body).fontSize(9.5).fillColor(paid ? accent : MUTED).text(codeNote, L, y + 22 + design.displaySize);

  // ---- parties and dates, three columns
  y += 98;
  const col = W / 3;
  label("Billed to", L, y);
  label("From", L + col, y);
  label("Issued", L + col * 2, y, col, "right");
  const billTo = [inv.client.name, inv.client.address, inv.client.email, inv.client.taxId && `Tax ID ${inv.client.taxId}`]
    .filter(Boolean)
    .join("\n");
  const from = [business.name, business.address, business.email, business.taxId && `Tax ID ${business.taxId}`]
    .filter(Boolean)
    .join("\n");
  body(billTo, L, y + 14, { width: col - 16 });
  const leftBottom = doc.y;
  body(from, L + col, y + 14, { width: col - 16 });
  const midBottom = doc.y;
  body(formatDate(inv.issueDate, locale), L + col * 2, y + 14, { width: col, align: "right" });
  label("Due", L + col * 2, y + 38, col, "right");
  body(formatDate(inv.dueDate, locale), L + col * 2, y + 52, { width: col, align: "right" });
  y = Math.max(leftBottom, midBottom, doc.y) + 40;

  // ---- line items
  const cQty = L + W * 0.58;
  const cPrice = L + W * 0.7;
  const wNum = W * 0.15;
  const drawHead = (top: number) => {
    label("Description", L, top);
    label("Qty", cQty, top, W * 0.1, "right");
    label("Price", cPrice, top, wNum, "right");
    label("Amount", R - wNum, top, wNum, "right");
    doc.moveTo(L, top + 16).lineTo(R, top + 16).lineWidth(0.6).strokeColor(INK).stroke();
    return top + 26;
  };
  y = drawHead(y);
  const bottomLimit = doc.page.height - doc.page.margins.bottom - 8;
  for (const item of inv.items) {
    const h = doc.font(design.body).fontSize(9.5).heightOfString(item.description, { width: W * 0.55, lineGap: 2 });
    if (y + h > bottomLimit) {
      doc.addPage();
      y = drawHead(doc.page.margins.top);
    }
    body(item.description, L, y, { width: W * 0.55 });
    doc.font(design.numbers).fontSize(9.5).fillColor(INK);
    doc.text(formatQuantity(item.quantity, locale), cQty, y, { width: W * 0.1, align: "right" });
    doc.text(money(item.unitAmount), cPrice, y, { width: wNum, align: "right" });
    doc.text(money(lineTotal(item)), R - wNum, y, { width: wNum, align: "right" });
    y += h + 12;
    doc.moveTo(L, y - 6).lineTo(R, y - 6).lineWidth(0.5).strokeColor(RULE).stroke();
  }

  // ---- totals
  if (y + 110 > bottomLimit) {
    doc.addPage();
    y = doc.page.margins.top;
  }
  y += 8;
  const tl = L + W * 0.55;
  const tw = W * 0.45;
  const row = (name: string, value: string, strong = false) => {
    doc.font(strong ? design.strong : design.body).fontSize(strong ? 11 : 9.5).fillColor(strong ? INK : MUTED).text(name, tl, y, { width: tw / 2 });
    doc.font(strong ? design.strong : design.numbers).fontSize(strong ? 11 : 9.5).fillColor(INK).text(value, tl + tw / 2, y, { width: tw / 2, align: "right" });
    y += strong ? 20 : 17;
  };
  if (inv.tax) {
    row("Subtotal", money(inv.subtotal));
    row(`Tax ${formatQuantity(inv.taxRate, locale)}%`, money(inv.tax));
  }
  doc.moveTo(tl, y).lineTo(R, y).lineWidth(0.6).strokeColor(INK).stroke();
  y += 9;
  row("Total", money(inv.total), true);

  // ---- how to pay
  y += 24;
  const payUrl = inv.status === "sent" || inv.status === "draft" ? inv.paymentLinkUrl || business.paymentUrl : "";
  if (payUrl) {
    if (y + 40 > bottomLimit) {
      doc.addPage();
      y = doc.page.margins.top;
    }
    const bw = 150;
    doc.roundedRect(L, y, bw, 32, 6).fill(accent);
    doc.font(design.medium).fontSize(10).fillColor(readableOn(accent)).text("Pay online", L, y + 10, {
      width: bw,
      align: "center",
      link: payUrl,
    });
    doc.link(L, y, bw, 32, payUrl);
    doc.font(design.body).fontSize(8).fillColor(MUTED).text(payUrl, L + bw + 14, y + 11, { width: W - bw - 14, link: payUrl, lineBreak: false, ellipsis: true });
    y += 52;
  }
  const blocks: [string, string][] = [];
  if (business.bankDetails && inv.status !== "paid") blocks.push(["Bank transfer", business.bankDetails]);
  if (inv.notes) blocks.push(["Notes", inv.notes]);
  for (const [title, text] of blocks) {
    const h = doc.font(design.body).fontSize(9.5).heightOfString(text, { width: W * 0.6, lineGap: 2 }) + 18;
    if (y + h > bottomLimit) {
      doc.addPage();
      y = doc.page.margins.top;
    }
    label(title, L, y);
    body(text, L, y + 14, { width: W * 0.6 });
    y = doc.y + 18;
  }

  // ---- footer on every page
  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    const fy = doc.page.height - doc.page.margins.bottom + 16;
    doc.page.margins.bottom = 0; // drawing below the margin must not open a new page
    const footer = business.footer || [business.name, business.email].filter(Boolean).join("  ·  ");
    doc.font(design.body).fontSize(8).fillColor(MUTED);
    doc.text(footer, L, fy, { width: W * 0.75, lineBreak: false, ellipsis: true });
    if (range.count > 1) doc.text(`${i + 1} / ${range.count}`, R - 60, fy, { width: 60, align: "right", lineBreak: false });
  }

  doc.end();
  return done;
}

/** Picks black or white text for a given background colour. */
export function readableOn(hex: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return "#ffffff";
  const n = parseInt(m[1], 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return lum > 0.4 ? "#111111" : "#ffffff";
}
