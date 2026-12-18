import { describe, expect, it } from "vitest";
import { atmStrike, buyFill, entryStrike, OI_TRAP_RULES, pickStrike, currentSlot, exitReason, inWindow, isSignal, prunableDays, SLOTS, sellFill, trapBase, trapPnl } from "./oi-trap";

const chain = [
  { strike: 980, ceOi: 100, peOi: 900 },
  { strike: 1000, ceOi: 1200, peOi: 700 },
  { strike: 1020, ceOi: 800, peOi: 100 },
];

describe("OI trap rules", () => {
  it("checks every 15-minute candle close from 9:30 to 15:30, within 10 minutes", () => {
    expect(SLOTS[0]).toBe("09:30");
    expect(SLOTS.at(-1)).toBe("15:30");
    expect(SLOTS).toHaveLength(25);
    expect(currentSlot(9 * 60 + 29)).toBeNull();
    expect(currentSlot(9 * 60 + 30)).toBe("09:30");
    expect(currentSlot(9 * 60 + 40)).toBe("09:30");
    expect(currentSlot(9 * 60 + 41)).toBeNull(); // too late for 9:30, too early for 9:45
    expect(currentSlot(15 * 60 + 33)).toBe("15:30");
  });

  it("looks for signals from the 15th until the day before this month's expiry", () => {
    expect(inWindow("2026-12-14", "2026-12-29")).toBe(false);
    expect(inWindow("2026-12-15", "2026-12-29")).toBe(true);
    expect(inWindow("2026-12-28", "2026-12-29")).toBe(true);
    expect(inWindow("2026-12-29", "2026-12-29")).toBe(false); // expiry day: no new entry
    expect(inWindow("2026-12-30", "2027-01-25")).toBe(false); // next series, next month
    expect(inWindow("2026-12-20", null)).toBe(false);
  });

  it("fixes the levels from yesterday's OI and close; watches within ±2%", () => {
    const b = trapBase(chain, 995);
    expect(b.call).toEqual({ strike: 1000, oi: 1200 });
    expect(b.put).toEqual({ strike: 980, oi: 900 });
    expect(b.watchCall).toBe(true); // 995 is 0.5% below 1000
    expect(b.watchPut).toBe(true); // 1.5% above 980
    expect(trapBase(chain, 975).watchCall).toBe(false); // 2.5% below 1000
  });

  it("bull signal: price closes above the Call level and its OI fell 20%+", () => {
    const b = trapBase(chain, 995);
    expect(isSignal("bull", b, 1001, 960)).toBe(true); // exactly 80%
    expect(isSignal("bull", b, 1001, 961)).toBe(false); // OI fell less than 20%
    expect(isSignal("bull", b, 1000, 500)).toBe(false); // at the level, not above
    expect(isSignal("bull", b, 1001, null)).toBe(false);
    expect(isSignal("bull", trapBase(chain, 1001), 1010, 500)).toBe(false); // was already above yesterday: no cross
  });

  it("bear signal: price closes below the Put level and its OI fell 20%+", () => {
    const b = trapBase(chain, 990);
    expect(isSignal("bear", b, 979.5, 700)).toBe(true);
    expect(isSignal("bear", b, 979.5, 800)).toBe(false);
    expect(isSignal("bear", b, 980, 100)).toBe(false);
  });

  it("takes the strike nearest the price", () => {
    expect(atmStrike([980, 1000, 1020], 1009.9)).toBe(1000);
    expect(atmStrike([980, 1000, 1020], 1010)).toBe(1000); // tie: lower
    expect(atmStrike([], 1000)).toBeNull();
  });

  it("buys 1 strike out of the money: above ATM for a CE, below for a PE", () => {
    expect(entryStrike([1020, 980, 1000], 1004, "CE")).toBe(1020);
    expect(entryStrike([980, 1000, 1020], 1004, "PE")).toBe(980);
    expect(entryStrike([980, 1000, 1020], 1004, "CE", 0)).toBe(1000);
    expect(entryStrike([980, 1000, 1020], 1018, "CE")).toBeNull(); // no strike above the ATM one
  });

  it("buys at least 1 strike OTM, further out until 1 lot costs at most ₹11,000, at most 3 OTM", () => {
    const fills = new Map<number, number | null>([[960, 30], [980, 20], [1000, 14], [1020, 9], [1040, 6], [1060, null], [1080, 2]]);
    expect(pickStrike(fills, 1004, "CE", 500)).toEqual({ strike: 1020, fill: 9, steps: 1 }); // ₹4,500, still not ATM
    expect(pickStrike(fills, 1004, "CE", 1500)).toEqual({ strike: 1040, fill: 6, steps: 2 }); // 1020 = ₹13,500
    expect(pickStrike(fills, 1004, "CE", 5000)).toBeNull(); // only 1080 (4 OTM) is cheap enough: beyond 3 OTM, no trade
    expect(pickStrike(fills, 1004, "CE", 5000, { ...OI_TRAP_RULES, maxOtmSteps: 4 })).toEqual({ strike: 1080, fill: 2, steps: 4 }); // skips 1060 (no price)
    expect(pickStrike(fills, 1004, "PE", 500)).toEqual({ strike: 980, fill: 20, steps: 1 }); // exactly ₹10,000
    expect(pickStrike(fills, 1004, "PE", 600)).toBeNull(); // 980 = ₹12,000, 960 = ₹18,000, nothing below
    expect(pickStrike(fills, 1004, "CE", 6000)).toBeNull(); // 1080 = ₹12,000
    expect(pickStrike(new Map([[1000, 5], [1020, 5.5]]), 1004, "CE", 2000)).toEqual({ strike: 1020, fill: 5.5, steps: 1 }); // ₹11,000 is allowed
    expect(pickStrike(fills, 1004, "CE", 0)).toBeNull();
  });

  it("buys at the ask and sells at the bid", () => {
    expect(buyFill({ ltp: 10, bid: 9.8, ask: 10.2 })).toBe(10.2);
    expect(buyFill({ ltp: 10, bid: 0, ask: 0 })).toBe(10.05);
    expect(buyFill({ ltp: 0, bid: 0, ask: 0 })).toBeNull();
    expect(sellFill({ ltp: 10, bid: 9.8, ask: 10.2 })).toBe(9.8);
    expect(sellFill({ ltp: 10, bid: 0, ask: 0 })).toBe(9.95);
  });

  it("exits: 50% stop, 35% off the high after +50%, day 3 at 3:25 PM, expiry day 3:15 PM; no target", () => {
    const at = (date: string, time: string, price: number, daysHeld: number, peak = 20) =>
      exitReason({ entry: 20, expiry: "2026-12-29", peak: Math.max(peak, price) }, { date, time, price, daysHeld });
    expect(at("2026-12-21", "10:00", 10, 0)).toBe("stop");
    expect(at("2026-12-21", "10:00", 10.05, 0)).toBeNull();
    expect(at("2026-12-21", "10:00", 19.4, 0, 29.9)).toBeNull(); // peak below +50%: no trailing yet
    expect(at("2026-12-21", "10:00", 19.5, 0, 30)).toBe("trail"); // +50% reached, 35% off 30
    expect(at("2026-12-21", "10:00", 19.55, 0, 30)).toBeNull();
    expect(at("2026-12-21", "10:00", 75, 0, 100)).toBeNull(); // 25% off the high: holds now
    expect(at("2026-12-21", "10:00", 65, 0, 100)).toBe("trail"); // still +225%, but 35% off the high
    expect(at("2026-12-21", "10:00", 500, 0)).toBeNull(); // no target
    expect(at("2026-12-23", "15:25", 19, 2)).toBeNull(); // the old day-2 check is gone
    expect(at("2026-12-24", "15:24", 19, 3)).toBeNull();
    expect(at("2026-12-24", "15:25", 19, 3)).toBe("time"); // day 3: out, loss…
    expect(at("2026-12-24", "15:25", 26, 3)).toBe("time"); // …or profit
    expect(at("2026-12-28", "09:20", 26, 4)).toBe("time"); // missed day 3's check: out at once
    expect(at("2026-12-29", "15:14", 25, 2)).toBeNull();
    expect(at("2026-12-29", "15:15", 25, 2)).toBe("expiry");
  });

  it("P&L after charges", () => {
    expect(trapPnl(500, 20, 30)).toBeLessThan(5000);
    expect(trapPnl(500, 20, 30)).toBeGreaterThan(4900);
  });

  it("keeps the last days and open trades' days in the database; only archived days leave", () => {
    const days = ["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05"];
    const all = () => true;
    expect(prunableDays(days, all, 2, null)).toEqual(["2026-12-01", "2026-12-02", "2026-12-03"]);
    expect(prunableDays(days, all, 10, null)).toEqual([]);
    expect(prunableDays(days, all, 2, "2026-12-02")).toEqual(["2026-12-01"]);
    expect(prunableDays(days, (d) => d !== "2026-12-02", 2, null)).toEqual(["2026-12-01", "2026-12-03"]);
  });
});
