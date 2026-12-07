import { describe, expect, it } from "vitest";
import { optionStats, tradesCsv, type PaperRow } from "./options-stats";

const closed = (side: string, exitDate: string, fill: number, exitPrice: number, pnl: number, exitReason = "time"): PaperRow =>
  ({ tradeDate: exitDate, side, status: "closed", qty: 65, fill, exitDate, exitPrice, exitReason, pnl });

describe("optionStats", () => {
  const rows: PaperRow[] = [
    closed("CE", "2026-12-08", 90, 120, 1900),
    closed("PE", "2026-12-08", 80, 40, -2650, "stop"),
    closed("CE", "2026-12-09", 95, 100, 280),
    { tradeDate: "2026-12-09", side: "PE", status: "no-fill", qty: 65, fill: null, exitDate: null, exitPrice: null, exitReason: null, pnl: null },
    { tradeDate: "2026-12-10", side: "PE", status: "no-ref", qty: 65, fill: null, exitDate: null, exitPrice: null, exitReason: null, pnl: null },
  ];
  const s = optionStats(rows);

  it("totals, win rate and charges", () => {
    expect(s.trades).toBe(3);
    expect(s.wins).toBe(2);
    expect(s.net).toBe(-470);
    expect(s.gross).toBe((30 - 40 + 5) * 65);
    expect(s.charges).toBeCloseTo(s.gross - s.net, 6);
  });
  it("profit factor, best/worst and drawdown", () => {
    expect(s.profitFactor).toBeCloseTo(2180 / 2650, 6);
    expect(s.best).toBe(1900);
    expect(s.worst).toBe(-2650);
    expect(s.maxDrawdown).toBe(-2650);
  });
  it("one equity point per exit date", () => expect(s.equity).toEqual([{ date: "2026-12-08", value: -750 }, { date: "2026-12-09", value: -470 }]));
  it("splits by side and exit reason, and counts picks", () => {
    expect(s.bySide.CE).toMatchObject({ trades: 2, net: 2180 });
    expect(s.byExit.stop).toMatchObject({ trades: 1, net: -2650 });
    expect([s.picks, s.bought, s.noRef]).toEqual([4, 3, 1]);
  });
  it("month, weekday, streaks and capital", () => {
    expect(s.byMonth).toEqual([expect.objectContaining({ month: "2026-12", trades: 3, net: -470 })]);
    expect(s.byWeekday.map((g) => [g.weekday, g.trades])).toEqual([["Tue", 2], ["Wed", 1]]);
    expect([s.maxWinStreak, s.maxLossStreak]).toEqual([1, 1]);
    expect(s.capital).toBe((90 + 80) * 65);
    expect(s.returnOnCapital).toBeCloseTo((-470 / ((90 + 80) * 65)) * 100, 6);
  });
  it("CSV has one line per row with gross, charges and net", () => {
    const csv = tradesCsv(rows.map((r) => ({ ...r, expiry: "2026-12-15", strike: 26000, base: 60, trigger: 90, fillTime: "10:00", stopLoss: null, exitTime: null })));
    const lines = csv.split("\n");
    expect(lines).toHaveLength(6);
    expect(lines[1]).toContain(`1950,50,1900`);
  });
  it("no trades yet", () => expect(optionStats([])).toMatchObject({ trades: 0, net: 0, profitFactor: null, equity: [] }));
});
