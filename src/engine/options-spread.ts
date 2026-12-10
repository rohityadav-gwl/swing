import { OPTION_RATES, optionChargesDetail } from "./options-momentum";

/**
 * NIFTY overnight hedged option selling (researched Dec 2026, paper-traded live from NSE's option chain):
 *  - 3:25 PM on each trading day, NIFTY vs the previous day's close decides the direction.
 *    Up day: SELL the ATM PE and BUY the PE 200 points lower. Down day: SELL the ATM CE and BUY the CE 200 points higher.
 *    ATM = NIFTY at 3:25 rounded to the nearest 50. Nearest expiry after today (an expiry-day entry uses the next one).
 *  - Exit both legs at 9:20 AM on the next trading day. No stop loss: the bought option caps the loss at
 *    (200 − credit) × lot.
 *  - 1 lot (65). Slippage 0.5 point per order (1 point per leg for the round trip), as in the research.
 *
 * Pure functions, so the rules are unit-tested apart from NSE and the database.
 */

export const SPREAD_RULES = {
  /** Entry prices are NSE's trades at this time */
  entryAt: "15:25",
  /** A check after this time no longer enters (the alert would come after the close) */
  entryUntil: "15:35",
  /** Exit prices on the next trading day */
  exitAt: "09:20",
  strikeStep: 50,
  /** Distance of the bought (hedge) option from the sold one, points */
  hedgeWidth: 200,
  qty: 65,
  /** Paper slippage per order, points: sells fill this much lower, buys this much higher */
  slippagePts: 0.5,
};
export type SpreadRules = typeof SPREAD_RULES;

export type Direction = "up" | "down";

const paise = (p: number) => Math.round(p * 100 + 1e-6) / 100;

/** The day's direction at 3:25 PM; null when NIFTY is exactly at the previous close (no trade). */
export function direction(spot: number, prevClose: number): Direction | null {
  if (spot > prevClose) return "up";
  if (spot < prevClose) return "down";
  return null;
}

/** Which options to sell and buy for the direction. */
export function spreadLegs(spot: number, dir: Direction, rules: SpreadRules = SPREAD_RULES) {
  const atm = Math.round(spot / rules.strikeStep) * rules.strikeStep;
  return dir === "up"
    ? { side: "PE" as const, sellStrike: atm, buyStrike: atm - rules.hedgeWidth }
    : { side: "CE" as const, sellStrike: atm, buyStrike: atm + rules.hedgeWidth };
}

/** Paper fills when opening: the sold option fills lower, the bought one higher. */
export const openFills = (sellPrice: number, buyPrice: number, rules: SpreadRules = SPREAD_RULES) => ({
  sell: paise(Math.max(0, sellPrice - rules.slippagePts)),
  buy: paise(buyPrice + rules.slippagePts),
});

/** Paper fills when closing: the sold option is bought back higher, the hedge is sold lower. */
export const closeFills = (sellLegPrice: number, buyLegPrice: number, rules: SpreadRules = SPREAD_RULES) => ({
  sellLeg: paise(sellLegPrice + rules.slippagePts),
  buyLeg: paise(Math.max(0, buyLegPrice - rules.slippagePts)),
});

/** Premium received per unit when opening (fills). */
export const credit = (sellFill: number, buyFill: number) => paise(sellFill - buyFill);

/** Largest possible loss before charges, ₹: (width − credit) × qty. */
export const maxLoss = (sellFill: number, buyFill: number, rules: SpreadRules = SPREAD_RULES, qty = rules.qty) =>
  Math.max(0, rules.hedgeWidth - credit(sellFill, buyFill)) * qty;

/**
 * P&L of a closed spread. The sold leg: sold at `sellIn`, bought back at `sellOut`.
 * The hedge: bought at `buyIn`, sold at `buyOut`. Prices are fills (slippage included). Four orders.
 */
export function spreadPnl(qty: number, sellIn: number, sellOut: number, buyIn: number, buyOut: number, rates = OPTION_RATES) {
  const gross = ((sellIn - sellOut) + (buyOut - buyIn)) * qty;
  const sold = optionChargesDetail(qty, sellOut, sellIn, rates);
  const hedge = optionChargesDetail(qty, buyIn, buyOut, rates);
  const charges = sold.total + hedge.total;
  return {
    gross,
    charges,
    net: gross - charges,
    detail: {
      brokerage: sold.brokerage + hedge.brokerage,
      stt: sold.stt + hedge.stt,
      exchange: sold.exchange + hedge.exchange,
      sebi: sold.sebi + hedge.sebi,
      stamp: sold.stamp + hedge.stamp,
      gst: sold.gst + hedge.gst,
    },
  };
}
