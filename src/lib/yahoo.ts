import "server-only";
import type { Candle } from "./types";

// Yahoo throttles full browser UAs that arrive without cookies; a bare UA is accepted.
const UA = "Mozilla/5.0";
const HOSTS = ["query1.finance.yahoo.com", "query2.finance.yahoo.com"];

interface ChartResponse {
  chart: {
    result?: Array<{
      meta: { gmtoffset: number; regularMarketTime?: number };
      timestamp?: number[];
      indicators: {
        quote: Array<{
          open: (number | null)[];
          high: (number | null)[];
          low: (number | null)[];
          close: (number | null)[];
          volume: (number | null)[];
        }>;
      };
    }>;
    error?: { code: string; description: string } | null;
  };
}

/** NSE F&O index names -> Yahoo tickers, so "NIFTY" or "BANKNIFTY" (OI scanner, OI trap) can be charted. */
const INDEX_TICKERS: Record<string, string> = {
  NIFTY: "^NSEI",
  BANKNIFTY: "^NSEBANK",
  FINNIFTY: "NIFTY_FIN_SERVICE.NS",
  MIDCPNIFTY: "NIFTY_MID_SELECT.NS",
  NIFTYNXT50: "^NSMIDCP",
};

/** NSE symbol -> Yahoo ticker, e.g. "M&M" -> "M&M.NS"; index tickers like "^NSEI" pass through, F&O index names are mapped */
export const toYahoo = (nseSymbol: string) =>
  INDEX_TICKERS[nseSymbol] ?? (nseSymbol.startsWith("^") ? nseSymbol : `${nseSymbol}.NS`);

/** Unix ms of the latest price Yahoo had for each symbol at the last download (to show "prices as of"). */
export const lastPriceTime = new Map<string, number>();

/**
 * Fetch daily candles (split-adjusted) for an NSE symbol from Yahoo Finance's free chart endpoint.
 * `from` / `to` are YYYY-MM-DD (inclusive-ish; Yahoo uses unix seconds).
 */
export async function fetchDailyCandles(nseSymbol: string, from: string, to?: string): Promise<Candle[]> {
  const p1 = Math.floor(new Date(`${from}T00:00:00Z`).getTime() / 1000);
  const p2 = to ? Math.floor(new Date(`${to}T23:59:59Z`).getTime() / 1000) : Math.floor(Date.now() / 1000) + 86400;
  const path = `/v8/finance/chart/${encodeURIComponent(
    toYahoo(nseSymbol),
  )}?period1=${p1}&period2=${p2}&interval=1d&events=split`;

  const ATTEMPTS = 4;
  let lastErr: unknown;
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    try {
      const res = await fetch(`https://${HOSTS[attempt % 2]}${path}`, { headers: { "User-Agent": UA }, cache: "no-store" });
      if (res.status === 429 || res.status >= 500) throw new Error(`Yahoo HTTP ${res.status}`);
      const json = (await res.json()) as ChartResponse;
      // Errors Yahoo reports itself (unknown / delisted symbol, bad request) won't change on retry.
      if (json.chart?.error) throw new YahooError(`Yahoo: ${json.chart.error.description}`);
      if (!res.ok) throw new YahooError(`Yahoo HTTP ${res.status}`);
      const r = json.chart.result?.[0];
      if (!r || !r.timestamp) return [];
      const q = r.indicators.quote[0];
      if (r.meta.regularMarketTime) lastPriceTime.set(nseSymbol, r.meta.regularMarketTime * 1000);
      const out: Candle[] = [];
      for (let i = 0; i < r.timestamp.length; i++) {
        const o = q.open[i], h = q.high[i], l = q.low[i], c = q.close[i];
        if (o == null || h == null || l == null || c == null) continue;
        const date = new Date((r.timestamp[i] + r.meta.gmtoffset) * 1000).toISOString().slice(0, 10);
        const candle = { date, open: o, high: h, low: l, close: c, volume: q.volume[i] ?? 0 };
        // Yahoo occasionally returns two rows for the same day (live bar); keep the latest.
        if (out.length && out[out.length - 1].date === date) out[out.length - 1] = candle;
        else out.push(candle);
      }
      return out;
    } catch (e) {
      if (e instanceof YahooError) throw e;
      lastErr = e;
      if (attempt < ATTEMPTS - 1) await new Promise((r) => setTimeout(r, 500 * (attempt + 1) ** 2));
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}

/** A definitive answer from Yahoo (not a transient failure): not retried. */
class YahooError extends Error {}

/**
 * The last 1-minute close of an index or stock before `time` (IST "HH:MM") on `date` (YYYY-MM-DD), e.g. NIFTY
 * just before 3:25 PM. Yahoo stamps each 1-minute bar with its start, so the bar starting one minute earlier
 * closes at `time`. Null when Yahoo has no bar that day up to then.
 */
export async function fetchMinuteCloseAt(nseSymbol: string, date: string, time: string): Promise<number | null> {
  const path = `/v8/finance/chart/${encodeURIComponent(toYahoo(nseSymbol))}?interval=1m&range=1d`;
  let lastErr: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(`https://${HOSTS[attempt % 2]}${path}`, { headers: { "User-Agent": UA }, cache: "no-store", signal: AbortSignal.timeout(10_000) });
      if (!res.ok) throw new Error(`Yahoo HTTP ${res.status}`);
      const r = ((await res.json()) as ChartResponse).chart.result?.[0];
      if (!r?.timestamp) return null;
      const close = r.indicators.quote[0].close;
      let out: number | null = null;
      for (let i = 0; i < r.timestamp.length; i++) {
        const iso = new Date((r.timestamp[i] + r.meta.gmtoffset) * 1000).toISOString();
        if (iso.slice(0, 10) !== date || close[i] == null) continue;
        if (iso.slice(11, 16) >= time) break;
        out = close[i];
      }
      return out;
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}
