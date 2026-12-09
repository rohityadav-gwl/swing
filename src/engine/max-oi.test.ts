import { describe, expect, it } from "vitest";
import { distancePct, maxOi, nearestExpiry, nearness } from "./max-oi";

describe("max OI scanner", () => {
  const chain = [
    { strike: 1200, ceOi: 100, peOi: 900 },
    { strike: 1300, ceOi: 500, peOi: 700 },
    { strike: 1350, ceOi: 800, peOi: 1000 },
    { strike: 1400, ceOi: 3000, peOi: 50 },
    { strike: 2000, ceOi: 9000, peOi: 0 }, // more than 20% away: ignored
  ];

  it("finds the max Call and Put OI strikes near the price", () => {
    expect(maxOi(chain, 1310)).toEqual({ callStrike: 1400, callOi: 3000, putStrike: 1350, putOi: 1000 });
  });

  it("breaks ties toward the price", () => {
    expect(maxOi([{ strike: 1200, ceOi: 5, peOi: 5 }, { strike: 1300, ceOi: 5, peOi: 5 }], 1290)).toMatchObject({ callStrike: 1300, putStrike: 1300 });
  });

  it("measures the distance like (spot − strike) ÷ strike", () => {
    expect(distancePct(1310, 1400)).toBeCloseTo(-6.4286, 3);
    expect(distancePct(1310, null)).toBeNull();
    const n = nearness({ spot: 1310, ...maxOi(chain, 1310) }, 2);
    expect(n.nearCall).toBe(false);
    expect(n.nearPut).toBe(false); // −2.96%: outside ±2%
    expect(n.putDist).toBeCloseTo(-2.963, 2);
    expect(nearness({ spot: 1310, ...maxOi(chain, 1310) }, 3).nearPut).toBe(true);
  });

  it("keeps an expiry-day contract", () => {
    expect(nearestExpiry(["2026-12-29", "2026-12-15"], "2026-12-15")).toBe("2026-12-15");
    expect(nearestExpiry(["2026-12-29", "2026-12-15"], "2026-12-16")).toBe("2026-12-29");
  });
});
