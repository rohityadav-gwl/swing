export const inr = (n: number, d = 0) =>
  n.toLocaleString("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: d, minimumFractionDigits: d });
export const num = (n: number, d = 2) => n.toLocaleString("en-IN", { maximumFractionDigits: d, minimumFractionDigits: d });
export const pnlClass = (n: number) => (n > 0 ? "text-emerald-600" : n < 0 ? "text-rose-600" : "");
