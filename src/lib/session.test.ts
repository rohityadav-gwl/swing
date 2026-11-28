import { describe, expect, it } from "vitest";
import { inPreCloseWindow } from "./session";

const IST = (s: string) => new Date(`${s}+05:30`);
describe("inPreCloseWindow", () => {
  it("3:15 PM on a Friday", () => expect(inPreCloseWindow(IST("2026-11-27T15:15:00"))).toBe(true));
  it("not before 3 PM", () => expect(inPreCloseWindow(IST("2026-11-27T14:59:00"))).toBe(false));
  it("not after 3:30 PM", () => expect(inPreCloseWindow(IST("2026-11-27T15:30:00"))).toBe(false));
  it("not on Saturday", () => expect(inPreCloseWindow(IST("2026-11-28T15:15:00"))).toBe(false));
});
