import { atr, sma, toPoints } from "@/engine/indicators";
import type { Blocked, Candle, Evaluation, Params, Signal } from "@/engine/types";
import { ATR_PERIOD, chanceFrom, describeStop, longSignal, RISK_PARAMS, shortSignal } from "./helpers";
import type { Strategy, WatchItem } from "./types";

/**
 * Rising-SMA support bounce:
 *  SMA rising, candle low touches the SMA, candle closes green above it.
 *  Entry = close, SL = low − ATR buffer (shared stop rule, see helpers.ts), target = entry + rr × risk.
 * Optional sideways filters (all off by default — see scripts/research-*.ts for why).
 */
export const smaBounce: Strategy = {
  id: "sma-bounce",
  name: "Rising SMA support bounce",
  describe: (p) =>
    `SMA${p.smaPeriod} is rising (above yesterday's and above its value ${p.risingLookback} bars ago). ` +
    `The candle's low touches the SMA (from ${p.nearPct}% above to ${p.piercePct}% below it), and the candle closes green above the SMA. ` +
    `Entry at the close. ${describeStop(p, "the candle low")}. Target 1:${p.rr}. ` +
    `Short (when shorts are enabled): the mirror image. A falling SMA, the high rallies up to it, a red close below it, SL above the candle high.`,
  params: [
    { key: "smaPeriod", label: "SMA period", default: 50, min: 5, max: 400, int: true, group: "Setup" },
    { key: "risingLookback", label: "Rising vs N bars ago", default: 5, min: 1, max: 100, int: true, group: "Setup", hint: "SMA today > yesterday and > N bars ago" },
    { key: "nearPct", label: "Touch: low ≤ SMA +%", default: 1, min: 0, max: 20, step: 0.1, group: "Setup", hint: "How close above the SMA the low must come" },
    { key: "piercePct", label: "Max dip below SMA %", default: 2, min: 0, max: 20, step: 0.1, group: "Setup", hint: "The low may wick this far under the SMA; the candle must still close above it" },
    ...RISK_PARAMS,
    { key: "minSlopePct", label: "Min SMA slope % (0 = off)", default: 0, min: 0, max: 50, step: 0.5, group: "Sideways filters", hint: "The SMA must have risen at least this % over the slope window" },
    { key: "slopeBars", label: "Slope window (bars)", default: 20, min: 1, max: 200, int: true, group: "Sideways filters", showIf: { key: "minSlopePct", op: ">", value: 0 } },
    { key: "resetPct", label: "Fresh pullback reset % (0 = off)", default: 0, min: 0, max: 50, step: 0.5, group: "Sideways filters", hint: "After a signal, or a close below the SMA, price must close this % above the SMA before the next signal counts" },
    { key: "chopLookback", label: "Chop window (bars, 0 = off)", default: 0, min: 0, max: 200, int: true, group: "Sideways filters" },
    { key: "maxCrosses", label: "Max SMA crosses in window", default: 4, min: 0, max: 100, int: true, group: "Sideways filters", showIf: { key: "chopLookback", op: ">", value: 0 } },
  ],
  warmupBars: (p) => p.smaPeriod + Math.max(p.risingLookback, p.slopeBars, p.chopLookback, ATR_PERIOD) + 5,
  evaluate,
  watch,
};

/**
 * Chance of a signal within 7 trading days by % distance of the close above the SMA (upper bound, chance %).
 * Fitted on NIFTY 200 2017–22; confirmed on 2023–26 and Smallcap 250 (docs/research-watchlist.md).
 */
const BOUNCE_CHANCE = [[0.005, 65], [0.01, 68], [0.015, 65], [0.02, 57], [0.03, 45], [0.04, 33], [0.06, 22], [0.1, 11], [Infinity, 3]] as const;

/** Watchlist: SMA rising, price above it, no signal today. Ranked by % distance (research winner). */
function watch(candles: Candle[], p: Params): WatchItem | null {
  const i = candles.length - 1;
  if (i < 1) return null;
  const s = sma(candles.map((c) => c.close), p.smaPeriod);
  const v = s[i], prev = s[i - 1], back = s[i - p.risingLookback];
  const c = candles[i];
  if (v == null || prev == null || back == null) return null;
  if (!(v > prev && v > back && c.close > v)) return null;
  if (setupAt(candles, s, i, p, atr(candles, ATR_PERIOD))) return null; // already a signal today
  const distance = (c.close - v) / c.close;
  const zoneTop = v * (1 + p.nearPct / 100);
  return {
    distance,
    distanceLabel: `${(distance * 100).toFixed(1)}% above SMA${p.smaPeriod}`,
    chance: chanceFrom(BOUNCE_CHANCE, distance),
    level: v,
    trigger: `Low dips to ₹${zoneTop.toFixed(2)} or below (SMA${p.smaPeriod} ≈ ₹${v.toFixed(2)}, rising), then a green close above the SMA`,
  };
}

