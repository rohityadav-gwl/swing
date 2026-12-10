import { OPTION_RATES, OPTION_RULES, optionChargesDetail } from "./options-momentum";
import { SPREAD_RULES, spreadPnl } from "./options-spread";

/**
 * Paper-trading cost settings for the NIFTY options strategies, chosen on the Options page and applied to every
 * trade, past ones included. Government charges (STT, exchange, SEBI, stamp, GST) are fixed; brokerage and
 * slippage are the user's choice.
 *
 * The paper engines store fills WITH slippage at the recorded defaults below (momentum: 0.5% of the price,
 * spread: 0.5 point per order). Recomputing a trade first takes the slippage back out of the stored fill to get
 * the traded market price, then applies the chosen slippage and brokerage. Stored rows are never changed.
 */

/** Slippage as a % of the traded price, or a fixed number of points (₹) per order. */
export type SlippageUnit = "pct" | "pts";

export interface CostSettings {
  /** ₹ per order (each buy or sell) */
  brokeragePerOrder: number;
  /** Momentum buying: slippage against us on each order, in `momentumSlippageUnit` */
  momentumSlippage: number;
  momentumSlippageUnit: SlippageUnit;
  /** Overnight spread: slippage against us on each order, in `spreadSlippageUnit` */
  spreadSlippage: number;
  spreadSlippageUnit: SlippageUnit;
}

export const BROKERAGE_CHOICES = [0, 5, 10, 20] as const;
/** 0.1 … 1.0 in steps of 0.1 (% of the price or points, per the unit chosen) */
export const SLIPPAGE_CHOICES = Array.from({ length: 10 }, (_, i) => (i + 1) / 10);

/** Slippage the paper engines record fills with. Stored rows depend on these: do not change without migrating them. */
export const RECORDED = { momentumSlippagePct: OPTION_RULES.slippagePct, spreadSlippagePts: SPREAD_RULES.slippagePts };

export const DEFAULT_COSTS: CostSettings = {
  brokeragePerOrder: OPTION_RATES.brokeragePerOrder,
  momentumSlippage: RECORDED.momentumSlippagePct,
  momentumSlippageUnit: "pct",
  // 0.5% of the price: the sold leg sits near ₹100, so about the 0.5 point the engine records.
  spreadSlippage: 0.5,
  spreadSlippageUnit: "pct",
};

const unitOf = (v: unknown, fallback: SlippageUnit): SlippageUnit => (v === "pts" || v === "pct" ? v : fallback);

const pick = (v: unknown, choices: readonly number[], fallback: number) => {
  const n = typeof v === "string" ? Number(v) : v;
  const hit = typeof n === "number" ? choices.find((c) => Math.abs(c - n) < 1e-9) : undefined;
  return hit ?? fallback;
};

/** Settings from untrusted input (saved JSON, a request body): anything not one of the choices falls back to the default. */
export function parseCosts(v: unknown): CostSettings {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  return {
    brokeragePerOrder: pick(o.brokeragePerOrder, BROKERAGE_CHOICES, DEFAULT_COSTS.brokeragePerOrder),
    // *SlippagePct / spreadSlippagePts: keys saved before the unit became a choice (2026-12-10)
    momentumSlippage: pick(o.momentumSlippage ?? o.momentumSlippagePct, SLIPPAGE_CHOICES, DEFAULT_COSTS.momentumSlippage),
    momentumSlippageUnit: unitOf(o.momentumSlippageUnit, DEFAULT_COSTS.momentumSlippageUnit),
    spreadSlippage: pick(o.spreadSlippage ?? o.spreadSlippagePct ?? o.spreadSlippagePts, SLIPPAGE_CHOICES, DEFAULT_COSTS.spreadSlippage),
    spreadSlippageUnit: unitOf(o.spreadSlippageUnit, DEFAULT_COSTS.spreadSlippageUnit),
  };
}

export const isDefaultCosts = (c: CostSettings) =>
  (Object.keys(DEFAULT_COSTS) as (keyof CostSettings)[]).every((k) => c[k] === DEFAULT_COSTS[k]);

/** F&O charge rates with the chosen brokerage (government charges unchanged). */
export const ratesFor = (c: CostSettings) => ({ ...OPTION_RATES, brokeragePerOrder: c.brokeragePerOrder });

const paise = (p: number) => Math.round(p * 100 + 1e-6) / 100;

// ── Momentum buying (recorded at 0.5%) ──────────────────────────────────────────────────────────────────────────

/** Paper buy at market + pct %. */
export const buyAt = (price: number, pct: number) => paise(price * (1 + pct / 100));
/** Paper sell at market − pct %. */
export const sellAt = (price: number, pct: number) => paise(price * (1 - pct / 100));
/** Paper buy at market + slippage (a % of the price, or points). */
export const slipBuy = (price: number, v: number, unit: SlippageUnit) => (unit === "pct" ? buyAt(price, v) : paise(price + v));
/** Paper sell at market − slippage (a % of the price, or points), never below ₹0. */
export const slipSell = (price: number, v: number, unit: SlippageUnit) => (unit === "pct" ? sellAt(price, v) : paise(Math.max(0, price - v)));
/** "0.5%" or "0.5 pt" */
export const slipText = (v: number, unit: SlippageUnit) => (unit === "pct" ? `${v}%` : `${v} pt`);

