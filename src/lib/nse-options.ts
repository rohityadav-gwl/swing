import "server-only";
import type { OiStrike } from "@/engine/max-oi";
import type { OptionSide, StrikeQuote, Tick } from "@/engine/options-momentum";

/**
 * NIFTY option chain from NSE's public website (free, no login). NSE's API wants the cookies its own page sets,
 * so each call first opens the option-chain page. www.nseindia.com now redirects to www.nseindia.in.
 */
const BASE = "https://www.nseindia.in";
const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
const MONTHS: Record<string, string> = { Jan: "01", Feb: "02", Mar: "03", Apr: "04", May: "05", Jun: "06", Jul: "07", Aug: "08", Sep: "09", Oct: "10", Nov: "11", Dec: "12" };

/** "08-Dec-2026" → "2026-12-08" */
export function nseDate(s: string): string {
  const [d, m, y] = s.split("-");
  return `${y}-${MONTHS[m] ?? m}-${d.padStart(2, "0")}`;
}
/** "2026-12-08" → "08-Dec-2026" */
const toNse = (iso: string) => {
  const [y, m, d] = iso.split("-");
  return `${d}-${Object.keys(MONTHS).find((k) => MONTHS[k] === m)}-${y}`;
};

async function session(): Promise<string> {
  const res = await fetch(`${BASE}/option-chain`, { headers: { "User-Agent": UA, "Accept-Language": "en-US,en;q=0.9" }, signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`NSE page: HTTP ${res.status}`);
  const cookies = res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  if (!cookies) throw new Error("NSE page set no cookies (blocked?)");
  return cookies;
}

async function api<T>(path: string, cookies: string): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    headers: { "User-Agent": UA, Accept: "application/json", "Accept-Language": "en-US,en;q=0.9", Referer: `${BASE}/option-chain`, Cookie: cookies },
    signal: AbortSignal.timeout(15_000),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`NSE ${path.split("?")[0]}: HTTP ${res.status}`);
  return res.json() as Promise<T>;
}

export interface ChainSnapshot {
  /** NSE's data time, IST: date YYYY-MM-DD and time HH:MM */
  date: string;
  time: string;
  spot: number;
  expiry: string;
  /** Last traded price per strike (strikes with no trade today are left out) */
  quotes: Record<OptionSide, StrikeQuote[]>;
}

interface RawLeg {
  lastPrice?: number; totalTradedVolume?: number; strikePrice?: number; openInterest?: number; changeinOpenInterest?: number;
  buyPrice1?: number; sellPrice1?: number; identifier?: string | null;
}

export interface ChainLeg { oi: number; oiChange: number; ltp: number; volume: number; bid: number; ask: number }
export interface StockChain {
  date: string;
  /** "HH:MM:SS" */
  time: string;
  spot: number;
  strikes: { strike: number; CE: ChainLeg | null; PE: ChainLeg | null }[];
}
interface RawChain { records?: { timestamp?: string; underlyingValue?: number; data?: { strikePrice: number; CE?: RawLeg; PE?: RawLeg }[] } }

/**
 * Kept between calls while the server instance stays warm, so most minutes skip the page load:
 * cookies for a few minutes, the expiry list for the IST day.
 */
const COOKIE_TTL_MS = 4 * 60_000;
let sharedCookies: { value: string; at: number } | null = null;
let sharedExpiries: { day: string; list: string[] } | null = null;
const istDay = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);

async function freshSession(): Promise<string> {
  const value = await session();
  sharedCookies = { value, at: Date.now() };
  return value;
}

export class NseClient {
  private async get<T>(path: string): Promise<T> {
    const cached = sharedCookies && Date.now() - sharedCookies.at < COOKIE_TTL_MS ? sharedCookies.value : null;
    const cookies = cached ?? (await freshSession());
    try {
      return await api<T>(path, cookies);
    } catch (e) {
      if (!cached) throw e;
      return api<T>(path, await freshSession()); // cookies may have expired early: retry once with fresh ones
    }
  }

  /** Listed NIFTY expiries, YYYY-MM-DD (already moved for holidays by NSE). */
  async expiries(): Promise<string[]> {
    const day = istDay();
    if (sharedExpiries?.day === day) return sharedExpiries.list;
    const j = await this.get<{ expiryDates?: string[] }>("/api/option-chain-contract-info?symbol=NIFTY");
    if (!j.expiryDates?.length) throw new Error("NSE returned no NIFTY expiries");
    const list = j.expiryDates.map(nseDate);
    sharedExpiries = { day, list };
    return list;
  }

