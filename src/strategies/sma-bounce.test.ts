import { describe, expect, it } from "vitest";
import { defaultsOf } from "@/engine/params";
import type { Candle } from "@/engine/types";
import { LEGACY_STOP } from "./helpers";
import { smaBounce } from "./sma-bounce";
import { bounceAt, day, uptrend } from "./test-fixtures";

const P = { ...defaultsOf(smaBounce.params), ...LEGACY_STOP };
const signals = (c: Candle[], p = P) => smaBounce.evaluate(c, p).signals.filter(Boolean);

describe("sma-bounce", () => {
  it("no signal while price is far above the SMA", () => {
    expect(signals(uptrend(80))).toHaveLength(0);
  });

  it("fires on a green candle that dips to a rising SMA; SL 1% under low, target 1:2", () => {
    const c = uptrend(80);
    const s = bounceAt(c, 79);
    const [sig] = signals(c);
    expect(sig!.stopLoss).toBeCloseTo((s - 0.2) * 0.99);
    expect(sig!.target).toBeCloseTo(sig!.entry + 2 * (sig!.entry - sig!.stopLoss));
  });

  it("ignores red candles at the SMA", () => {
    const c = uptrend(80);
    bounceAt(c, 79, false);
    expect(signals(c)).toHaveLength(0);
  });

  it("fresh-pullback reset blocks a second touch until price moves away", () => {
    const c = uptrend(90);
    const s = bounceAt(c, 79);
    // bar 80 stays near the SMA (red, no setup), bar 81 bounces again: not a fresh pullback
    c[80] = { date: day(80), open: s + 0.9, low: s + 0.3, high: s + 1, close: s + 0.6, volume: 1 };
    bounceAt(c, 81);
    expect(signals(c)).toHaveLength(2);
    const ev = smaBounce.evaluate(c, { ...P, resetPct: 3 });
    expect(ev.signals.filter(Boolean)).toHaveLength(1);
    expect(ev.blocked[0].reason).toBe("not-fresh");
  });

  it("returns an SMA overlay", () => {
    const ev = smaBounce.evaluate(uptrend(80), P);
    expect(ev.overlays[0].points).toHaveLength(31);
  });
});

describe("sma-bounce watchlist", () => {
  it("lists a stock above its rising SMA with a chance and trigger level", () => {
    const c = uptrend(80); // close sits ~12 bars of 0.5 above SMA → far
    const w = smaBounce.watch!(c, P)!;
    expect(w.distance).toBeGreaterThan(0);
    expect(w.level).toBeLessThan(c.at(-1)!.close);
    expect(w.chance).toBeGreaterThanOrEqual(0);
    expect(w.trigger).toMatch(/green close above the SMA/);
  });
  it("skips stocks that already signalled today", () => {
    const c = uptrend(80);
    bounceAt(c, 79);
    expect(smaBounce.watch!(c, P)).toBeNull();
  });
  it("closer stocks get a higher chance", () => {
    const near = uptrend(80);
    const far = uptrend(80).map((x, i) => (i === 79 ? { ...x, close: x.close * 1.1, high: x.high * 1.1 } : x));
    expect(smaBounce.watch!(near, P)!.chance).toBeGreaterThanOrEqual(smaBounce.watch!(far, P)!.chance);
  });
});

describe("sma-bounce short mirror", () => {
  it("falling SMA, rally to it, red close below → short", () => {
    const c = uptrend(80).map((x) => ({ ...x, open: 300 - x.open, high: 300 - x.low, low: 300 - x.high, close: 300 - x.close })); // downtrend
    const s = 300 - (uptrend(80).slice(30, 80).reduce((a, x) => a + x.close, 0) / 50);
    c[79] = { date: day(79), open: s - 0.3, high: s + 0.2, low: s - 2, close: s - 1.5, volume: 1 };
    const sig = smaBounce.evaluate(c, P).signals.filter(Boolean);
    expect(sig).toHaveLength(1);
    expect(sig[0]).toMatchObject({ side: "short" });
    expect(sig[0]!.stopLoss).toBeGreaterThan(sig[0]!.entry);
  });
});
