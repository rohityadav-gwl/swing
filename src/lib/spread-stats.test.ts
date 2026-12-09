import { describe, expect, it } from "vitest";
import { spreadPnl } from "@/engine/options-spread";
import { spreadStats, type SpreadRow } from "./spread-stats";

const row = (tradeDate: string, exitDate: string, direction: "up" | "down", sIn: number, sOut: number, bIn: number, bOut: number): SpreadRow => ({
  tradeDate, exitDate, direction, status: "closed", qty: 65, sellEntry: sIn, sellExit: sOut, buyEntry: bIn, buyExit: bOut,
  pnl: spreadPnl(65, sIn, sOut, bIn, bOut).net,
});

describe("spreadStats", () => {
  it("adds up closed spreads, by direction, with the drawdown", () => {
    const rows: SpreadRow[] = [
      row("2026-12-01", "2026-12-02", "up", 120, 90, 45, 35), // +30 − 10 = +20 pts
      row("2026-12-02", "2026-12-03", "down", 110, 160, 40, 70), // −50 + 30 = −20 pts
      row("2026-12-03", "2026-12-04", "up", 100, 80, 40, 33), // +20 − 7 = +13 pts
      { tradeDate: "2026-12-04", exitDate: null, direction: null, status: "skipped", qty: 65, sellEntry: null, sellExit: null, buyEntry: null, buyExit: null, pnl: null },
      { tradeDate: "2026-12-07", exitDate: null, direction: "up", status: "open", qty: 65, sellEntry: 100, sellExit: null, buyEntry: 30, buyExit: null, pnl: null },
    ];
    const s = spreadStats(rows);
    expect(s.trades).toBe(3);
    expect(s.wins).toBe(2);
    expect(s.gross).toBeCloseTo(13 * 65, 6);
    expect(s.net).toBeCloseTo(rows.slice(0, 3).reduce((a, r) => a + r.pnl!, 0), 6);
    expect(s.charges).toBeCloseTo(s.gross - s.net, 6);
    expect(s.maxDrawdown).toBeCloseTo(rows[1].pnl!, 6);
    expect(s.byDirection.up.trades).toBe(2);
    expect(s.byDirection.down.trades).toBe(1);
    expect(s.open).toBe(1);
    expect(s.skipped).toBe(1);
    expect(s.avgCredit).toBeCloseTo((75 + 70 + 60 + 70) / 4, 6);
    expect(s.equity.map((e) => e.date)).toEqual(["2026-12-02", "2026-12-03", "2026-12-04"]);
  });
});
