import { describe, expect, it } from "vitest";
import { defaultsOf } from "@/engine/params";
import type { Candle } from "@/engine/types";
import { LEGACY_STOP } from "./helpers";
import { breakout52w } from "./breakout-52w";
import { day } from "./test-fixtures";

const P = { ...defaultsOf(breakout52w.params), ...LEGACY_STOP, lookback: 20, volPeriod: 10 };
const base = (n: number): Candle[] => Array.from({ length: n }, (_, i) => ({ date: day(i), open: 100, high: 101, low: 99, close: 100.5, volume: 1000 }));

describe("breakout-52w", () => {
  it("fires on a green close above the prior high with volume", () => {
    const c = base(30);
    c[29] = { date: day(29), open: 100.5, high: 104, low: 100, close: 103, volume: 2000 };
    const sigs = breakout52w.evaluate(c, P).signals.filter(Boolean);
    expect(sigs).toHaveLength(1);
    expect(sigs[0]!.stopLoss).toBeCloseTo(100 * 0.99);
    expect(sigs[0]!.target).toBeCloseTo(103 + 2 * (103 - 99));
  });
  it("fresh-breakout rule blocks a re-breakout shortly after the previous high", () => {
    const c = base(40);
    c[12] = { ...c[12], high: 102 }; // earlier peak inside the 20-day lookback; days 13-28 base below it
    c[29] = { date: day(29), open: 100.5, high: 104, low: 100, close: 103, volume: 2000 }; // first breakout
    c[33] = { date: day(33), open: 103, high: 107, low: 102.5, close: 106, volume: 2000 }; // breaks again 4 days later
    expect(breakout52w.evaluate(c, P).signals.filter(Boolean)).toHaveLength(2);
    const ev = breakout52w.evaluate(c, { ...P, minBaseDays: 10 });
    expect(ev.signals.filter(Boolean).map((s) => s!.index)).toEqual([29]);
    expect(ev.blocked).toEqual([expect.objectContaining({ index: 33, reason: "no-base" })]);
  });

  it("needs volume", () => {
    const c = base(30);
    c[29] = { date: day(29), open: 100.5, high: 104, low: 100, close: 103, volume: 1200 };
    expect(breakout52w.evaluate(c, P).signals.filter(Boolean)).toHaveLength(0);
  });
});

describe("breakout-52w watchlist", () => {
  it("lists a stock just below its prior high with the volume needed", () => {
    const c = base(40);
    c[39] = { ...c[39], close: 100.9, high: 100.95 };
    const w = breakout52w.watch!(c, P)!;
    expect(w.level).toBe(101);
    expect(w.chance).toBeGreaterThan(0);
    expect(w.trigger).toMatch(/green close above ₹101\.00 on volume/);
  });
  it("skips stocks already above the high", () => {
    const c = base(40);
    c[39] = { ...c[39], close: 103, high: 104, volume: 5000, open: 100.5 };
    expect(breakout52w.watch!(c, P)).toBeNull();
  });
});

describe("breakout-52w breakdown short", () => {
  it("red close below the prior low on volume → short with SL above the high", () => {
    const c = base(30);
    c[29] = { date: day(29), open: 99, high: 99.5, low: 96, close: 97, volume: 2000 };
    const [s] = breakout52w.evaluate(c, P).signals.filter(Boolean);
    expect(s).toMatchObject({ side: "short", entry: 97 });
    expect(s!.stopLoss).toBeCloseTo(99.5 * 1.01);
    expect(s!.target).toBeCloseTo(97 - 2 * (99.5 * 1.01 - 97));
  });
});
