import { atr, priorHighest, priorLowest } from "@/engine/indicators";
import type { Candle, Params } from "@/engine/types";
import { breakout52w } from "./breakout-52w";
import { ATR_PERIOD, chanceFrom, describeStop } from "./helpers";
import type { Strategy, WatchItem } from "./types";

/**
 * 20-day breakout (Donchian / Turtle system 1) for crypto: the 52-week-breakout rules with a 20-day lookback and
 * no volume rule. Winner of scripts/research-crypto.ts on BTC, ETH and gold (docs/research-crypto-*.txt).
 */
const DEFAULTS: Record<string, number> = { lookback: 20, volMult: 0 };

/**
 * Chance of a breakout within 7 daily candles by distance below the prior 20-day high, in ATR(14).
 * Fitted on 14 coins 2018–22, checked on 2023→ (scripts/research-crypto-watch.ts).
 */
const DONCHIAN_CHANCE = [[0.25, 62], [0.5, 57], [0.75, 56], [1, 46], [1.5, 35], [2, 23], [3, 11], [5, 6], [Infinity, 3]] as const;
/** Same for a breakdown (red close below the prior 20-day low), by distance above the low. */
const DONCHIAN_SHORT_CHANCE = [[0.25, 57], [0.5, 52], [0.75, 45], [1, 39], [1.5, 23], [2, 16], [3, 11], [5, 6], [Infinity, 1]] as const;

const usd = (n: number) => `$${n.toLocaleString("en-US", { maximumFractionDigits: n >= 100 ? 2 : 4 })}`;

function watch(c: Candle[], p: Params, side: "long" | "short" = "long"): WatchItem | null {
  const i = c.length - 1;
  if (i < 1) return null;
  if (side === "short") return watchShort(c, p);
  const h = priorHighest(c.map((x) => x.high), p.lookback)[i];
  const a = atr(c, ATR_PERIOD)[i];
  if (h == null || a == null || a <= 0 || c[i].close > h) return null;
  if (donchian20.evaluate(c.slice(-Math.max(p.lookback, p.volPeriod, ATR_PERIOD) - 5), p).signals.at(-1)) return null;
  const distance = (h - c[i].close) / a;
  return {
    side: "long",
    distance,
    distanceLabel: `${(((h - c[i].close) / c[i].close) * 100).toFixed(1)}% (${distance.toFixed(2)} ATR) below the ${p.lookback}-day high`,
    chance: chanceFrom(DONCHIAN_CHANCE, distance),
    level: h,
    trigger: `A green daily close above ${usd(h)} (candle closes 05:30 IST)`,
  };
}

function watchShort(c: Candle[], p: Params): WatchItem | null {
  const i = c.length - 1;
  const l = priorLowest(c.map((x) => x.low), p.lookback)[i];
  const a = atr(c, ATR_PERIOD)[i];
  if (l == null || a == null || a <= 0 || c[i].close < l) return null;
  if (donchian20.evaluate(c.slice(-Math.max(p.lookback, p.volPeriod, ATR_PERIOD) - 5), p).signals.at(-1)) return null;
  const distance = (c[i].close - l) / a;
  return {
    side: "short",
    distance,
    distanceLabel: `${(((c[i].close - l) / c[i].close) * 100).toFixed(1)}% (${distance.toFixed(2)} ATR) above the ${p.lookback}-day low`,
    chance: chanceFrom(DONCHIAN_SHORT_CHANCE, distance),
    level: l,
    trigger: `A red daily close below ${usd(l)} (candle closes 05:30 IST)`,
  };
}

export const donchian20: Strategy = {
  ...breakout52w,
  id: "donchian-20",
  name: "20-day breakout",
  describe: (p: Params) =>
    `Long: the candle closes green above the highest high of the previous ${p.lookback} candles` +
    `${p.volMult > 0 ? `, on volume at least ${p.volMult}× average` : ""}. ${describeStop(p, "the candle low")}, target 1:${p.rr}. ` +
    `Short: a red close below the lowest low of the previous ${p.lookback} candles, SL above the candle high. ` +
    `With the Bitcoin trend filter, longs are taken only while BTC is above its SMA and shorts only while below.`,
  params: breakout52w.params.map((d) => (d.key in DEFAULTS ? { ...d, default: DEFAULTS[d.key], min: d.key === "lookback" ? 5 : d.min } : d)),
  watch,
};
