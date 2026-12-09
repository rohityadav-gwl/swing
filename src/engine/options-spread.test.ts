import { describe, expect, it } from "vitest";
import { optionCharges, pickExpiry } from "./options-momentum";
import { closeFills, credit, direction, maxLoss, openFills, spreadLegs, spreadPnl } from "./options-spread";

describe("overnight spread rules", () => {
  it("takes the direction from NIFTY at 3:25 vs the previous close", () => {
    expect(direction(26010, 25935.35)).toBe("up");
    expect(direction(25900, 25935.35)).toBe("down");
    expect(direction(25935.35, 25935.35)).toBeNull();
  });

  it("up day sells the ATM PE and buys the PE 200 lower; down day the CE side", () => {
    expect(spreadLegs(26024.9, "up")).toEqual({ side: "PE", sellStrike: 26000, buyStrike: 25800 });
    expect(spreadLegs(26025, "up")).toEqual({ side: "PE", sellStrike: 26050, buyStrike: 25850 });
    expect(spreadLegs(25912, "down")).toEqual({ side: "CE", sellStrike: 25900, buyStrike: 26100 });
  });

  it("uses the nearest weekly expiry, and next week's on an expiry day", () => {
    const weekly = ["2026-12-29", "2026-12-15", "2026-12-22"];
    expect(pickExpiry(weekly, "2026-12-14")).toBe("2026-12-15"); // Monday: tomorrow's expiry
    expect(pickExpiry(weekly, "2026-12-15")).toBe("2026-12-22"); // Tuesday expiry day: next week
    expect(pickExpiry(weekly, "2026-12-16")).toBe("2026-12-22");
    expect(pickExpiry(["2026-12-21", "2026-12-29"], "2026-12-21")).toBe("2026-12-29"); // expiry moved to Monday by a holiday
  });

  it("applies 0.5 point slippage against each order", () => {
    expect(openFills(120, 45)).toEqual({ sell: 119.5, buy: 45.5 });
    expect(closeFills(100, 30)).toEqual({ sellLeg: 100.5, buyLeg: 29.5 });
    expect(closeFills(0.2, 0.3)).toEqual({ sellLeg: 0.7, buyLeg: 0 });
  });

  it("caps the loss at (width − credit) × lot", () => {
    expect(credit(119.5, 45.5)).toBe(74);
    expect(maxLoss(119.5, 45.5)).toBe((200 - 74) * 65);
  });

  it("nets four orders of charges from the P&L", () => {
    const p = spreadPnl(65, 119.5, 100.5, 45.5, 29.5);
    expect(p.gross).toBeCloseTo(((119.5 - 100.5) + (29.5 - 45.5)) * 65, 6);
    expect(p.charges).toBeCloseTo(optionCharges(65, 100.5, 119.5) + optionCharges(65, 45.5, 29.5), 6);
    expect(p.detail.brokerage).toBe(80);
    expect(p.net).toBeCloseTo(p.gross - p.charges, 6);
  });
});
