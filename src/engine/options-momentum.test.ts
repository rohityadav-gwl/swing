import { describe, expect, it } from "vitest";
import { entryLevels, entryStep, exitFill, optionCharges, paperPnl, pickExpiry, pickReference, stopFor } from "./options-momentum";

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
