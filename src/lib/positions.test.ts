import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("@/db", () => ({ db: null }));
const { findAlert } = await import("./positions");

const bar = (date: string, low: number, high: number) => ({ date, open: (low + high) / 2, high, low, close: (low + high) / 2, volume: 1 });
const quote = (price: number, dayLow: number, dayHigh: number) => ({ symbol: "X", price, prevClose: price, change: 0, changePct: 0, dayHigh, dayLow, time: 0 });

// Entry 100 on 01-02, a dip to 97 on 01-05, then a rally to 108.
const candles = [bar("2026-01-02", 99, 101), bar("2026-01-05", 97, 100), bar("2026-01-06", 100, 108)];
const base = { entryDate: "2026-01-02", stopLoss: 95, target: 110, levelsChangedOn: null };

describe("findAlert", () => {
  it("no alert while price stays between stop and target", () => expect(findAlert(base, candles, null, "2026-01-07")).toBeNull());

  it("stop hit on a daily candle after entry", () =>
    expect(findAlert({ ...base, stopLoss: 98 }, candles, null, "2026-01-07")).toMatchObject({ type: "stop", date: "2026-01-05" }));

  it("a stop trailed to breakeven ignores dips from before it was moved", () =>
    expect(findAlert({ ...base, stopLoss: 100, levelsChangedOn: "2026-01-06" }, candles, null, "2026-01-07")).toBeNull());

  it("a trailed stop still fires on later candles", () =>
    expect(findAlert({ ...base, stopLoss: 100, levelsChangedOn: "2026-01-06" }, [...candles, bar("2026-01-07", 99, 104)], null, "2026-01-08")).toMatchObject({ type: "stop", date: "2026-01-07" }));

  it("on the day of the edit, only the current price counts (the day's low may predate it)", () => {
    const p = { ...base, stopLoss: 100, levelsChangedOn: "2026-01-07" };
    expect(findAlert(p, candles, quote(104, 99, 105), "2026-01-07")).toBeNull();
    expect(findAlert(p, candles, quote(99.5, 99, 105), "2026-01-07")).toMatchObject({ type: "stop", date: "2026-01-07" });
  });

  it("a gap below the stop exits no better than the day's high", () =>
    expect(findAlert(base, candles, quote(90, 88, 92), "2026-01-07")).toMatchObject({ type: "stop", price: 92 }));

  it("a gap above the target exits at no less than the day's low", () =>
    expect(findAlert(base, candles, quote(114, 112, 115), "2026-01-07")).toMatchObject({ type: "target", price: 112 }));

  it("live quote range is used on later days", () =>
    expect(findAlert(base, candles, quote(105, 104, 111), "2026-01-07")).toMatchObject({ type: "target", date: "2026-01-07" }));
});