  /**
   * The day's trades of one option (a price about every 10 seconds), from NSE's intraday chart.
   * NSE writes IST clock time as if it were UTC. Only trades dated `date` (YYYY-MM-DD) are kept.
   */
  async ticks(expiry: string, side: OptionSide, strike: number, date: string): Promise<Tick[]> {
    const [y, m, d] = expiry.split("-");
    const j = await this.get<{ grapthData?: [number, number][] }>(`/api/chart-databyindex?index=OPTIDXNIFTY${d}-${m}-${y}${side}${strike.toFixed(2)}`);
    const out: Tick[] = [];
    for (const [ms, price] of j.grapthData ?? []) {
      const iso = new Date(ms).toISOString();
      if (iso.slice(0, 10) === date && price > 0) out.push({ time: iso.slice(11, 19), price });
    }
    return out;
  }

  /** Stocks with F&O on NSE (about 220 symbols). */
  async foStocks(): Promise<string[]> {
    const list = await this.get<string[]>("/api/master-quote");
    if (!Array.isArray(list) || !list.length) throw new Error("NSE returned no F&O stock list");
    return list;
  }

  /** Listed option expiries of any F&O stock or index, YYYY-MM-DD. */
  async expiriesOf(symbol: string): Promise<string[]> {
    const j = await this.get<{ expiryDates?: string[] }>(`/api/option-chain-contract-info?symbol=${encodeURIComponent(symbol)}`);
    return (j.expiryDates ?? []).map(nseDate);
  }

  /** Open interest per strike (contracts) of a stock or index for one expiry, with the price and NSE's time. */
  async oiChain(symbol: string, type: "Indices" | "Equity", expiry: string): Promise<{ spot: number; date: string; time: string; strikes: OiStrike[] }> {
    const j = await this.get<RawChain>(`/api/option-chain-v3?type=${type}&symbol=${encodeURIComponent(symbol)}&expiry=${toNse(expiry)}`);
    const r = j.records;
    if (!r?.timestamp || !r.data?.length) throw new Error(`NSE returned an empty ${symbol} chain for ${expiry}`);
    const [d, t] = r.timestamp.split(" ");
    const strikes = r.data.map((x) => ({ strike: x.strikePrice, ceOi: x.CE?.openInterest ?? 0, peOi: x.PE?.openInterest ?? 0 }));
    return { spot: r.underlyingValue ?? 0, date: nseDate(d), time: t.slice(0, 5), strikes };
  }

  /**
   * A stock's full chain for one expiry: OI, OI change since yesterday, last price, volume, best bid and ask per
   * strike, with the stock price and NSE's time ("HH:MM:SS").
   */
  async stockChain(symbol: string, expiry: string): Promise<StockChain> {
    const j = await this.get<RawChain>(`/api/option-chain-v3?type=Equity&symbol=${encodeURIComponent(symbol)}&expiry=${toNse(expiry)}`);
    const r = j.records;
    if (!r?.timestamp || !r.data?.length) throw new Error(`NSE returned an empty ${symbol} chain for ${expiry}`);
    const [d, t] = r.timestamp.split(" ");
    const leg = (x?: RawLeg): ChainLeg | null =>
      x?.strikePrice || x?.identifier
        ? { oi: x.openInterest ?? 0, oiChange: x.changeinOpenInterest ?? 0, ltp: x.lastPrice ?? 0, volume: x.totalTradedVolume ?? 0, bid: x.buyPrice1 ?? 0, ask: x.sellPrice1 ?? 0 }
        : null;
    return {
      date: nseDate(d), time: t, spot: r.underlyingValue ?? 0,
      strikes: r.data.map((x) => ({ strike: x.strikePrice, CE: leg(x.CE), PE: leg(x.PE) })),
    };
  }

  /** NIFTY 50 now and its previous close (NSE's official close of the last trading day). */
  async nifty(): Promise<{ last: number; previousClose: number }> {
    const j = await this.get<{ data?: { index: string; last: number; previousClose: number }[] }>("/api/allIndices");
    const n = j.data?.find((d) => d.index === "NIFTY 50");
    if (!n?.previousClose) throw new Error("NSE returned no NIFTY 50 previous close");
    return { last: n.last, previousClose: n.previousClose };
  }

  async chain(expiry: string): Promise<ChainSnapshot> {
    const j = await this.get<RawChain>(`/api/option-chain-v3?type=Indices&symbol=NIFTY&expiry=${toNse(expiry)}`);
    const r = j.records;
    if (!r?.timestamp || !r.data?.length) throw new Error(`NSE returned an empty NIFTY chain for ${expiry}`);
    const [d, t] = r.timestamp.split(" "); // "07-Dec-2026 15:24:55"
    const quotes: ChainSnapshot["quotes"] = { CE: [], PE: [] };
    for (const row of r.data) {
      for (const side of ["CE", "PE"] as const) {
        const leg = row[side];
        if (leg?.lastPrice && leg.lastPrice > 0 && (leg.totalTradedVolume ?? 0) > 0) quotes[side].push({ strike: row.strikePrice, price: leg.lastPrice });
      }
    }
    return { date: nseDate(d), time: t.slice(0, 5), spot: r.underlyingValue ?? 0, expiry, quotes };
  }
}
