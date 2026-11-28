import "server-only";
import {
  applyMarketFilter, applyStockTrendFilter, candidatesFor, EXEC_PARAMS, marketOkDates, runPortfolio,
  type Candidate, type ExecParams, type Skipped, type Trade,
} from "@/engine/execution";
import { parseParams } from "@/engine/params";
import { sma, toPoints } from "@/engine/indicators";
import type { Blocked, Candle, Evaluation, Params } from "@/engine/types";
import { getStrategy, type Strategy } from "@/strategies";
import { addDays, completedOnly, getCandles, hasUnfinishedToday, mapLimit } from "./candles";
import type { Candle as RawCandle } from "./types";
import { lastPriceTime } from "./yahoo";
import type { Constituent } from "./types";

export const MARKET_SYMBOL = "^NSEI";

export interface ResolvedRun {
  strategy: Strategy;
  params: Params;
  exec: ExecParams;
}

/** Validate strategy id + params + exec params (fills defaults). Throws on bad input. */
export function resolveRun(input: { strategy: string; params: Record<string, number>; exec: Record<string, number> }): ResolvedRun {
  const strategy = getStrategy(input.strategy);
  return {
    strategy,
    params: parseParams(strategy.params, input.params),
    exec: parseParams(EXEC_PARAMS, input.exec) as unknown as ExecParams,
  };
}

/** Calendar days of data to load before `from` (trading bars → calendar days, plus slack). */
export function warmupCalendarDays(run: ResolvedRun) {
  const bars = Math.max(run.strategy.warmupBars(run.params), run.exec.marketSma, run.exec.stockSma);
  return Math.ceil(bars * 1.6) + 30;
}

export interface MarketState {
  enabled: boolean;
  okDates: Set<string> | null;
  /** Latest NIFTY close vs its SMA (for the UI banner) */
  latest?: { date: string; close: number; sma: number; ok: boolean };
}

/**
 * Share of a day's volume traded before 3:15 PM (median, NIFTY 200, 2024–26; docs/research-preclose.md).
 * In a live pre-close scan today's volume is divided by this to estimate the full-day volume.
 */
export const PRECLOSE_VOLUME_SHARE = 0.92;

/**
 * Candles for evaluation.
 *  - normal: finished candles only (today's candle is dropped until 15:30 IST)
 *  - live:   includes today's unfinished candle (fresh within 60 s) with its volume projected to a full day
 */
async function loadCandles(symbol: string, from: string, live: boolean): Promise<{ candles: RawCandle[]; provisional: boolean }> {
  if (!live) return { candles: completedOnly(await getCandles(symbol, from)), provisional: false };
  const rows = await getCandles(symbol, from, { maxAgeMs: 60_000 });
  if (!hasUnfinishedToday(rows)) return { candles: rows, provisional: false };
  const last = rows[rows.length - 1];
  return { candles: [...rows.slice(0, -1), { ...last, volume: last.volume / PRECLOSE_VOLUME_SHARE }], provisional: true };
}

export async function loadMarket(exec: ExecParams, dataFrom: string, live = false): Promise<MarketState> {
  if (exec.marketSma <= 0) return { enabled: false, okDates: null };
  const idx = (await loadCandles(MARKET_SYMBOL, addDays(dataFrom, -Math.ceil(exec.marketSma * 1.6) - 30), live)).candles;
  const okDates = marketOkDates(idx, exec.marketSma);
  const last = idx.at(-1);
  const tail = idx.slice(-exec.marketSma);
  const latest = last && tail.length === exec.marketSma
    ? { date: last.date, close: last.close, sma: tail.reduce((a, c) => a + c.close, 0) / tail.length, ok: okDates.has(last.date) }
    : undefined;
  return { enabled: true, okDates, latest };
}

/** Run the strategy on one symbol's candles, then the engine filters (stock trend, market regime). */
export function evaluateSymbol(run: ResolvedRun, candles: Candle[], market: MarketState): Evaluation {
  let ev = run.strategy.evaluate(candles, run.params);
  ev = applyStockTrendFilter(ev, candles, run.exec.stockSma);
  ev = applyMarketFilter(ev, market.okDates, run.exec.marketSma);
  if (run.exec.stockSma > 0) {
    const s = sma(candles.map((c) => c.close), run.exec.stockSma);
    ev = { ...ev, overlays: [...ev.overlays, { id: "stock-sma", label: `SMA ${run.exec.stockSma}`, color: "#a855f7", points: toPoints(candles.map((c) => c.date), s) }] };
  }
  return ev;
}

export interface UniverseResult {
  trades: (Trade & { industry: string })[];
  skipped: (Skipped & { industry: string })[];
  blocked: (Blocked & { symbol: string; industry: string })[];
  errors: { symbol: string; error: string }[];
  /** Candles per symbol (in a live scan the last one may be today's unfinished candle) */
  last: Map<string, { candles: Candle[] }>;
  market: MarketState;
  /** Live scan only: number of stocks whose last candle is today's unfinished candle */
  provisional: number;
  /** Live scan only: oldest "price as of" time (unix ms) across the universe, from Yahoo */
  pricesAsOf: number | null;
}

/** Load data for a universe, evaluate, resolve candidates, and run the portfolio pass. */
export async function runUniverse(run: ResolvedRun, universe: Constituent[], from: string, to: string, opts: { live?: boolean } = {}): Promise<UniverseResult> {
  const live = !!opts.live;
  const dataFrom = addDays(from, -warmupCalendarDays(run));
  const market = await loadMarket(run.exec, dataFrom, live);
  let provisionalCount = 0;
  const industry = new Map(universe.map((u) => [u.symbol, u.industry]));
  const errors: UniverseResult["errors"] = [];
  const blocked: UniverseResult["blocked"] = [];
  const last: UniverseResult["last"] = new Map();
  const candidates: Candidate[] = [];

  await mapLimit(universe, 8, async (u) => {
    try {
      const { candles, provisional } = await loadCandles(u.symbol, dataFrom, live);
      if (provisional) provisionalCount++;
      if (candles.length < 2) return;
      const ev = evaluateSymbol(run, candles, market);
      candidates.push(...candidatesFor(u.symbol, candles, ev.signals, run.exec, from, to));
      for (const b of ev.blocked) if (b.date >= from && b.date <= to) blocked.push({ ...b, symbol: u.symbol, industry: u.industry });
      last.set(u.symbol, { candles });
    } catch (e) {
      errors.push({ symbol: u.symbol, error: (e as Error).message });
    }
  });

  const { trades, skipped } = runPortfolio(candidates, run.exec);
  return {
    trades: trades.map((t) => ({ ...t, industry: industry.get(t.symbol) ?? "" })),
    skipped: skipped.map((s) => ({ ...s, industry: industry.get(s.symbol) ?? "" })),
    blocked,
    errors,
    last,
    market,
    provisional: provisionalCount,
    pricesAsOf: (() => {
      if (!live) return null;
      const t = Math.min(...universe.map((u) => lastPriceTime.get(u.symbol) ?? Infinity));
      return Number.isFinite(t) ? t : null;
    })(),
  };
}
