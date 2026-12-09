import "server-only";
import { and, asc, gte, inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import { candles as candlesTable, symbolSync } from "@/db/schema";
import { fetchCryptoDaily, isCryptoSymbol } from "./crypto";
import { fetchDailyCandles } from "./yahoo";
import type { Candle } from "./types";

/** Refresh recent data if the last sync is older than this. */
const STALE_MS = 2 * 60 * 60 * 1000;

const memory = new Map<string, { firstDate: string; syncedAt: number; rows: Candle[] }>();

const addDays = (d: string, n: number) => {
  const t = new Date(`${d}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
};

function mergeCandles(a: Candle[], b: Candle[]): Candle[] {
  const map = new Map(a.map((c) => [c.date, c]));
  for (const c of b) map.set(c.date, c);
  return [...map.values()].sort((x, y) => x.date.localeCompare(y.date));
}

const UPSERT_SET = {
  open: sql`excluded.open`,
  high: sql`excluded.high`,
  low: sql`excluded.low`,
  close: sql`excluded.close`,
  volume: sql`excluded.volume`,
};

/** Download daily candles from the right source: Binance data mirror for crypto, Yahoo for NSE. */
function fetchDaily(symbol: string, from: string): Promise<Candle[]> {
  return isCryptoSymbol(symbol) ? fetchCryptoDaily(symbol, from) : fetchDailyCandles(symbol, from);
}

/** Crypto trades 24/7: refresh every 30 minutes so the daily candle closing at 00:00 UTC is picked up promptly. */
const CRYPTO_STALE_MS = 30 * 60 * 1000;

/** IST time of the daily close after which today's candle is final (15:30 + a few minutes for Yahoo to settle). */
const FINAL_AFTER_MIN = 15 * 60 + 35;

/**
 * Is cached data stale? Older than `maxAgeMs`, OR downloaded before today's close while it is now after
 * the close (it would hold an unfinished candle that must not be treated as final).
 */
export function isStale(syncedAtMs: number, maxAgeMs: number, nowMs = Date.now()): boolean {
  if (nowMs - syncedAtMs > maxAgeMs) return true;
  const ist = (ms: number) => new Date(ms + 5.5 * 3600 * 1000);
  const now = ist(nowMs), synced = ist(syncedAtMs);
  const sameDay = now.toISOString().slice(0, 10) === synced.toISOString().slice(0, 10);
  const minutes = (d: Date) => d.getUTCHours() * 60 + d.getUTCMinutes();
  return sameDay && minutes(now) >= FINAL_AFTER_MIN && minutes(synced) < FINAL_AFTER_MIN;
}

/**
 * Daily candles for `symbol` from `from` (YYYY-MM-DD) to today.
 * Downloads only what's missing; refreshes the last week when stale.
 * `maxAgeMs` (default 2 h): pass ~60 s for a live pre-close scan.
 */
export async function getCandles(symbol: string, from: string, opts: { maxAgeMs?: number } = {}): Promise<Candle[]> {
  const { rows, errors } = await getCandlesMany([symbol], from, opts);
  const err = errors.get(symbol);
  if (err) throw err;
  return rows.get(symbol) ?? [];
}

/** Downloads at once from Yahoo / Binance (Yahoo handles 32 at once without throttling; 8 kept a 500-stock scan slow). */
const FETCH_CONCURRENCY = 16;
/** Symbols per candle read, and rows per insert (7 values a row, well under Postgres' 65,535 parameters). */
const READ_CHUNK = 100;
const WRITE_CHUNK = 5000;

/**
 * getCandles for many symbols at once, with a few database round trips in all instead of four per symbol:
 * one read of the sync table, parallel downloads for the stale symbols only, batched writes, chunked reads.
 * Per symbol: either its candles (`rows`) or why they could not be loaded (`errors`).
 */
export async function getCandlesMany(
  symbols: string[],
  from: string,
  opts: { maxAgeMs?: number } = {},
): Promise<{ rows: Map<string, Candle[]>; errors: Map<string, Error> }> {
  const rows = new Map<string, Candle[]>();
  const errors = new Map<string, Error>();
  const unique = [...new Set(symbols)];
  const stale = (symbol: string, syncedAtMs: number) => {
    const crypto = isCryptoSymbol(symbol);
    const maxAge = opts.maxAgeMs ?? (crypto ? CRYPTO_STALE_MS : STALE_MS);
    // Crypto: data synced on an earlier UTC day holds that day's unfinished candle, which is final now (00:00 UTC close).
    return crypto
      ? Date.now() - syncedAtMs > maxAge || new Date(syncedAtMs).toISOString().slice(0, 10) !== new Date().toISOString().slice(0, 10)
      : isStale(syncedAtMs, maxAge);
  };

  if (!db) {
    await mapLimit(unique, FETCH_CONCURRENCY, async (symbol) => {
      try {
        let entry = memory.get(symbol);
        if (!entry || entry.firstDate > from) {
          const fetched = await fetchDaily(symbol, from);
          entry = { firstDate: from, syncedAt: Date.now(), rows: mergeCandles(entry?.rows ?? [], fetched) };
          memory.set(symbol, entry);
        } else if (stale(symbol, entry.syncedAt)) {
          const last = entry.rows.at(-1)?.date ?? from;
          const fetched = await fetchDaily(symbol, addDays(last, -7));
          entry = { ...entry, syncedAt: Date.now(), rows: mergeCandles(entry.rows, fetched) };
          memory.set(symbol, entry);
        }
        rows.set(symbol, entry.rows.filter((c) => c.date >= from));
      } catch (e) {
        errors.set(symbol, e as Error);
      }
    });
    return { rows, errors };
  }
  const conn = db;

  const syncs = new Map<string, typeof symbolSync.$inferSelect>();
  for (let i = 0; i < unique.length; i += READ_CHUNK) {
    const part = await conn.select().from(symbolSync).where(inArray(symbolSync.symbol, unique.slice(i, i + READ_CHUNK)));
    for (const s of part) syncs.set(s.symbol, s);
  }

  const todo: { symbol: string; fetchFrom: string; firstDate: string }[] = [];
  for (const symbol of unique) {
    const sync = syncs.get(symbol);
    if (!sync || sync.firstDate > from) todo.push({ symbol, fetchFrom: from, firstDate: from });
    else if (stale(symbol, sync.syncedAt.getTime())) todo.push({ symbol, fetchFrom: addDays(sync.lastDate, -7), firstDate: sync.firstDate });
  }

  const downloaded: { symbol: string; firstDate: string; rows: Candle[] }[] = [];
  await mapLimit(todo, FETCH_CONCURRENCY, async (t) => {
    try {
      downloaded.push({ symbol: t.symbol, firstDate: t.firstDate, rows: await fetchDaily(t.symbol, t.fetchFrom) });
    } catch (e) {
      errors.set(t.symbol, e as Error);
    }
  });

  if (downloaded.length) {
    const all = downloaded.flatMap((d) => d.rows.map((r) => ({ symbol: d.symbol, ...r })));
    for (let i = 0; i < all.length; i += WRITE_CHUNK) {
      await conn
        .insert(candlesTable)
        .values(all.slice(i, i + WRITE_CHUNK))
        .onConflictDoUpdate({ target: [candlesTable.symbol, candlesTable.date], set: UPSERT_SET });
    }
    const now = new Date();
    const values = downloaded.map((d) => {
      const prev = syncs.get(d.symbol)?.lastDate;
      const lastDate = d.rows.at(-1)?.date ?? prev ?? from;
      return { symbol: d.symbol, firstDate: d.firstDate, lastDate: prev && prev > lastDate ? prev : lastDate, syncedAt: now };
    });
    await conn.insert(symbolSync).values(values).onConflictDoUpdate({
      target: symbolSync.symbol,
      set: { firstDate: sql`excluded.first_date`, lastDate: sql`excluded.last_date`, syncedAt: sql`excluded.synced_at` },
    });
  }

  const ok = unique.filter((s) => !errors.has(s));
  for (const s of ok) rows.set(s, []);
  for (let i = 0; i < ok.length; i += READ_CHUNK) {
    const part = await conn
      .select({
        symbol: candlesTable.symbol,
        date: candlesTable.date,
        open: candlesTable.open,
        high: candlesTable.high,
        low: candlesTable.low,
        close: candlesTable.close,
        volume: candlesTable.volume,
      })
      .from(candlesTable)
      .where(and(inArray(candlesTable.symbol, ok.slice(i, i + READ_CHUNK)), gte(candlesTable.date, from)))
      .orderBy(asc(candlesTable.symbol), asc(candlesTable.date));
    for (const { symbol, ...c } of part) rows.get(symbol)!.push(c);
  }
  return { rows, errors };
}

/** Current date and time in IST. */
export function istNow() {
  const d = new Date(Date.now() + 5.5 * 3600 * 1000);
  return { date: d.toISOString().slice(0, 10), minutes: d.getUTCHours() * 60 + d.getUTCMinutes() };
}

/**
 * Finished candles only. NSE: drop today's candle before 15:30 IST.
 * Crypto (pass the symbol): drop the current UTC day's candle, which closes at 00:00 UTC.
 */
export function completedOnly(rows: Candle[], symbol?: string): Candle[] {
  if (symbol && isCryptoSymbol(symbol)) {
    const utcToday = new Date().toISOString().slice(0, 10);
    return rows.length && rows[rows.length - 1].date === utcToday ? rows.slice(0, -1) : rows;
  }
  const { date, minutes } = istNow();
  if (rows.length && rows[rows.length - 1].date === date && minutes < 15 * 60 + 30) return rows.slice(0, -1);
  return rows;
}

/** True while today's NSE session is open or not yet final (before 15:30 IST) and `rows` ends with today. */
export function hasUnfinishedToday(rows: Candle[]): boolean {
  const { date, minutes } = istNow();
  return !!rows.length && rows[rows.length - 1].date === date && minutes < 15 * 60 + 30;
}

/** Run `fn` over items with bounded concurrency. */
export async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]);
      }
    }),
  );
  return out;
}

export { addDays };
