import { describe, expect, it } from "vitest";
import { defaultsOf } from "@/engine/params";
import { EXEC_PARAMS } from "@/engine/execution";
import { matchPreset, RULE_PRESETS } from "./presets";

describe("rule presets", () => {
  it("app defaults are exactly 'Your rules'", () => expect(matchPreset(defaultsOf(EXEC_PARAMS))).toBe("yours"));
  it("Your rules = the ₹5L plan without the 200-SMA filter", () =>
    expect(RULE_PRESETS[0].exec).toEqual({ riskPerTrade: 5000, capitalPerTrade: 100000, maxCapital: 500000, chargesPct: 0.25, marketSma: 50, stockSma: 0, cooldownBars: 0 }));
  it("no two presets are identical", () => expect(new Set(RULE_PRESETS.map((p) => JSON.stringify(p.exec))).size).toBe(RULE_PRESETS.length));
});
