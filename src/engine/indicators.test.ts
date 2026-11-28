import { describe, expect, it } from "vitest";
import { ema, priorHighest, rsi, sma } from "./indicators";

describe("indicators", () => {
  it("sma", () => expect(sma([1, 2, 3, 4], 2)).toEqual([null, 1.5, 2.5, 3.5]));
  it("ema seeds with sma then smooths", () => {
    const e = ema([1, 2, 3, 4], 2);
    expect(e[1]).toBeCloseTo(1.5);
    expect(e[2]).toBeCloseTo(3 * (2 / 3) + 1.5 / 3);
  });
  it("rsi is 100 on only-up moves and 0 on only-down moves", () => {
    expect(rsi([1, 2, 3, 4, 5], 2).at(-1)).toBe(100);
    expect(rsi([5, 4, 3, 2, 1], 2).at(-1)).toBe(0);
  });
  it("priorHighest excludes the current bar", () => expect(priorHighest([1, 5, 2, 9], 2)).toEqual([null, null, 5, 5]));
});
