import { atr, ema, sma, toPoints } from "@/engine/indicators";
import type { Candle, Evaluation, Params, Signal } from "@/engine/types";
import { ATR_PERIOD, describeStop, longSignal, RISK_PARAMS } from "../helpers";
import type { Strategy } from "../types";

/** Shallow pullback to the 20-EMA in a strong (stacked-average) trend. */
export const ema20Pullback: Strategy = {
  id: "ema20-pullback",
  name: "20-EMA pullback (strong trend)",
  describe: (p) =>
    `Strong trend: EMA${p.emaPeriod} > SMA${p.midSma} > SMA${p.slowSma}. The candle's low touches the EMA${p.emaPeriod} (within ${p.nearPct}% above it) and it closes green above the EMA. ` +
    `Entry at the close. ${describeStop(p, "the candle low")}. Target 1:${p.rr}.`,
  params: [
    { key: "emaPeriod", label: "EMA period", default: 20, min: 5, max: 100, int: true, group: "Setup" },
    { key: "midSma", label: "Mid SMA", default: 50, min: 10, max: 200, int: true, group: "Setup" },
    { key: "slowSma", label: "Slow SMA", default: 200, min: 50, max: 400, int: true, group: "Setup" },
    { key: "nearPct", label: "Touch: low ≤ EMA +%", default: 1, min: 0, max: 10, step: 0.1, group: "Setup" },
    ...RISK_PARAMS,
  ],
  warmupBars: (p) => p.slowSma + 5,
  evaluate(c: Candle[], p: Params): Evaluation {
    const atrs = atr(c, ATR_PERIOD);
    const closes = c.map((x) => x.close);
    const e = ema(closes, p.emaPeriod), m = sma(closes, p.midSma), s = sma(closes, p.slowSma);
    const signals: (Signal | null)[] = c.map((x, i) => {
      if (e[i] == null || m[i] == null || s[i] == null) return null;
      const stacked = e[i]! > m[i]! && m[i]! > s[i]!;
      const touched = x.low <= e[i]! * (1 + p.nearPct / 100);
      if (!(stacked && touched && x.close > x.open && x.close > e[i]!)) return null;
      return longSignal(c, i, x.low, p, atrs);
    });
    const dates = c.map((x) => x.date);
    return {
      signals,
      blocked: [],
      overlays: [
        { id: "ema", label: `EMA ${p.emaPeriod}`, color: "#22c55e", points: toPoints(dates, e) },
        { id: "mid", label: `SMA ${p.midSma}`, color: "#f59e0b", points: toPoints(dates, m) },
        { id: "slow", label: `SMA ${p.slowSma}`, color: "#a855f7", points: toPoints(dates, s) },
      ],
    };
  },
};
