import type { Candle, ParamDef, Params, Signal } from "@/engine/types";

export const ATR_PERIOD = 14;

/**
 * Shared stop-loss + target settings.
 * Stop = (setup low − slAtrMult × ATR14) × (1 − slBufferPct%). Target = entry + rr × risk.
 * Default 1 ATR / 0%: in research (docs/research-stops.md) it beat "1% below the low" for both strategies.
 */
export const RISK_PARAMS: ParamDef[] = [
  { key: "slAtrMult", label: "SL: ATRs below the low", default: 1, min: 0, max: 10, step: 0.25, group: "Risk", hint: "Stop = setup low − this × ATR(14), the stock's average daily range. Scales with volatility. Research: 1 ATR beat 1% below the low in both strategies" },
  { key: "slBufferPct", label: "SL: extra % below the low", default: 0, min: 0, max: 20, step: 0.1, group: "Risk", hint: "Added on top of the ATR buffer. The original rule was ATR 0 + 1%" },
  { key: "rr", label: "Target (R multiple)", default: 2, min: 0.5, max: 20, step: 0.5, group: "Risk", hint: "2 = 1:2 risk-reward" },
];

/** The rule used before the stop-loss research, for reproducing old results. */
export const LEGACY_STOP: Params = { slAtrMult: 0, slBufferPct: 1 };

export function stopLevel(stopBase: number, atrValue: number | null, p: Params): number | null {
  if (p.slAtrMult > 0 && atrValue == null) return null;
  return (stopBase - p.slAtrMult * (atrValue ?? 0)) * (1 - p.slBufferPct / 100);
}

/** Long entry at bar i's close with the shared stop rule. `atrs` = atr(candles, ATR_PERIOD). */
export function longSignal(c: Candle[], i: number, stopBase: number, p: Params, atrs: (number | null)[]): Signal | null {
  const entry = c[i].close;
  const stopLoss = stopLevel(stopBase, atrs[i], p);
  if (stopLoss == null || stopLoss <= 0) return null;
  const risk = entry - stopLoss;
  if (risk <= 0) return null;
  return { index: i, date: c[i].date, entry, stopLoss, target: entry + p.rr * risk, riskPct: (risk / entry) * 100 };
}

/** Short entry at bar i's close: stop = (setup high + ATR buffer) × (1 + %); target = entry − rr × risk. */
export function shortSignal(c: Candle[], i: number, stopBase: number, p: Params, atrs: (number | null)[]): Signal | null {
  if (p.slAtrMult > 0 && atrs[i] == null) return null;
  const entry = c[i].close;
  const stopLoss = (stopBase + p.slAtrMult * (atrs[i] ?? 0)) * (1 + p.slBufferPct / 100);
  const risk = stopLoss - entry;
  if (risk <= 0) return null;
  const target = entry - p.rr * risk;
  if (target <= 0) return null;
  return { side: "short", index: i, date: c[i].date, entry, stopLoss, target, riskPct: (risk / entry) * 100 };
}

/** Plain-English stop description, e.g. "SL 1 ATR below the candle low". */
export function describeStop(p: Params, what: string): string {
  const parts = [p.slAtrMult > 0 ? `${p.slAtrMult} ATR` : "", p.slBufferPct > 0 ? `${p.slBufferPct}%` : ""].filter(Boolean);
  return parts.length ? `SL ${parts.join(" + ")} below ${what}` : `SL at ${what}`;
}

/**
 * Look up a calibrated chance from a bucket table: [[upperBound, chance%], ...] sorted by bound.
 * Values above the last bound get the last chance.
 */
export function chanceFrom(table: readonly (readonly [number, number])[], x: number): number {
  for (const [hi, p] of table) if (x < hi) return p;
  return table[table.length - 1][1];
}

/** Watchlist horizon in trading days (matches the research calibration). */
export const WATCH_HORIZON = 7;
