import { atr, rsi, sma, toPoints } from "@/engine/indicators";
import type { Candle, Evaluation, Params, Signal } from "@/engine/types";
import { ATR_PERIOD, describeStop, longSignal, RISK_PARAMS } from "../helpers";
import type { Strategy } from "../types";

/** Short-term oversold pullback inside a long-term uptrend (Connors RSI-2). */
export const rsi2Pullback: Strategy = {
  id: "rsi2-pullback",
  name: "RSI-2 oversold pullback",
  describe: (p) =>
    `The stock is above its ${p.trendSma}-day SMA (long-term uptrend) and RSI(${p.rsiPeriod}) closes below ${p.rsiMax} (short-term oversold). ` +
    `Entry at the close. ${describeStop(p, "the signal candle's low")}. Target 1:${p.rr}.`,
  params: [
    { key: "trendSma", label: "Uptrend SMA", default: 200, min: 20, max: 400, int: true, group: "Setup" },
    { key: "rsiPeriod", label: "RSI period", default: 2, min: 2, max: 30, int: true, group: "Setup" },
    { key: "rsiMax", label: "RSI below", default: 10, min: 1, max: 50, group: "Setup" },
    ...RISK_PARAMS,
  ],
  warmupBars: (p) => p.trendSma + 5,
  evaluate(c: Candle[], p: Params): Evaluation {
    const atrs = atr(c, ATR_PERIOD);
    const closes = c.map((x) => x.close);
    const t = sma(closes, p.trendSma), r = rsi(closes, p.rsiPeriod);
    const signals: (Signal | null)[] = c.map((x, i) =>
      t[i] != null && r[i] != null && x.close > t[i]! && r[i]! < p.rsiMax ? longSignal(c, i, x.low, p, atrs) : null,
    );
    return { signals, blocked: [], overlays: [{ id: "trend", label: `SMA ${p.trendSma}`, color: "#a855f7", points: toPoints(c.map((x) => x.date), t) }] };
  },
};
