import { describe, expect, it } from "vitest";
import { concurrency } from "./concurrency";
import { summarize, type Trade } from "./execution";

const t = (symbol: string, entryDate: string, exitDate: string): Trade => ({
  symbol, entryDate, exitDate, entry: 100, stopLoss: 95, target: 110, qty: 1, exit: 100, reason: "target", bars: 1, pnl: 0, pnlPct: 0, r: 0,
});

describe("concurrency", () => {
  const trades = [
    t("A", "2024-01-01", "2024-01-10"),
    t("B", "2024-01-05", "2024-01-08"),
    t("C", "2024-01-07", "2024-01-20"),
    t("D", "2024-01-08", "2024-01-09"), // enters the day B exits → reuses B's slot
    t("E", "2024-12-30", "2025-01-05"), // carries into 2025
  ];
  const c = concurrency(trades);

  it("peak matches Summary.maxConcurrent and names the open trades", () => {
    expect(c.peak!.count).toBe(summarize(trades).maxConcurrent);
    expect(c.peak).toMatchObject({ count: 3, date: "2024-01-07" });
    expect(c.peak!.trades.map((x) => x.symbol)).toEqual(["A", "B", "C"]);
  });

  it("step series drops to zero when everything is closed", () => {
    expect(c.series.at(-1)).toEqual({ date: "2025-01-05", value: 0 });
    expect(c.series.find((p) => p.date === "2024-01-08")!.value).toBe(3); // B out, D in
  });

  it("max per year includes positions carried over 1 January", () => {
    expect(c.maxByYear.get("2024")).toBe(3);
    expect(c.maxByYear.get("2025")).toBe(1);
  });

  it("time-weighted average and p90 are sensible", () => {
    expect(c.avgOpen).toBeGreaterThan(0);
    expect(c.avgOpen).toBeLessThan(3);
    expect(c.p90).toBeLessThanOrEqual(3);
  });

  it("capital open uses entry × qty of the open trades", () => {
    // every trade is 1 share @ ₹100 → capital = 100 × open count
    expect(c.peakCapital).toEqual({ value: 300, date: "2024-01-07" });
    expect(c.capitalSeries.find((p) => p.date === "2024-01-08")!.value).toBe(300);
    expect(c.avgCapital).toBeCloseTo(c.avgOpen * 100);
    expect(c.p90Capital).toBe(c.p90 * 100);
  });

  it("empty", () => expect(concurrency([]).peak).toBeNull());
});
