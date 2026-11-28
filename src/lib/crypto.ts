import type { Candle, Constituent } from "./types";

/**
 * Crypto instruments (USDT-margined perpetual futures). Prices: Binance spot daily candles from the public
 * data mirror (data-api.binance.vision; the main Binance API is blocked in some regions). Funding: Bybit.
 * Daily candles close at 00:00 UTC (05:30 IST).
 *
 * Gold: PAXG and XAUT are each backed by 1 troy ounce of gold and trade at practically the same price.
 * PAXG has the longer history (Aug 2020), so it is used for prices; trade either.
 */
export const CRYPTO_UNIVERSE: Constituent[] = [
  { symbol: "BTCUSDT", company: "Bitcoin", industry: "Bitcoin" },
  { symbol: "ETHUSDT", company: "Ethereum", industry: "Ethereum" },
  { symbol: "PAXGUSDT", company: "Gold coin (PAXG ≈ XAUT, 1 oz gold)", industry: "Gold coin" },
];

/** Large coins used ONLY as an out-of-sample check in research (never traded by the app). */
export const CRYPTO_HOLDOUT = ["SOLUSDT", "BNBUSDT", "XRPUSDT", "ADAUSDT", "DOGEUSDT", "LTCUSDT", "LINKUSDT", "AVAXUSDT", "DOTUSDT", "TRXUSDT", "BCHUSDT"];

/** The crypto market's regime index (like NIFTY 50 for stocks). */
export const CRYPTO_MARKET_SYMBOL = "BTCUSDT";

export const isCryptoSymbol = (symbol: string) => /USDT$/.test(symbol);

const UA = "Mozilla/5.0";
const utcDate = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** Daily candles from `from` (YYYY-MM-DD) to now. Includes today's unfinished UTC candle. */
export function fetchCryptoDaily(symbol: string, from: string): Promise<Candle[]> {
  return fetchCryptoKlines(symbol, from, "1d");
}

export type CryptoInterval = "1d" | "12h" | "4h" | "1h";
const INTERVAL_MS: Record<CryptoInterval, number> = { "1d": 86_400_000, "12h": 43_200_000, "4h": 14_400_000, "1h": 3_600_000 };

/**
 * Candles of any interval. `date` is "YYYY-MM-DD" for daily candles and "YYYY-MM-DD HH:MM" (UTC open time)
 * for intraday ones, so string order = time order everywhere in the engine.
 */
export async function fetchCryptoKlines(symbol: string, from: string, interval: CryptoInterval): Promise<Candle[]> {
  const out: Candle[] = [];
  const key = (ms: number) => (interval === "1d" ? utcDate(ms) : new Date(ms).toISOString().slice(0, 16).replace("T", " "));
  let start = Date.parse(`${from}T00:00:00Z`);
  for (let page = 0; page < 200; page++) {
    const url = `https://data-api.binance.vision/api/v3/klines?symbol=${encodeURIComponent(symbol)}&interval=${interval}&startTime=${start}&limit=1000`;
    let rows: [number, string, string, string, string, string][] | null = null;
    for (let attempt = 0; attempt < 3 && !rows; attempt++) {
      const res = await fetch(url, { headers: { "User-Agent": UA }, cache: "no-store" });
      if (res.ok) rows = await res.json();
      else if (res.status === 400) throw new Error(`Binance: unknown symbol ${symbol}`);
      else await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
    }
    if (!rows) throw new Error(`Binance data download failed for ${symbol}`);
    for (const k of rows) out.push({ date: key(k[0]), open: +k[1], high: +k[2], low: +k[3], close: +k[4], volume: +k[5] });
    if (rows.length < 1000) break;
    start = rows[rows.length - 1][0] + INTERVAL_MS[interval];
  }
  return out;
}

/**
 * Funding rates summed per UTC day (fraction, e.g. 0.0003 = 0.03%), from Bybit's public history.
 * Positive = longs pay shorts. Days before the contract existed are missing (callers use a fallback).
 */
export async function fetchFundingByDay(symbol: string, from: string): Promise<Map<string, number>> {
  const byDay = new Map<string, number>();
  for (const e of await fetchFundingEvents(symbol, from)) {
    const d = utcDate(e.t);
    byDay.set(d, (byDay.get(d) ?? 0) + e.rate);
  }
  return byDay;
}

/** Raw funding events (unix ms, rate) from Bybit, oldest first. */
export async function fetchFundingEvents(symbol: string, from: string): Promise<{ t: number; rate: number }[]> {
  const events: { t: number; rate: number }[] = [];
  const startMs = Date.parse(`${from}T00:00:00Z`);
  let end = Date.now();
  for (let page = 0; page < 200; page++) {
    const url = `https://api.bybit.com/v5/market/funding/history?category=linear&symbol=${encodeURIComponent(symbol)}&endTime=${end}&limit=200`;
    const res = await fetch(url, { headers: { "User-Agent": UA }, cache: "no-store" });
    if (!res.ok) break;
    const list: { fundingRate: string; fundingRateTimestamp: string }[] = (await res.json())?.result?.list ?? [];
    if (!list.length) break;
    for (const f of list) events.push({ t: +f.fundingRateTimestamp, rate: +f.fundingRate });
    const oldest = Math.min(...list.map((f) => +f.fundingRateTimestamp));
    if (oldest <= startMs || list.length < 200) break;
    end = oldest - 1;
  }
  return events.filter((e) => e.t >= startMs).sort((a, b) => a.t - b.t);
}

/** Typical funding when no history exists: 0.01% every 8 hours = 0.03% a day (exchange default rate). */
export const DEFAULT_DAILY_FUNDING = 0.0003;

/** Fill days without funding history with the default rate (from the first candle date onward). */
export function withFundingFallback(candles: Candle[], funding: Map<string, number>): Map<string, number> {
  const out = new Map(funding);
  for (const c of candles) if (!out.has(c.date)) out.set(c.date, DEFAULT_DAILY_FUNDING);
  return out;
}

/** True while today's UTC candle is still forming (always, until 00:00 UTC). */
export function hasUnfinishedUtcToday(rows: Candle[]): boolean {
  return !!rows.length && rows[rows.length - 1].date === new Date().toISOString().slice(0, 10);
}
