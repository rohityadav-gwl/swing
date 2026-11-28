import { atr, priorHighest, priorLowest, sma, toPoints } from "@/engine/indicators";
import type { Blocked, Candle, Evaluation, Params, Signal } from "@/engine/types";
import { ATR_PERIOD, chanceFrom, describeStop, longSignal, RISK_PARAMS, shortSignal } from "./helpers";
import type { Strategy, WatchItem } from "./types";

/** 52-week-high breakout on volume (classic momentum / CAN SLIM style). */
export const breakout52w: Strategy = {
  id: "breakout-52w",
  name: "52-week high breakout",
  describe: (p) =>
    `Close above the highest high of the previous ${p.lookback} days${p.volMult > 0 ? `, on volume at least ${p.volMult}× the ${p.volPeriod}-day average` : ""}, with a green candle. ` +
    (p.minBaseDays > 0 ? `Fresh breakouts only: no trading at the high in the previous ${p.minBaseDays} days (a base). ` : "") +
    `Entry at the close. ${describeStop(p, "the breakout candle's low")}. Target 1:${p.rr}. ` +
    `Short (when shorts are enabled): a red close below the lowest low of the previous ${p.lookback} days on the same volume rule, SL above the candle high.`,
  params: [
    { key: "lookback", label: "Breakout lookback (days)", default: 252, min: 20, max: 500, int: true, group: "Setup" },
    { key: "volPeriod", label: "Volume average (days)", default: 50, min: 5, max: 200, int: true, group: "Setup", showIf: { key: "volMult", op: ">", value: 0 } },
    { key: "volMult", label: "Volume ≥ × average (0 = off)", default: 1.5, min: 0, max: 10, step: 0.1, group: "Setup" },
    ...RISK_PARAMS,
    { key: "minBaseDays", label: "Fresh breakout: base of N days (0 = off)", default: 0, min: 0, max: 250, int: true, group: "Re-entry protection", hint: "Optional. Only buy if the stock did NOT trade at its high in the previous N days (a base), not a re-trigger after a recent breakout. Research: with a 10-trade limit, 20 gave better trades and lower drawdown but about 15–30% less profit; without a limit it cut profit by more than half" },
  ],
  watch,
  warmupBars: (p) => Math.max(p.lookback, p.volMult > 0 ? p.volPeriod : 0, p.minBaseDays) + 5,
  evaluate(c: Candle[], p: Params): Evaluation {
    const atrs = atr(c, ATR_PERIOD);
    const highs = c.map((x) => x.high);
    const hh = priorHighest(highs, p.lookback);
    const ll = priorLowest(c.map((x) => x.low), p.lookback);
    const recent = p.minBaseDays > 0 ? priorHighest(highs, p.minBaseDays) : null;
    const av = sma(c.map((x) => x.volume), p.volPeriod);
    const blocked: Blocked[] = [];
    const signals: (Signal | null)[] = c.map((x, i) => {
      const h = hh[i], v = av[i - 1];
      if (h == null || i < 1) return null;
      // volMult = 0 turns the volume rule off, so the (hidden) volume average must not hold signals back either.
      const volOk = p.volMult <= 0 || (v != null && x.volume >= p.volMult * v);
      // Breakdown short (mirror): red close below the prior low on volume. Traded only if the engine allows shorts.
      const l = ll[i];
      if (l != null && x.close < l && x.close < x.open && volOk) return shortSignal(c, i, x.high, p, atrs);
      if (!(x.close > h && x.close > x.open && volOk)) return null;
      // Fresh breakout: the high must have been set before the last N days (recent highs strictly below it).
      if (recent && recent[i] != null && recent[i]! >= h) {
        blocked.push({ index: i, date: x.date, reason: "no-base", detail: `traded at its high within the last ${p.minBaseDays} days (no base)` });
        return null;
      }
      return longSignal(c, i, x.low, p, atrs);
    });
    const dates = c.map((x) => x.date);
    return {
      signals,
      blocked,
      overlays: [
        { id: "hh", label: `${p.lookback}d high`, color: "#3b82f6", points: toPoints(dates, hh) },
        { id: "ll", label: `${p.lookback}d low`, color: "#f43f5e", points: toPoints(dates, ll) },
      ],
    };
  },
};

/**
 * Chance of a signal within 7 trading days by distance below the prior high, in ATR(14) units (upper bound, chance %).
 * Fitted on NIFTY 200 2017–22; confirmed on 2023–26 and Smallcap 250 (docs/research-watchlist.md).
 */
const BREAKOUT_CHANCE = [[0.25, 31], [0.5, 30], [0.75, 27], [1, 26], [1.5, 21], [2, 15], [3, 10], [5, 3], [Infinity, 0]] as const;

/** Watchlist: closing at or below the prior high, no signal today. Ranked by distance in ATRs (research winner). */
function watch(c: Candle[], p: Params): WatchItem | null {
  const i = c.length - 1;
  if (i < 1) return null;
  const h = priorHighest(c.map((x) => x.high), p.lookback)[i];
  const a = atr(c, ATR_PERIOD)[i];
  const v = sma(c.map((x) => x.volume), p.volPeriod)[i];
  if (h == null || a == null || a <= 0 || c[i].close > h) return null;
  if (breakout52w.evaluate(c.slice(-Math.max(p.lookback, p.volMult > 0 ? p.volPeriod : 0, ATR_PERIOD) - 5), p).signals.at(-1)) return null;
  const distance = (h - c[i].close) / a;
  const volNeed = v != null && p.volMult > 0 ? ` on volume ≥ ${Math.round(p.volMult * v).toLocaleString("en-IN")} shares (${p.volMult}× the ${p.volPeriod}-day average)` : "";
  return {
    distance,
    distanceLabel: `${distance.toFixed(2)} ATR (${(((h - c[i].close) / c[i].close) * 100).toFixed(1)}%) below the ${p.lookback}-day high`,
    chance: chanceFrom(BREAKOUT_CHANCE, distance),
    level: h,
    trigger: `A green close above ₹${h.toFixed(2)}${volNeed}`,
  };
}
