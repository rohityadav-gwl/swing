import { atr, priorHighest, priorLowest, toPoints } from "@/engine/indicators";
import type { Candle, Evaluation, Params, Signal } from "@/engine/types";
import { ATR_PERIOD, describeStop, longSignal, RISK_PARAMS, shortSignal } from "./helpers";
import type { Strategy } from "./types";

/**
 * Breakout retest (support/resistance role reversal):
 *  1. Within the last `retestBars` bars, a close broke above the prior `lookback`-bar high (resistance).
 *  2. Price pulls back: today's low comes within `touchAtr` × ATR of that old resistance level.
 *  3. Today closes green ABOVE the level (old resistance held as support) → long at the close.
 * Short mirror: a close below the prior low (support), a rally back to it, a red close below it.
 */
export const breakoutRetest: Strategy = {
  id: "breakout-retest",
  name: "Breakout retest (support/resistance)",
  describe: (p) =>
    `A close above the ${p.lookback}-bar high (resistance) within the last ${p.retestBars} bars, then price pulls back to that level ` +
    `(low within ${p.touchAtr} ATR of it) and closes green above it: old resistance is now support. Entry at the close. ` +
    `${describeStop(p, "the retest candle's low")}. Target 1:${p.rr}. Short: the mirror image at broken support.`,
  params: [
    { key: "lookback", label: "Resistance lookback (bars)", default: 20, min: 5, max: 500, int: true, group: "Setup" },
    { key: "retestBars", label: "Retest within N bars of the breakout", default: 10, min: 1, max: 100, int: true, group: "Setup" },
    { key: "touchAtr", label: "Touch: low within N ATR of the level", default: 0.5, min: 0, max: 5, step: 0.1, group: "Setup" },
    ...RISK_PARAMS,
  ],
  warmupBars: (p) => p.lookback + p.retestBars + ATR_PERIOD + 5,
  evaluate(c: Candle[], p: Params): Evaluation {
    const atrs = atr(c, ATR_PERIOD);
    const hh = priorHighest(c.map((x) => x.high), p.lookback);
    const ll = priorLowest(c.map((x) => x.low), p.lookback);
    const signals: (Signal | null)[] = new Array(c.length).fill(null);
    let res: { level: number; at: number } | null = null; // most recent broken resistance
    let sup: { level: number; at: number } | null = null; // most recent broken support
    for (let i = 1; i < c.length; i++) {
      const x = c[i], a = atrs[i];
      // Retest checks use levels broken on EARLIER bars.
      if (a != null && res && i - res.at <= p.retestBars && i > res.at) {
        if (x.low <= res.level + p.touchAtr * a && x.close > res.level && x.close > x.open) {
          signals[i] = longSignal(c, i, x.low, p, atrs);
          res = null; // one retest entry per breakout
        }
      }
      if (!signals[i] && a != null && sup && i - sup.at <= p.retestBars && i > sup.at) {
        if (x.high >= sup.level - p.touchAtr * a && x.close < sup.level && x.close < x.open) {
          signals[i] = shortSignal(c, i, x.high, p, atrs);
          sup = null;
        }
      }
      // Record new breakouts on this bar (become retest candidates from the next bar).
      if (hh[i] != null && x.close > hh[i]!) res = { level: hh[i]!, at: i };
      if (ll[i] != null && x.close < ll[i]!) sup = { level: ll[i]!, at: i };
    }
    const dates = c.map((x) => x.date);
    return {
      signals,
      blocked: [],
      overlays: [
        { id: "res", label: `${p.lookback}-bar high`, color: "#3b82f6", points: toPoints(dates, hh) },
        { id: "sup", label: `${p.lookback}-bar low`, color: "#f43f5e", points: toPoints(dates, ll) },
      ],
    };
  },
};
