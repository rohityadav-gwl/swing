import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
const { fetchDailyCandles } = await import("./yahoo");

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("fetchDailyCandles", () => {
  it("does not retry an error Yahoo reports for the symbol (e.g. delisted)", async () => {
    const fetchMock = vi.fn().mockResolvedValue(json({ chart: { result: null, error: { code: "Not Found", description: "No data found" } } }, 404));
    vi.stubGlobal("fetch", fetchMock);
    await expect(fetchDailyCandles("NOPE", "2026-01-01")).rejects.toThrow("Yahoo: No data found");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("retries transient failures and returns parsed candles", async () => {
    vi.useFakeTimers();
    const ok = json({
      chart: {
        result: [{
          meta: { gmtoffset: 19800 },
          timestamp: [Date.UTC(2026, 0, 2, 3, 45) / 1000],
          indicators: { quote: [{ open: [10], high: [11], low: [9], close: [10.5], volume: [100] }] },
        }],
        error: null,
      },
    });
    const fetchMock = vi.fn().mockResolvedValueOnce(new Response("busy", { status: 503 })).mockResolvedValueOnce(ok);
    vi.stubGlobal("fetch", fetchMock);
    const p = fetchDailyCandles("TCS", "2026-01-01");
    await vi.runAllTimersAsync();
    expect(await p).toEqual([{ date: "2026-01-02", open: 10, high: 11, low: 9, close: 10.5, volume: 100 }]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
