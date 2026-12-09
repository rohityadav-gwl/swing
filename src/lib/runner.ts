import "server-only";
import {
  applyLeverageFilter, applyMarketFilter, applyStockTrendFilter, candidatesFor, EXEC_PARAMS, marketOkDates, runPortfolio,
  type Candidate, type ExecParams, type Skipped, type Trade,
} from "@/engine/execution";
import { parseParams } from "@/engine/params";
import { sma, toPoints } from "@/engine/indicators";
import type { Blocked, Candle, Evaluation, Params } from "@/engine/types";
import { getStrategy, type Strategy } from "@/strategies";
import { addDays, completedOnly, getCandles, getCandlesMany, hasUnfinishedToday, mapLimit } from "./candles";
import type { Candle as RawCandle } from "./types";
import { lastPriceTime } from "./yahoo";
import { CRYPTO_MARKET_SYMBOL, fetchFundingByDay, hasUnfinishedUtcToday, isCryptoSymbol, withFundingFallback } from "./crypto";

/** Funding history per crypto symbol, cached for 6 hours (Bybit public API). */
const fundingCache = new Map<string, { at: number; data: Map<string, number> }>();
async function getFunding(symbol: string): Promise<Map<string, number>> {
  const hit = fundingCache.get(symbol);
  if (hit && Date.now() - hit.at < 6 * 3600e3) return hit.data;
  try {
    const data = await fetchFundingByDay(symbol, "2017-01-01");
    fundingCache.set(symbol, { at: Date.now(), data });
    return data;
  } catch {
    // Not cached: a failed download must not pin the default-rate fallback for 6 hours.
    return hit?.data ?? new Map<string, number>();
  }
}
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
  /** Latest market index close vs its SMA (for the UI banner) */
  latest?: { date: string; close: number; sma: number; ok: boolean };
  /** "NIFTY 50" or "BTC" */
  name?: string;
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
  return prepare(symbol, await getCandles(symbol, from, live ? { maxAgeMs: LIVE_MAX_AGE } : {}), live);
}

/** A live scan uses prices at most this old. */
const LIVE_MAX_AGE = 60_000;

/** loadCandles' rules applied to rows already loaded (see getCandlesMany). */
function prepare(symbol: string, rows: RawCandle[], live: boolean): { candles: RawCandle[]; provisional: boolean } {
  if (!live) return { candles: completedOnly(rows, symbol), provisional: false };
  // Crypto: the day closes at 00:00 UTC; the unfinished candle is used as-is (no volume projection researched yet).
  if (isCryptoSymbol(symbol)) return { candles: rows, provisional: hasUnfinishedUtcToday(rows) };
  if (!hasUnfinishedToday(rows)) return { candles: rows, provisional: false };
  const last = rows[rows.length - 1];
  return { candles: [...rows.slice(0, -1), { ...last, volume: last.volume / PRECLOSE_VOLUME_SHARE }], provisional: true };
}

/** The market whose trend filters entries: NIFTY 50 for stocks, Bitcoin for crypto. */
export function marketFor(symbols: string[]): { symbol: string; name: string } {
  return symbols.length && symbols.every(isCryptoSymbol) ? { symbol: CRYPTO_MARKET_SYMBOL, name: "BTC" } : { symbol: MARKET_SYMBOL, name: "NIFTY 50" };
}

export async function loadMarket(exec: ExecParams, dataFrom: string, live = false, market = { symbol: MARKET_SYMBOL, name: "NIFTY 50" }): Promise<MarketState> {
  if (exec.marketSma <= 0) return { enabled: false, okDates: null, name: market.name };
  const idx = (await loadCandles(market.symbol, addDays(dataFrom, -Math.ceil(exec.marketSma * 1.6) - 30), live)).candles;
  const okDates = marketOkDates(idx, exec.marketSma);
  const last = idx.at(-1);
  const tail = idx.slice(-exec.marketSma);
  const latest = last && tail.length === exec.marketSma
    ? { date: last.date, close: last.close, sma: tail.reduce((a, c) => a + c.close, 0) / tail.length, ok: okDates.has(last.date) }
    : undefined;
  return { enabled: true, okDates, latest, name: market.name };
}

/** Run the strategy on one symbol's candles, then the engine filters (stock trend, market regime). */
export function evaluateSymbol(run: ResolvedRun, candles: Candle[], market: MarketState): Evaluation & { wrongSide: string[] } {
  let ev = run.strategy.evaluate(candles, run.params);
  // Drop signals on the side not traded (e.g. shorts with "long only") BEFORE the filters, so they never show up
  // as blocked setups or in filter counts. Their dates are returned for the chart legend.
  const dir = run.exec.direction ?? 1;
  const wrongSide: string[] = [];
  if (dir !== 0) {
    const signals = ev.signals.map((s) => {
      if (s && (dir === 1) === (s.side === "short")) { wrongSide.push(s.date); return null; }
      return s;
    });
    ev = { ...ev, signals };
  }
  ev = applyStockTrendFilter(ev, candles, run.exec.stockSma);
  ev = applyMarketFilter(ev, market.okDates, run.exec.marketSma, market.name);
  ev = applyLeverageFilter(ev, run.exec);
  if (run.exec.stockSma > 0) {
    const s = sma(candles.map((c) => c.close), run.exec.stockSma);
    ev = { ...ev, overlays: [...ev.overlays, { id: "stock-sma", label: `SMA ${run.exec.stockSma}`, color: "#a855f7", points: toPoints(candles.map((c) => c.date), s) }] };
  }
  return { ...ev, wrongSide };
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
  const market = await loadMarket(run.exec, dataFrom, live, marketFor(universe.map((u) => u.symbol)));
  let provisionalCount = 0;
  const industry = new Map(universe.map((u) => [u.symbol, u.industry]));
  const errors: UniverseResult["errors"] = [];
  const blocked: UniverseResult["blocked"] = [];
  const last: UniverseResult["last"] = new Map();
  const candidates: Candidate[] = [];

  // All symbols' candles in a few database round trips (one by one, a 500-stock scan ran past the 300 s limit).
  const loaded = await getCandlesMany(universe.map((u) => u.symbol), dataFrom, live ? { maxAgeMs: LIVE_MAX_AGE } : {});
  await mapLimit(universe, 8, async (u) => {
    try {
      const err = loaded.errors.get(u.symbol);
      if (err) throw err;
      const { candles, provisional } = prepare(u.symbol, loaded.rows.get(u.symbol) ?? [], live);
      if (provisional) provisionalCount++;
      if (candles.length < 2) return;
      const ev = evaluateSymbol(run, candles, market);
      const funding = isCryptoSymbol(u.symbol) ? withFundingFallback(candles, await getFunding(u.symbol)) : undefined;
      candidates.push(...candidatesFor(u.symbol, candles, ev.signals, run.exec, from, to, funding));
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
      const times = universe.map((u) => lastPriceTime.get(u.symbol)).filter((t): t is number => t != null);
      // Oldest price among stocks that traded today: one suspended stock (no trade since yesterday) must not make
      // a 500-stock scan look hours old. Today's 09:15 IST = 03:45 UTC.
      const open = Date.parse(`${new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10)}T03:45:00Z`);
      const today = times.filter((t) => t >= open);
      const t = Math.min(...(today.length ? today : times));
      return Number.isFinite(t) ? t : null;
    })(),
  };
}
