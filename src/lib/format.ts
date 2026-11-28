export const inr = (n: number, d = 0) =>
  n.toLocaleString("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: d, minimumFractionDigits: d });
export const num = (n: number, d = 2) => n.toLocaleString("en-IN", { maximumFractionDigits: d, minimumFractionDigits: d });
export const pnlClass = (n: number) => (n > 0 ? "text-emerald-600" : n < 0 ? "text-rose-600" : "");

export type Currency = "INR" | "USD";
/** Money in the account currency: ₹ with Indian grouping, or $ (cents shown for small amounts). */
export const money = (n: number, currency: Currency = "INR", d?: number) =>
  currency === "USD"
    ? n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: d ?? (Math.abs(n) < 100 ? 2 : 0), minimumFractionDigits: d ?? (Math.abs(n) < 100 ? 2 : 0) })
    : inr(n, d ?? 0);
