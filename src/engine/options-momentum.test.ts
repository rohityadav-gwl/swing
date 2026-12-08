import { describe, expect, it } from "vitest";
import { entryLevels, entryStep, exitFill, firstStop, optionCharges, paperPnl, pickExpiry, pickReference, pickReferenceAt, priceAt, replayEntry, stopFor } from "./options-momentum";

describe("pickReference", () => {
  it("picks the premium in ₹50–75 closest to ₹62.50", () => {
    const q = [{ strike: 26000, price: 80 }, { strike: 26050, price: 61.8 }, { strike: 26100, price: 64.5 }, { strike: 26150, price: 49 }];
    expect(pickReference(q)).toEqual({ strike: 26050, base: 61.8 });
  });
  it("no option in range: no trade on that side", () => expect(pickReference([{ strike: 1, price: 80 }, { strike: 2, price: 49.95 }])).toBeNull());
  it("ties go to the cheaper premium", () => expect(pickReference([{ strike: 1, price: 65 }, { strike: 2, price: 60 }])?.strike).toBe(2));
});

describe("entry levels and stop (the user's examples)", () => {
  it("base ₹60 → trigger ₹90, base ₹65 → ₹97.50", () => {
    expect(entryLevels(60)).toEqual({ trigger: 90, limit: 91.8 });
    expect(entryLevels(65).trigger).toBe(97.5);
  });
  it("stop is 50% of the actual fill, not of the trigger", () => {
    expect(stopFor(92)).toBe(46);
    expect(stopFor(99)).toBe(49.5);
  });
});

describe("entryStep", () => {
  const lv = entryLevels(60); // trigger 90, limit 91.8
  it("waits below the trigger", () => expect(entryStep(false, 89.95, lv)).toEqual({ triggered: false, fill: null }));
  it("fills at the price + 0.5% slippage once it reaches the trigger", () => expect(entryStep(false, 91, lv)).toEqual({ triggered: true, fill: 91.46 }));
  it("a jump past the limit triggers but waits for the price to come back", () => {
    const a = entryStep(false, 100, lv);
    expect(a).toEqual({ triggered: true, fill: null });
    expect(entryStep(a.triggered, 88, lv)).toEqual({ triggered: true, fill: 88.44 });
  });
});

describe("pickExpiry", () => {
  const exp = ["2026-12-08", "2026-12-15", "2026-12-22"];
  it("Monday entry uses Tuesday's expiry (still trades at 9:25 Tuesday)", () => expect(pickExpiry(exp, "2026-12-07")).toBe("2026-12-08"));
  it("entry on expiry day uses the next weekly", () => expect(pickExpiry(exp, "2026-12-08")).toBe("2026-12-15"));
  it("holiday-shifted expiry on Monday: entering that Monday uses the next weekly", () =>
    expect(pickExpiry(["2026-12-07", "2026-12-15"], "2026-12-07")).toBe("2026-12-15"));
});

describe("exit and P&L", () => {
  it("sells at market − 0.5%", () => expect(exitFill(120)).toBe(119.4));
  it("one lot bought ₹90.45, sold ₹119.40: +₹1,881.75 gross, minus about ₹61 charges", () =>
    expect(paperPnl(65, 90.45, 119.4)).toBeCloseTo(1881.75 - optionCharges(65, 90.45, 119.4), 6));
});

describe("optionCharges", () => {
  it("about ₹61 for one lot bought at ₹90 and sold at ₹120 (₹40 brokerage + GST is most of it)", () => {
    expect(optionCharges(65, 90, 120)).toBeCloseTo(60.83, 1);
  });
});

describe("NSE price history replay (late or missed checks)", () => {
  const ticks = [
    { time: "09:15:00", price: 70 }, { time: "09:19:50", price: 61 }, { time: "09:20:10", price: 64 },
    { time: "10:02:30", price: 90.5 }, { time: "10:02:40", price: 93 }, { time: "11:40:00", price: 45.5 }, { time: "12:00:00", price: 50 },
  ];
  const lv = entryLevels(61); // trigger 91.5, limit 93.35

  it("price at 9:20 is the last trade at or before 9:20:00", () => {
    expect(priceAt(ticks, "09:20:00")).toBe(61);
    expect(priceAt(ticks, "09:14:59")).toBeNull();
  });
  it("finds the trigger and fill between checks, with the exact time", () => {
    expect(lv).toEqual({ trigger: 91.5, limit: 93.35 });
    expect(replayEntry(ticks, lv, "09:20:00")).toEqual({ triggered: true, fill: 93.47, fillTime: "10:02:40", last: 93 });
  });
  it("no fill after the end of the day", () => expect(replayEntry(ticks, lv, "09:20:00", { until: "10:00:00" }).fill).toBeNull());
  it("stop loss: first trade at or below the stop after the buy", () => {
    expect(firstStop(ticks, 46.75, "10:02:40")).toEqual({ time: "11:40:00", price: 45.5 });
    expect(firstStop(ticks, 46.75, "10:02:40", "11:00:00")).toBeNull();
  });
  it("late pick uses the 9:20 prices, not the current ones", async () => {
    const now = [{ strike: 26000, price: 62 }, { strike: 26050, price: 40 }, { strike: 26100, price: 300 }];
    const at920: Record<number, number> = { 26000: 80, 26050: 63, 26100: 500 };
    expect(await pickReferenceAt(now, async (s) => at920[s] ?? null)).toEqual({ strike: 26050, base: 63 });
  });
});
