import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("@/db", () => ({ db: null }));
const { isStale } = await import("./candles");

const IST = (s: string) => Date.parse(`${s}+05:30`);
const H2 = 2 * 3600 * 1000;

describe("isStale", () => {
  it("fresh data within max age is reused", () => expect(isStale(IST("2026-11-27T10:00:00"), H2, IST("2026-11-27T11:00:00"))).toBe(false));
  it("older than max age is stale", () => expect(isStale(IST("2026-11-27T10:00:00"), H2, IST("2026-11-27T12:30:00"))).toBe(true));
  it("downloaded at 2:30 pm is stale at 3:45 pm (it holds an unfinished candle)", () =>
    expect(isStale(IST("2026-11-27T14:30:00"), H2, IST("2026-11-27T15:45:00"))).toBe(true));
  it("downloaded after the close stays fresh", () => expect(isStale(IST("2026-11-27T15:40:00"), H2, IST("2026-11-27T16:30:00"))).toBe(false));
  it("live scans can demand 60-second freshness", () => expect(isStale(IST("2026-11-27T15:15:00"), 60_000, IST("2026-11-27T15:16:30"))).toBe(true));
});

describe("hasUnfinishedToday", async () => {
  const { hasUnfinishedToday, completedOnly } = await import("./candles");
  const rows = [
    { date: "2026-11-26", open: 1, high: 1, low: 1, close: 1, volume: 1 },
    { date: "2026-11-27", open: 1, high: 1, low: 1, close: 1, volume: 1 },
  ];
  it("at 3:15 PM today's candle is unfinished (live scans keep it, normal scans drop it)", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-27T15:15:00+05:30"));
    expect(hasUnfinishedToday(rows)).toBe(true);
    expect(completedOnly(rows)).toHaveLength(1);
    vi.useRealTimers();
  });
  it("after 3:30 PM it is final", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-27T15:40:00+05:30"));
    expect(hasUnfinishedToday(rows)).toBe(false);
    expect(completedOnly(rows)).toHaveLength(2);
    vi.useRealTimers();
  });
});
