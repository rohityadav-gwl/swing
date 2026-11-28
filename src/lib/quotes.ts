import "server-only";
import { mapLimit } from "./candles";
import { toYahoo } from "./yahoo";

export interface Quote {
  symbol: string;
  price: number;
  prevClose: number;
  change: number;
  changePct: number;
  dayHigh: number;
  dayLow: number;
  /** Unix ms of the last trade */
  time: number;
}

const TTL_MS = 60_000;
const cache = new Map<string, { at: number; q: Quote }>();

async function fetchQuote(symbol: string): Promise<Quote | null> {
  const hit = cache.get(symbol);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.q;
  try {
    const url = `https://query2.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(toYahoo(symbol))}?range=1d&interval=1d`;
    const res = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0" }, cache: "no-store" });
    if (!res.ok) return hit?.q ?? null;
    const m = (await res.json()).chart?.result?.[0]?.meta;
    if (!m?.regularMarketPrice) return hit?.q ?? null;
    const prev = m.chartPreviousClose ?? m.previousClose ?? m.regularMarketPrice;
    const q: Quote = {
      symbol,
      price: m.regularMarketPrice,
      prevClose: prev,
      change: m.regularMarketPrice - prev,
      changePct: ((m.regularMarketPrice - prev) / prev) * 100,
      dayHigh: m.regularMarketDayHigh ?? m.regularMarketPrice,
      dayLow: m.regularMarketDayLow ?? m.regularMarketPrice,
      time: (m.regularMarketTime ?? 0) * 1000,
    };
    cache.set(symbol, { at: Date.now(), q });
    return q;
  } catch {
    return hit?.q ?? null;
  }
}

/** Near-live quotes (Yahoo, ~1 min cache). Missing symbols are omitted. */
export async function getQuotes(symbols: string[]): Promise<Record<string, Quote>> {
  const uniq = [...new Set(symbols)];
  const out: Record<string, Quote> = {};
  const qs = await mapLimit(uniq, 8, fetchQuote);
  qs.forEach((q) => q && (out[q.symbol] = q));
  return out;
}
