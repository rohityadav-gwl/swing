/**
 * Estimated charges for an NSE equity DELIVERY trade (buy one day, sell on a later day).
 *
 * Statutory rates as commonly published by discount brokers. Rates change, so check your broker's
 * charges page and edit DELIVERY_RATES if they differ.
 * Brokerage defaults to ₹0 (most discount brokers charge nothing for delivery).
 */
export const DELIVERY_RATES = {
  /** Brokerage per order, ₹ */
  brokeragePerOrder: 0,
  /** Securities Transaction Tax: 0.1% on buy and on sell */
  sttPct: 0.1,
  /** NSE exchange transaction charge, % of turnover on each side */
  exchangePct: 0.00297,
  /** SEBI turnover fee: ₹10 per crore on each side */
  sebiPerCrore: 10,
  /** Stamp duty: 0.015% on the buy side only */
  stampPct: 0.015,
  /** GST: 18% on brokerage + exchange charge + SEBI fee */
  gstPct: 18,
  /** Depository (DP) charge per stock sold, per day, ₹ incl. GST (varies by broker, about ₹13–16) */
  dpPerSell: 15.34,
};

export interface ChargeBreakdown {
  brokerage: number;
  stt: number;
  exchange: number;
  sebi: number;
  stamp: number;
  gst: number;
  dp: number;
  total: number;
  /** total as % of the buy value */
  pctOfPosition: number;
}

/** Charges for buying `qty` at `buyPrice` and selling at `sellPrice` (delivery). */
export function deliveryCharges(qty: number, buyPrice: number, sellPrice: number, r = DELIVERY_RATES): ChargeBreakdown {
  const buy = qty * buyPrice, sell = qty * sellPrice;
  const brokerage = 2 * r.brokeragePerOrder;
  const stt = ((buy + sell) * r.sttPct) / 100;
  const exchange = ((buy + sell) * r.exchangePct) / 100;
  const sebi = ((buy + sell) * r.sebiPerCrore) / 1e7;
  const stamp = (buy * r.stampPct) / 100;
  const gst = ((brokerage + exchange + sebi) * r.gstPct) / 100;
  const dp = qty > 0 ? r.dpPerSell : 0;
  const total = brokerage + stt + exchange + sebi + stamp + gst + dp;
  return { brokerage, stt, exchange, sebi, stamp, gst, dp, total, pctOfPosition: buy > 0 ? (total / buy) * 100 : 0 };
}
