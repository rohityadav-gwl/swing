import { describe, expect, it } from "vitest";
import { fitSignals, strategyCapital } from "./strategy-capital";

describe("strategyCapital", () => {
  const open = [
    { strategy: "sma-bounce", entryPrice: 1000, qty: 100 },
    { strategy: "sma-bounce", entryPrice: 500, qty: 120 },
    { strategy: "breakout-52w", entryPrice: 2000, qty: 40 },
    { strategy: "manual", entryPrice: 100, qty: 1000 },
  ];
  it("counts only that strategy's open trades", () =>
    expect(strategyCapital(open, "sma-bounce", 500000, 100000)).toEqual({ total: 500000, used: 160000, free: 340000, open: 2, room: 3 }));
  it("each strategy has its own account", () => expect(strategyCapital(open, "breakout-52w", 500000, 100000).free).toBe(420000));
  it("never goes below zero", () =>
    expect(strategyCapital([{ strategy: "x", entryPrice: 600000, qty: 1 }], "x", 500000, 100000)).toMatchObject({ free: 0, room: 0 }));
});

describe("fitSignals", () => {
  it("takes signals in order until the money runs out, then smaller ones that still fit", () =>
    expect(fitSignals([100000, 90000, 60000, 10000], 200000)).toEqual([true, true, false, true]));
  it("nothing fits with no free money", () => expect(fitSignals([50000], 0)).toEqual([false]));
});
