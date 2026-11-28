import { atr, sma, toPoints } from "@/engine/indicators";
import type { Candle, Evaluation, Params, Signal } from "@/engine/types";
import { ATR_PERIOD, describeStop, longSignal, RISK_PARAMS } from "../helpers";
import type { Strategy } from "../types";

/** Inside-bar breakout in an uptrend: a pause (inside day) then a close above the mother bar's high. */
export const insideBar: Strategy = {
  id: "inside-bar",
  name: "Inside-bar breakout (uptrend)",
  describe: (p) =>
    `Uptrend: close above SMA${p.fastSma} and SMA${p.fastSma} above SMA${p.slowSma}. Yesterday was an inside bar (its range sat inside the day before). ` +
    `Today closes above the mother bar's high. Entry at the close. ${describeStop(p, "the inside bar's low")}. Target 1:${p.rr}.`,
  params: [
    { key: "fastSma", label: "Fast SMA", default: 50, min: 5, max: 200, int: true, group: "Setup" },
    { key: "slowSma", label: "Slow SMA", default: 200, min: 20, max: 400, int: true, group: "Setup" },
    ...RISK_PARAMS,
  ],
  warmupBars: (p) => p.slowSma + 5,
  evaluate(c: Candle[], p: Params): Evaluation {
    const atrs = atr(c, ATR_PERIOD);
    const closes = c.map((x) => x.close);
    const f = sma(closes, p.fastSma), s = sma(closes, p.slowSma);
    const signals: (Signal | null)[] = c.map((x, i) => {
      if (i < 2 || f[i] == null || s[i] == null) return null;
      const mother = c[i - 2], inside = c[i - 1];
      const isInside = inside.high < mother.high && inside.low > mother.low;
      if (!(isInside && x.close > mother.high && x.close > f[i]! && f[i]! > s[i]!)) return null;
      return longSignal(c, i, inside.low, p, atrs);
    });
    const dates = c.map((x) => x.date);
    return {
      signals,
      blocked: [],
      overlays: [
        { id: "fast", label: `SMA ${p.fastSma}`, color: "#f59e0b", points: toPoints(dates, f) },
        { id: "slow", label: `SMA ${p.slowSma}`, color: "#a855f7", points: toPoints(dates, s) },
      ],
    };
  },
};
