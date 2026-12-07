import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const { esc, splitMessage } = await import("./telegram");

describe("telegram helpers", () => {
  it("escapes HTML", () => {
    expect(esc("M&M <b>")).toBe("M&amp;M &lt;b&gt;");
  });
  it("splits long messages on line breaks under the limit", () => {
    const lines = Array.from({ length: 50 }, (_, i) => `line ${i} `.padEnd(100, "x"));
    const parts = splitMessage(lines.join("\n"), 1000);
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.every((p) => p.length <= 1000)).toBe(true);
    expect(parts.join("\n")).toBe(lines.join("\n"));
  });
  it("splits an over-long line at spaces without losing text", () => {
    const words = Array.from({ length: 300 }, (_, i) => `w${i}`).join(" ");
    const parts = splitMessage(`head\n${words}`, 200);
    expect(parts.every((p) => p.length <= 200)).toBe(true);
    expect(parts.join(" ").replace(/\n/g, " ")).toBe(`head ${words}`);
  });
  it("keeps a short message whole", () => {
    expect(splitMessage("hi\nthere")).toEqual(["hi\nthere"]);
  });
});
