import "server-only";
import type { Constituent } from "./types";
import type { UniverseResult } from "./runner";

/** History replayed so "already in a trade", cooldown and position-cap state are realistic. */
export const REPLAY_DAYS = 365;

export interface SignalRow {
  symbol: string;
  company: string;
  industry: string;
  date: string;
  entry: number;
  stopLoss: number;
  target: number;
  qty: number;
  side: "long" | "short";
  riskPct: number;
  lastClose: number;
  lastDate: string;
  barsAgo: number;
  /** Signal on today's unfinished candle (live scan before the close) */
  provisional: boolean;
  status: string;
}

/**
 * Trades whose signal is on one of the last `lastBars` candles, newest first (then tightest stop).
 * Shared by the scan API (Dashboard / Scanner) and the daily cron job, so both report the same signals.
 */
export function recentSignals(res: UniverseResult, universe: Constituent[], lastBars: number, today: string): { cutoff: string; results: SignalRow[] } {
  // In a live scan before 15:30, today's candle is unfinished: its signals are provisional.
  const provisionalDate = res.provisional > 0 ? today : null;

  // Cutoff = date of the Nth-last candle on the trading calendar. Use the stock with the most recent (then longest)
  // history: a suspended or newly listed stock would otherwise shift the cutoff.
  let calendar: { date: string }[] = [];
  for (const { candles } of res.last.values()) {
    const a = candles.at(-1)?.date ?? "", b = calendar.at(-1)?.date ?? "";
    if (a > b || (a === b && candles.length > calendar.length)) calendar = candles;
  }
  const cutoff = calendar[Math.max(0, calendar.length - lastBars)]?.date ?? today;
  const company = new Map(universe.map((u) => [u.symbol, u.company]));

  const results = res.trades
    .filter((t) => t.entryDate >= cutoff)
    .map((t): SignalRow => {
      const candles = res.last.get(t.symbol)!.candles;
      const lastC = candles[candles.length - 1];
      return {
        symbol: t.symbol, company: company.get(t.symbol) ?? t.symbol, industry: t.industry,
        date: t.entryDate, entry: t.entry, stopLoss: t.stopLoss, target: t.target, qty: t.qty,
        side: t.side ?? "long",
        riskPct: (Math.abs(t.entry - t.stopLoss) / t.entry) * 100,
        lastClose: lastC.close, lastDate: lastC.date,
        barsAgo: candles.length - 1 - candles.findIndex((c) => c.date === t.entryDate),
        provisional: t.entryDate === provisionalDate,
        status: t.reason === "open" ? "open" : t.reason.includes("target") ? "target hit" : t.reason === "trail" ? "target hit, rest trailed" : t.reason === "time" ? "time exit" : "stopped",
      };
    })
    .sort((a, b) => a.barsAgo - b.barsAgo || a.riskPct - b.riskPct);
  return { cutoff, results };
}
