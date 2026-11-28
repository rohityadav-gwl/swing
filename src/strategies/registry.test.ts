import { describe, expect, it } from "vitest";
import { defaultsOf, parseParams } from "@/engine/params";
import { STRATEGIES } from ".";
import { uptrend } from "./test-fixtures";

/** Contract every strategy plugin must satisfy. */
describe.each(STRATEGIES.map((s) => [s.id, s] as const))("strategy %s", (_id, s) => {
  it("has unique param keys and valid defaults", () => {
    expect(new Set(s.params.map((p) => p.key)).size).toBe(s.params.length);
    expect(parseParams(s.params, {})).toEqual(defaultsOf(s.params));
  });
  it("evaluate returns one slot per candle and sane signals", () => {
    const c = uptrend(300);
    const ev = s.evaluate(c, defaultsOf(s.params));
    expect(ev.signals).toHaveLength(c.length);
    for (const x of ev.signals) if (x) expect(x.stopLoss).toBeLessThan(x.entry);
  });
  it("ids are unique", () => {
    expect(STRATEGIES.filter((o) => o.id === s.id)).toHaveLength(1);
  });
});
