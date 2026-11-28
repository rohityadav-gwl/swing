import { describe, expect, it } from "vitest";
import { compareWithIndex } from "./benchmark";
import type { Trade } from "./execution";
import type { Candle } from "./types";

const bar = (date: string, close: number): Candle => ({ date, open: close, high: close, low: close, close, volume: 0 });
const trade = (exitDate: string, pnl: number): Trade => ({
  symbol: "X", entryDate: "2024-01-02", entry: 100, stopLoss: 95, target: 110, qty: 1000, exitDate, exit: 0,
  reason: "target", bars: 1, pnl, pnlPct: 0, r: 0,
});

describe("compareWithIndex", () => {
  const idx = [bar("2024-01-01", 100), bar("2024-06-01", 80), bar("2024-12-31", 110), bar("2025-12-31", 121)];

  it("same capital, total return, alpha, peak-relative drawdown, yearly table", () => {
    const b = compareWithIndex("N", idx, [trade("2024-06-01", -10000), trade("2025-06-01", 40000)], 100000, "2024-01-01", "2025-12-31")!;
    expect(b.index.returnPct).toBeCloseTo(21);
    expect(b.strategy.returnPct).toBeCloseTo(30);
    expect(b.alphaPct).toBeCloseTo(9);
    expect(b.index.maxDrawdownPct).toBeCloseTo(20); // 100 → 80
    expect(b.strategy.maxDrawdownPct).toBeCloseTo(10); // 100k → 90k
    expect(b.yearly).toEqual([
      { year: 2024, strategyPct: -10, indexPct: expect.closeTo(10), trades: 1 },
      { year: 2025, strategyPct: 40, indexPct: expect.closeTo(10), trades: 1 },
    ]);
    expect(b.curve.at(-1)!.strategy).toBeCloseTo(30);
  });

  it("returns null without enough index data", () => {
    expect(compareWithIndex("N", idx.slice(0, 1), [], 100000, "2024-01-01", "2025-12-31")).toBeNull();
  });
});