function evaluate(candles: Candle[], p: Params): Evaluation {
  const closes = candles.map((c) => c.close);
  const s = sma(closes, p.smaPeriod);
  const atrs = atr(candles, ATR_PERIOD);
  const signals: (Signal | null)[] = new Array(candles.length).fill(null);
  const blocked: Blocked[] = [];
  let armed = true; // fresh-pullback state

  for (let i = 1; i < candles.length; i++) {
    const v = s[i];
    if (v == null) continue;
    const c = candles[i];
    const setup = setupAt(candles, s, i, p, atrs);
    if (!setup) {
      // Short mirror (no sideways filters; the engine's direction setting decides whether shorts are traded).
      const sh = shortSetupAt(candles, s, i, p, atrs);
      if (sh) {
        signals[i] = sh;
        armed = false; // a short setup closes below the SMA: same effect on the long "fresh pullback" state
        continue;
      }
    }

    if (setup) {
      const reason = filterReason(closes, s, i, p, armed);
      if (reason) blocked.push({ index: i, date: c.date, ...reason });
      else signals[i] = setup;
      armed = false; // a setup uses up the pullback, whether taken or not
    } else if (c.close < v) {
      armed = false; // support broke
    } else if (c.close >= v * (1 + p.resetPct / 100)) {
      armed = true;
    }
  }

  return {
    signals,
    blocked,
    overlays: [{ id: "sma", label: `SMA ${p.smaPeriod}`, color: "#f59e0b", points: toPoints(candles.map((c) => c.date), s) }],
  };
}

/** Mirror of setupAt: SMA falling, the high rallies to the SMA, red close below it. */
function shortSetupAt(candles: Candle[], s: (number | null)[], i: number, p: Params, atrs: (number | null)[]): Signal | null {
  const c = candles[i];
  const v = s[i], prev = s[i - 1], back = s[i - p.risingLookback];
  if (v == null || prev == null || back == null) return null;
  const falling = v < prev && v < back;
  const red = c.close < c.open;
  const touched = c.high >= v * (1 - p.nearPct / 100) && c.high <= v * (1 + p.piercePct / 100);
  if (!(falling && red && c.close < v && touched)) return null;
  return shortSignal(candles, i, c.high, p, atrs);
}

function setupAt(candles: Candle[], s: (number | null)[], i: number, p: Params, atrs: (number | null)[]): Signal | null {
  const c = candles[i];
  const v = s[i], prev = s[i - 1], back = s[i - p.risingLookback];
  if (v == null || prev == null || back == null) return null;
  const rising = v > prev && v > back;
  const green = c.close > c.open;
  const touched = c.low <= v * (1 + p.nearPct / 100) && c.low >= v * (1 - p.piercePct / 100);
  if (!(rising && green && c.close > v && touched)) return null;

  return longSignal(candles, i, c.low, p, atrs);
}

function filterReason(closes: number[], s: (number | null)[], i: number, p: Params, armed: boolean) {
  const v = s[i]!;
  const back = s[i - p.slopeBars];
  if (p.minSlopePct > 0 && back != null) {
    const slope = ((v - back) / back) * 100;
    if (slope < p.minSlopePct) return { reason: "flat-sma", detail: `SMA +${slope.toFixed(2)}% in ${p.slopeBars} bars (< ${p.minSlopePct}%)` };
  }
  if (p.resetPct > 0 && !armed) return { reason: "not-fresh", detail: `no close ${p.resetPct}% above the SMA since the last touch` };
  if (p.chopLookback > 0) {
    let crosses = 0;
    for (let k = Math.max(1, i - p.chopLookback + 1); k <= i; k++) {
      const a = s[k - 1], b = s[k];
      if (a != null && b != null && closes[k - 1] > a !== closes[k] > b) crosses++;
    }
    if (crosses > p.maxCrosses) return { reason: "choppy", detail: `${crosses} SMA crosses in ${p.chopLookback} bars (> ${p.maxCrosses})` };
  }
  return null;
}