/** Market price behind a stored momentum buy fill (exact to the paisa: the round trip error is under half a paisa). */
export const rawBuy = (fill: number) => paise(fill / (1 + RECORDED.momentumSlippagePct / 100));
/** Market price behind a stored momentum sell fill. */
export const rawSell = (exit: number) => paise(exit / (1 - RECORDED.momentumSlippagePct / 100));

export interface MomentumRowIn {
  status: string;
  qty: number;
  fill: number | null;
  exitPrice: number | null;
  /** On a closed trade: the traded price at the exit (stored by the engine) */
  lastPrice: number | null;
  pnl: number | null;
}

/** The traded market prices of a momentum paper trade (null where it has no buy / no exit yet). */
export function momentumMarket(r: MomentumRowIn): { entry: number | null; exit: number | null } {
  const entry = r.fill == null ? null : rawBuy(r.fill);
  if (r.exitPrice == null) return { entry, exit: null };
  // Closed trades keep the traded exit price in lastPrice; use it when it matches the stored fill.
  const exit = r.status === "closed" && r.lastPrice != null && sellAt(r.lastPrice, RECORDED.momentumSlippagePct) === r.exitPrice
    ? r.lastPrice : rawSell(r.exitPrice);
  return { entry, exit };
}

/**
 * A momentum paper trade at the chosen costs: `fill` and `exitPrice` become the paper prices with the chosen
 * slippage, `pnl` the net after the chosen brokerage and the fixed charges. `marketFill` / `marketExit` are the
 * traded prices. The stop-loss level and exit time stay as traded.
 */
export function repriceMomentum<T extends MomentumRowIn>(r: T, c: CostSettings): T & { marketFill: number | null; marketExit: number | null } {
  const m = momentumMarket(r);
  const fill = m.entry == null ? null : slipBuy(m.entry, c.momentumSlippage, c.momentumSlippageUnit);
  const exitPrice = m.exit == null ? null : slipSell(m.exit, c.momentumSlippage, c.momentumSlippageUnit);
  const pnl = r.status === "closed" && fill != null && exitPrice != null ? momentumPnl(r.qty, fill, exitPrice, c) : r.pnl;
  return { ...r, fill, exitPrice, pnl, marketFill: m.entry, marketExit: m.exit };
}

/** Net P&L of a momentum trade from paper fills (slippage included) at the chosen brokerage. */
export const momentumPnl = (qty: number, fill: number, exit: number, c: CostSettings) =>
  (exit - fill) * qty - optionChargesDetail(qty, fill, exit, ratesFor(c)).total;

// ── Overnight spread (recorded at 0.5 pt) ────────────────────────────────────────────────────────────────────────

export interface SpreadRowIn {
  status: string;
  qty: number;
  sellEntry: number | null;
  buyEntry: number | null;
  sellExit: number | null;
  buyExit: number | null;
  pnl: number | null;
}

/**
 * Traded prices behind stored spread fills: sells (the sold leg's entry, the hedge's exit) were filled `pts` lower,
 * buys `pts` higher. A sell fill floored at ₹0 is taken as ₹0 + pts (the real price was at most that).
 */
export function spreadMarket(r: SpreadRowIn) {
  const s = RECORDED.spreadSlippagePts;
  const up = (p: number | null) => (p == null ? null : paise(p + s));
  const down = (p: number | null) => (p == null ? null : paise(Math.max(0, p - s)));
  return { sellEntry: up(r.sellEntry), buyEntry: down(r.buyEntry), sellExit: down(r.sellExit), buyExit: up(r.buyExit) };
}

/** A spread paper trade at the chosen costs (fills with the chosen slippage, net P&L with the chosen brokerage). */
export function repriceSpread<T extends SpreadRowIn>(r: T, c: CostSettings): T {
  const m = spreadMarket(r);
  // Stored fills carry the engine's 0.5 point; the chosen slippage applies to each traded price.
  const sell = (x: number | null) => (x == null ? null : slipSell(x, c.spreadSlippage, c.spreadSlippageUnit));
  const buy = (x: number | null) => (x == null ? null : slipBuy(x, c.spreadSlippage, c.spreadSlippageUnit));
  const out = { ...r, sellEntry: sell(m.sellEntry), buyEntry: buy(m.buyEntry), sellExit: buy(m.sellExit), buyExit: sell(m.buyExit) };
  if (r.status === "closed" && out.sellEntry != null && out.buyEntry != null && out.sellExit != null && out.buyExit != null) {
    out.pnl = spreadPnl(r.qty, out.sellEntry, out.sellExit, out.buyEntry, out.buyExit, ratesFor(c)).net;
  }
  return out;
}

/** "₹20/order · 0.5% slippage" style label. */
export const costsLabel = (c: CostSettings, strategy: "momentum" | "spread") =>
  `₹${c.brokeragePerOrder}/order, ${strategy === "momentum" ? slipText(c.momentumSlippage, c.momentumSlippageUnit) : slipText(c.spreadSlippage, c.spreadSlippageUnit)} slippage`;
