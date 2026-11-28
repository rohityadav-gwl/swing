import { describe, expect, it } from "vitest";
import { defaultsOf } from "@/engine/params";
import { atr } from "@/engine/indicators";
import { describeStop, LEGACY_STOP, longSignal, RISK_PARAMS, stopLevel } from "./helpers";
import { day } from "./test-fixtures";

const D = defaultsOf(RISK_PARAMS);

describe("shared stop rule", () => {
  it("default = 1 ATR below the low, 1:2 target", () => {
    expect(D).toEqual({ slAtrMult: 1, slBufferPct: 0, rr: 2 });
    expect(stopLevel(100, 4, D)).toBe(96);
  });
  it("legacy rule = 1% below the low", () => expect(stopLevel(100, 4, { ...D, ...LEGACY_STOP })).toBeCloseTo(99));
  it("ATR and % combine", () => expect(stopLevel(100, 4, { ...D, slBufferPct: 1 })).toBeCloseTo(95.04));
  it("no signal while ATR is warming up", () => expect(stopLevel(100, null, D)).toBeNull());
  it("longSignal uses the ATR of the signal bar", () => {
    const c = Array.from({ length: 20 }, (_, i) => ({ date: day(i), open: 100, high: 102, low: 98, close: 101, volume: 1 }));
    const a = atr(c, 14); // true range 4 every bar
    const s = longSignal(c, 19, 98, D, a)!;
    expect(s.stopLoss).toBeCloseTo(94);
    expect(s.target).toBeCloseTo(101 + 2 * 7);
  });
  it("describes the stop in words", () => {
    expect(describeStop(D, "the candle low")).toBe("SL 1 ATR below the candle low");
    expect(describeStop({ ...D, ...LEGACY_STOP }, "the candle low")).toBe("SL 1% below the candle low");
  });
});
