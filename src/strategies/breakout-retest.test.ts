import { describe, expect, it } from "vitest";
import { defaultsOf } from "@/engine/params";
import type { Candle } from "@/engine/types";
import { breakoutRetest } from "./breakout-retest";
import { LEGACY_STOP } from "./helpers";
import { day } from "./test-fixtures";

const P = { ...defaultsOf(breakoutRetest.params), ...LEGACY_STOP };
const base = (n: number): Candle[] => Array.from({ length: n }, (_, i) => ({ date: day(i), open: 100, high: 101, low: 99, close: 100.5, volume: 1 }));

describe("breakout-retest", () => {
  it("breakout above resistance, pullback to it, green close above → long", () => {
    const c = base(40);
    c[30] = { date: day(30), open: 101, high: 104, low: 100.8, close: 103.5, volume: 1 }; // breaks the 101 high
    c[31] = { date: day(31), open: 103.5, high: 104, low: 102, close: 102.5, volume: 1 };
    c[32] = { date: day(32), open: 101.2, high: 102.6, low: 100.9, close: 102.2, volume: 1 }; // retest of 101, green close above
    const sigs = breakoutRetest.evaluate(c, P).signals.filter(Boolean);
    expect(sigs).toHaveLength(1);
    expect(sigs[0]).toMatchObject({ index: 32, entry: 102.2 });
    expect(sigs[0]!.side).toBeUndefined();
  });
  it("no signal without a prior breakout", () => {
    expect(breakoutRetest.evaluate(base(40), P).signals.filter(Boolean)).toHaveLength(0);
  });
  it("close back below the level is a failed retest", () => {
    const c = base(40);
    c[30] = { date: day(30), open: 101, high: 104, low: 100.8, close: 103.5, volume: 1 };
    c[32] = { date: day(32), open: 101.2, high: 101.5, low: 99.5, close: 100.6, volume: 1 }; // closes below 101
    expect(breakoutRetest.evaluate(c, P).signals.filter(Boolean)).toHaveLength(0);
  });
});
