/** Money is stored in minor units (cents) as integers. */

export function fractionDigits(currency: string): number {
  return new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions()
    .maximumFractionDigits ?? 2;
}

export function toMinor(amount: number, currency: string): number {
  return Math.round(amount * 10 ** fractionDigits(currency));
}

export function toMajor(minor: number, currency: string): number {
  return minor / 10 ** fractionDigits(currency);
}

export function formatMoney(minor: number, currency: string, locale = "en-US"): string {
  return new Intl.NumberFormat(locale, { style: "currency", currency }).format(toMajor(minor, currency));
}

export function isCurrency(code: string): boolean {
  try {
    new Intl.NumberFormat("en", { style: "currency", currency: code });
    return /^[A-Z]{3}$/.test(code);
  } catch {
    return false;
  }
}

export interface LineLike {
  quantity: number;
  unitAmount: number;
}

export function lineTotal(line: LineLike): number {
  return Math.round(line.quantity * line.unitAmount);
}

export function totals(lines: LineLike[], taxRate: number) {
  const subtotal = lines.reduce((sum, l) => sum + lineTotal(l), 0);
  const tax = Math.round((subtotal * taxRate) / 100);
  return { subtotal, tax, total: subtotal + tax };
}

/** Formats a quantity without trailing zeros: 1, 1.5, 0.25 */
export function formatQuantity(q: number, locale = "en-US"): string {
  return new Intl.NumberFormat(locale, { maximumFractionDigits: 3 }).format(q);
}
