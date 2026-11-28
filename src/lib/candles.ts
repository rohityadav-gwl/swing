import "server-only";
import { and, asc, eq, gte, sql } from "drizzle-orm";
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

async function upsert(symbol: string, rows: Candle[]) {
  if (!db || !rows.length) return;
  for (let i = 0; i < rows.length; i += 1000) {
    const chunk = rows.slice(i, i + 1000).map((r) => ({ symbol, ...r }));
    await db
      .insert(candlesTable)
      .values(chunk)
      .onConflictDoUpdate({
        target: [candlesTable.symbol, candlesTable.date],
        set: {
          open: sql`excluded.open`,
          high: sql`excluded.high`,
          low: sql`excluded.low`,
          close: sql`excluded.close`,
          volume: sql`excluded.volume`,
        },
      });
  }
}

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
  const crypto = isCryptoSymbol(symbol);
  const maxAge = opts.maxAgeMs ?? (crypto ? CRYPTO_STALE_MS : STALE_MS);
  // Crypto: data synced on an earlier UTC day holds that day's unfinished candle, which is final now (00:00 UTC close).
  const stale = (syncedAtMs: number) =>
    crypto ? Date.now() - syncedAtMs > maxAge || new Date(syncedAtMs).toISOString().slice(0, 10) !== new Date().toISOString().slice(0, 10) : isStale(syncedAtMs, maxAge);
  if (!db) {
    let entry = memory.get(symbol);
    if (!entry || entry.firstDate > from) {
      const rows = await fetchDaily(symbol, from);
      entry = { firstDate: from, syncedAt: Date.now(), rows: mergeCandles(entry?.rows ?? [], rows) };
      memory.set(symbol, entry);
    } else if (stale(entry.syncedAt)) {
      const last = entry.rows.at(-1)?.date ?? from;
      const rows = await fetchDaily(symbol, addDays(last, -7));
      entry = { ...entry, syncedAt: Date.now(), rows: mergeCandles(entry.rows, rows) };
      memory.set(symbol, entry);
    }
    return entry.rows.filter((c) => c.date >= from);
  }

  const [sync] = await db.select().from(symbolSync).where(eq(symbolSync.symbol, symbol));
  let fetchFrom: string | null = null;
  let firstDate = sync?.firstDate ?? from;
  if (!sync || sync.firstDate > from) {
    fetchFrom = from;
    firstDate = from;
  } else if (stale(sync.syncedAt.getTime())) {
    fetchFrom = addDays(sync.lastDate, -7);
  }

  if (fetchFrom) {
    const rows = await fetchDaily(symbol, fetchFrom);
    await upsert(symbol, rows);
    const lastDate = rows.at(-1)?.date ?? sync?.lastDate ?? from;
    const values = { symbol, firstDate, lastDate: sync && sync.lastDate > lastDate ? sync.lastDate : lastDate, syncedAt: new Date() };
    await db.insert(symbolSync).values(values).onConflictDoUpdate({ target: symbolSync.symbol, set: values });
  }

  return db
    .select({
      date: candlesTable.date,
      open: candlesTable.open,
      high: candlesTable.high,
      low: candlesTable.low,
      close: candlesTable.close,
      volume: candlesTable.volume,
    })
    .from(candlesTable)
    .where(and(eq(candlesTable.symbol, symbol), gte(candlesTable.date, from)))
    .orderBy(asc(candlesTable.date));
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
