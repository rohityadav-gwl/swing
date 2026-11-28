import { describe, expect, it } from "vitest";
import { deliveryCharges } from "./charges";

describe("deliveryCharges", () => {
  it("₹1L bought and sold flat ≈ ₹238 (STT ₹200 + stamp ₹15 + DP ₹15.34 + exchange/SEBI/GST)", () => {
    const c = deliveryCharges(1000, 100, 100);
    expect(c.stt).toBeCloseTo(200);
    expect(c.stamp).toBeCloseTo(15);
    expect(c.total).toBeGreaterThan(235);
    expect(c.total).toBeLessThan(240);
  });
  it("small positions pay a higher % because DP is a fixed fee", () => {
    expect(deliveryCharges(200, 100, 100).pctOfPosition).toBeGreaterThan(deliveryCharges(2000, 100, 100).pctOfPosition);
  });
});
