import "server-only";
import { deflateSync, gzipSync, inflateSync } from "node:zlib";
import { and, asc, count, eq, gt, inArray, lte, sql } from "drizzle-orm";
import { db } from "@/db";
import { appState, oiSnapshot, oiTrap } from "@/db/schema";
import { nearestExpiry } from "@/engine/max-oi";
import {
  buyFill, currentSlot, pickStrike, exitReason, hhmm, inWindow, isSignal, OI_TRAP_RULES, prunableDays, sellFill, sideOf, trapBase, trapPnl,
  type TrapBase, type TrapDirection,
} from "@/engine/oi-trap";
import { addDays, istNow, mapLimit } from "./candles";
import { money } from "./format";
import { equityCloses, foBhavcopy } from "./nse-bhavcopy";
import { NseClient, type ChainLeg, type StockChain } from "./nse-options";
import { ensureBucket, getFile, putFile, storageConfigured } from "./supabase-storage";
import { sendTelegram } from "./telegram";

/**
 * OI trap paper trading and intraday OI collection on F&O stocks (rules: src/engine/oi-trap.ts), run by the same
 * minute checks as the NIFTY paper trades (api/cron/options). Each check:
 *  1. at each 15-minute candle close (9:30 … 15:30, within 10 minutes), saves every F&O stock's option chain
 *     (oi_snapshot) and, in the 15th → expiry window, opens paper trades on signals,
 *  2. checks open trades against the exits (50% stop, 35% trailing after +50%, day 3 at 3:25 PM, expiry day 3:15 PM).
 * The day's levels come from yesterday's bhavcopy, kept in app_state for the day.
 */

const R = OI_TRAP_RULES;
const SLOT_KEY = "oi-trap:slot";
const baseKey = (date: string) => `oi-trap:base:${date}`;
type Row = typeof oiTrap.$inferSelect;

export interface DayBase {
  date: string;
  /** The trading day the levels come from */
  prevDate: string;
  expiry: string;
  stocks: Record<string, TrapBase & { lot: number }>;
}

export interface OiTrapResult {
  ok: boolean;
  skipped?: string;
  actions: string[];
  error?: string;
}

const rs = (n: number) => money(n, "INR", 2);
const signed = (n: number) => `${n >= 0 ? "+" : "−"}${money(Math.abs(n), "INR")}`;
const fmtDay = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
const minutesOf = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

async function getState<T>(key: string): Promise<T | null> {
  const [row] = await db!.select().from(appState).where(eq(appState.key, key));
  return (row?.value as T | undefined) ?? null;
}
async function setState(key: string, value: unknown) {
  await db!.insert(appState).values({ key, value, updatedAt: new Date() })
    .onConflictDoUpdate({ target: appState.key, set: { value, updatedAt: new Date() } });
}

/** Today's levels for every F&O stock, from the last trading day's bhavcopy (built once a day). */
export async function dayBase(nse: NseClient, today: string): Promise<DayBase> {
  const cached = await getState<DayBase>(baseKey(today));
  if (cached) return cached;
  const expiry = nearestExpiry(await nse.expiriesOf("RELIANCE"), today);
  if (!expiry) throw new Error("NSE listed no stock option expiry");
  for (let i = 1; i <= 10; i++) {
    const d = addDays(today, -i);
    const wd = new Date(`${d}T00:00:00Z`).getUTCDay();
    if (wd === 0 || wd === 6) continue;
    const bhav = await foBhavcopy(d);
    if (!bhav) continue;
    // Official closes (as in the research); the F&O file's underlying price stands in if that file is missing.
    const closes = await equityCloses(d).catch(() => null);
    const stocks: DayBase["stocks"] = {};
    for (const [sym, s] of Object.entries(bhav)) {
      const strikes = s.expiries[expiry];
      const close = closes?.[sym] ?? s.close;
      if (strikes?.length && close > 0) stocks[sym] = { ...trapBase(strikes, close), lot: s.lots[expiry] ?? 0 };
    }
    const base: DayBase = { date: today, prevDate: d, expiry, stocks };
    await setState(baseKey(today), base);
    return base;
  }
  throw new Error("no NSE F&O bhavcopy in the last 10 days");
}

/** Snapshot rows, deflate-compressed JSON: [strike, ceOi, ceOiChange, ceLtp, ceVolume, ceBid, ceAsk, peOi, peOiChange, peLtp, peVolume, peBid, peAsk] */
function compact(c: StockChain): Buffer {
  const leg = (l: ChainLeg | null) => (l ? [l.oi, l.oiChange, l.ltp, l.volume, l.bid, l.ask] : [0, 0, 0, 0, 0, 0]);
  const rows = c.strikes
    .filter((s) => c.spot > 0 && Math.abs(s.strike - c.spot) <= c.spot * R.snapshotBand)
    .map((s) => [s.strike, ...leg(s.CE), ...leg(s.PE)]);
  return deflateSync(JSON.stringify(rows), { level: 9 });
}

/** A saved snapshot's strikes, for research: one array per strike (see `compact`). */
export const readSnapshot = (strikes: Buffer): number[][] => JSON.parse(inflateSync(strikes).toString("utf8"));

/** Snapshots stop (paper trading goes on) above this database size, so a free 0.5 GB database never fills up. */
export const DB_LIMIT_MB = 400;
const FULL_KEY = "oi-trap:db-full-warned";

async function databaseMb(): Promise<number> {
  const [r] = await db!.execute<{ bytes: string }>(sql`select pg_database_size(current_database())::text as bytes`);
  return Number(r.bytes) / 1e6;
}

const legOf = (c: StockChain | undefined, strike: number, side: "CE" | "PE") => c?.strikes.find((s) => s.strike === strike)?.[side] ?? null;

/** `opts.now` is for tests only; the route always uses the real time. */
export async function oiTrapTick(opts: { now?: { date: string; minutes: number } } = {}): Promise<OiTrapResult> {
  if (!db) return { ok: false, skipped: "no database", actions: [] };
  const now = opts.now ?? istNow();
  const weekday = new Date(`${now.date}T00:00:00Z`).getUTCDay();
  if (weekday === 0 || weekday === 6) return { ok: true, skipped: "weekend", actions: [] };
  const time = hhmm(now.minutes);
  if (time < "09:15" || time > "15:45") return { ok: true, skipped: "market closed", actions: [] };

  const open = await db.select().from(oiTrap).where(eq(oiTrap.status, "open"));
  const slot = currentSlot(now.minutes);
  const done = await getState<{ date: string; slot: string }>(SLOT_KEY);
  const snapDue = slot != null && !(done?.date === now.date && done.slot >= slot);
  if (!snapDue && !open.length) return { ok: true, skipped: "nothing to do", actions: [] };

  const nse = new NseClient();
  const chains = new Map<string, StockChain>();
  const actions: string[] = [];
  const msgs: string[] = [];
  const fresh = (c: StockChain) => c.date === now.date && (!!opts.now || Math.abs(now.minutes - minutesOf(c.time)) <= 6);

  // 1. Snapshot every F&O stock at the candle close; look for signals.
  if (snapDue && slot) {
    const base = await dayBase(nse, now.date);
    const symbols = Object.keys(base.stocks).sort();
    const probe = await nse.stockChain(symbols.includes("RELIANCE") ? "RELIANCE" : symbols[0], base.expiry);
    if (!fresh(probe)) return { ok: true, skipped: `market closed (NSE data from ${probe.date} ${probe.time})`, actions };
    const failed: string[] = [];
    await mapLimit(symbols, 6, async (sym) => {
      try {
        chains.set(sym, await nse.stockChain(sym, base.expiry));
      } catch {
        failed.push(sym);
      }
    });
    const rows = [...chains].filter(([, c]) => c.date === now.date)
      .map(([symbol, c]) => ({ date: now.date, slot, symbol, expiry: base.expiry, nseTime: c.time, spot: c.spot, strikes: compact(c) }));
    const mb = await databaseMb();
    if (mb < DB_LIMIT_MB) {
      for (let i = 0; i < rows.length; i += 50) await db.insert(oiSnapshot).values(rows.slice(i, i + 50)).onConflictDoNothing();
      actions.push(`snapshot ${slot}: ${rows.length} stocks${failed.length ? `, ${failed.length} failed` : ""}`);
    } else {
      actions.push(`snapshot ${slot} not saved: database ${Math.round(mb)} MB (limit ${DB_LIMIT_MB} MB)`);
      if ((await getState<string>(FULL_KEY)) !== now.date) {
        await setState(FULL_KEY, now.date);
        msgs.push(`⚠️ <b>OI trap</b>: the database is ${Math.round(mb)} MB, so the 15-minute OI snapshots have stopped (limit ${DB_LIMIT_MB} MB of the free 0.5 GB). Paper trades go on. Export or delete old snapshots to restart.`);
      }
    }
    await setState(SLOT_KEY, { date: now.date, slot });

    if (inWindow(now.date, base.expiry) && slot <= R.lastEntrySlot) {
      // A stock + side that closed a trade today waits for a fresh signal on a later day (one open trade each: index).
      const closedToday = new Set(
        (await db.select({ symbol: oiTrap.symbol, side: oiTrap.side }).from(oiTrap).where(eq(oiTrap.exitDate, now.date))).map((r) => `${r.symbol} ${r.side}`),
      );
      for (const [sym, b] of Object.entries(base.stocks)) {
        const c = chains.get(sym);
        if (!c || !(b.watchCall || b.watchPut)) continue;
        for (const dir of ["bull", "bear"] as TrapDirection[]) {
          const lvl = dir === "bull" ? b.call : b.put;
          const side = sideOf(dir);
          if (closedToday.has(`${sym} ${side}`) || !lvl || !isSignal(dir, b, c.spot, legOf(c, lvl.strike, side)?.oi ?? null)) continue;
          const fills = new Map(c.strikes.filter((s) => (s[side]?.ltp ?? 0) > 0 || (s[side]?.ask ?? 0) > 0).map((s) => [s.strike, buyFill(s[side])] as const));
          const pick = pickStrike(fills, c.spot, side, b.lot);
          if (!pick) continue;
          const k = pick.strike, fill = pick.fill, q = legOf(c, k, side);
          const inserted = await db.insert(oiTrap).values({
            symbol: sym, direction: dir, side, expiry: base.expiry, prevClose: b.prevClose, level: lvl.strike, levelOiPrev: lvl.oi,
            levelOiNow: legOf(c, lvl.strike, side)!.oi, signalDate: now.date, signalSlot: slot, spot: c.spot, strike: k, qty: b.lot,
            entry: fill, entryLtp: q!.ltp, status: "open", peak: q!.ltp || fill, peakDate: now.date, lastPrice: q!.ltp, lastCheck: new Date(),
          }).onConflictDoNothing().returning({ id: oiTrap.id });
          if (!inserted.length) continue;
          const drop = Math.round((1 - legOf(c, lvl.strike, side)!.oi / lvl.oi) * 100);
          actions.push(`opened ${sym} ${k} ${side}`);
          msgs.push([
            `🪤 <b>OI trap · ${sym}</b> (paper) · ${slot} candle closed at ${rs(c.spot)} ${dir === "bull" ? "above the max Call OI" : "below the max Put OI"} strike ${lvl.strike}`,
            `  ${side} OI at ${lvl.strike} down ${drop}% since yesterday (${lvl.oi.toLocaleString("en-IN")} → ${legOf(c, lvl.strike, side)!.oi.toLocaleString("en-IN")} contracts).`,
            `  BUY <b>${sym} ${k} ${side}</b> ${fmtDay(base.expiry)} at ${rs(fill)} × ${b.lot} = ${money(fill * b.lot, "INR")}.`,
            `  Stop ${rs(fill * R.stopMult)}. Above ${rs(fill * R.trailFrom)}, out on a ${Math.round((1 - R.trailKeep) * 100)}% fall from the highest. Out at 3:25 PM on the ${R.holdDays}rd trading day, profit or loss. No target; out by 3:15 PM on expiry day.`,
          ].join("\n"));
        }
      }
    }
  }

  // 2. Open trades: exits, up to 3:25 PM only (user's rule; NSE also prints prices after the 3:30 PM close).
  if (open.length && time <= R.lastExitAt) {
    const since = open.reduce((m, r) => (r.signalDate < m ? r.signalDate : m), now.date);
    const days = await db.selectDistinct({ date: oiSnapshot.date }).from(oiSnapshot).where(and(gt(oiSnapshot.date, since), lte(oiSnapshot.date, now.date)));
    const tradingDays = days.map((d) => d.date);
    for (const r of open) {
      try {
        const c = chains.get(r.symbol) ?? (await nse.stockChain(r.symbol, r.expiry));
        chains.set(r.symbol, c);
        if (!fresh(c)) continue;
        const q = legOf(c, r.strike, r.side as "CE" | "PE");
        if (!q || q.ltp <= 0) continue;
        // Trading days after the entry day up to today (today counts: NSE's data is from today, so the market is open).
        const daysHeld = tradingDays.filter((d) => d > r.signalDate && d < now.date).length + (now.date > r.signalDate ? 1 : 0);
        const peak = Math.max(r.peak ?? 0, q.ltp);
        const reason = exitReason({ entry: r.entry, expiry: r.expiry, peak }, { date: now.date, time, price: q.ltp, daysHeld });
        if (!reason) {
          await db.update(oiTrap).set({ lastPrice: q.ltp, lastCheck: new Date(), peak, ...(peak > (r.peak ?? 0) && { peakDate: now.date }) }).where(eq(oiTrap.id, r.id));
          continue;
        }
        const exit = sellFill(q);
        const pnl = trapPnl(r.qty, r.entry, exit);
        const closed = await db.update(oiTrap)
          .set({ status: "closed", exitDate: now.date, exitTime: time, exitPrice: exit, exitReason: reason, pnl, lastPrice: q.ltp, lastCheck: new Date(), peak })
          .where(and(eq(oiTrap.id, r.id), eq(oiTrap.status, "open"))).returning({ id: oiTrap.id });
        if (!closed.length) continue;
        actions.push(`closed ${r.symbol} ${r.side} (${reason})`);
        msgs.push(closeLine(r, exit, pnl, reason, peak));
      } catch (e) {
        actions.push(`${r.symbol}: ${(e as Error).message}`);
      }
    }
  }

  let error: string | undefined;
  if (msgs.length) {
    try {
      await sendTelegram(msgs.join("\n\n"));
    } catch (e) {
      error = (e as Error).message;
    }
  }
  return { ok: !error, actions, error };
}

const REASON = {
  stop: "50% stop loss", trail: "35% fall from the highest (after +50%)", time: "3rd trading day 3:25 PM",
  expiry: "expiry day 3:15 PM", "no-momentum": "no momentum by day 2",
} as const;

function closeLine(r: Row, exit: number, pnl: number, reason: keyof typeof REASON, peak: number) {
  return [
    `${pnl >= 0 ? "✅" : "🔻"} <b>OI trap · ${r.symbol} ${r.strike} ${r.side}</b> (paper) · ${REASON[reason]}`,
    `  Sold at ${rs(exit)} (bought ${rs(r.entry)} on ${fmtDay(r.signalDate)}; highest seen ${rs(peak)}) × ${r.qty} → <b>${signed(pnl)}</b> after charges.`,
  ].join("\n");
}

/** For the Options page: trades, today's watch list and how much data has been collected. */
export async function oiTrapReport() {
  if (!db) return null;
  const today = istNow().date;
  const trades = await db.select().from(oiTrap);
  const dbDays = (await db.selectDistinct({ date: oiSnapshot.date }).from(oiSnapshot)).map((d) => d.date);
  const archive = (await getState<ArchiveIndex>(ARCHIVE_KEY)) ?? {};
  const allDays = [...new Set([...dbDays, ...Object.keys(archive)])].sort();
  const [{ todayRows }] = await db.select({ todayRows: count() }).from(oiSnapshot).where(eq(oiSnapshot.date, today));
  const slot = await getState<{ date: string; slot: string }>(SLOT_KEY);
  const base = await getState<DayBase>(baseKey(today));
  const watch = base
    ? Object.entries(base.stocks).filter(([, b]) => b.watchCall || b.watchPut).map(([symbol, b]) => ({ symbol, ...b })).sort((a, b) => a.symbol.localeCompare(b.symbol))
    : null;
  return {
    today, trades, rules: R,
    collection: {
      days: allDays.length, firstDate: allDays[0] ?? null, todaySnapshots: todayRows, lastSlot: slot?.date === today ? slot.slot : null,
      archivedDays: Object.keys(archive).length, archivedMb: Object.values(archive).reduce((t, a) => t + a.bytes, 0) / 1e6, inDatabaseDays: dbDays.length,
    },
    base: base && { prevDate: base.prevDate, expiry: base.expiry, stocks: Object.keys(base.stocks).length, window: inWindow(today, base.expiry) },
    watch,
  };
}

/**
 * Evening job (api/cron/oi-archive): every finished day's snapshots go to Supabase Storage as one file
 * (oi-snapshots/YYYY/YYYY-MM-DD.json.gz), checked by downloading it again. Only then, and only for days older than
 * the last ARCHIVE_KEEP_DAYS (and older than every open trade), are they deleted from the database.
 * File: gzip JSON { date, columns, strikeColumns, rows: [slot, symbol, expiry, nseTime, spot, strikes[][]][] }.
 */
export const ARCHIVE_BUCKET = process.env.OI_ARCHIVE_BUCKET ?? "oi-snapshots";
export const ARCHIVE_KEEP_DAYS = 10;
/** Archiving stops below the free 1 GB of file storage (snapshots then stay in the database, up to DB_LIMIT_MB). */
export const STORAGE_LIMIT_MB = 900;
const ARCHIVE_KEY = "oi-trap:archive";
const STORAGE_FULL_KEY = "oi-trap:storage-full-warned";
type ArchiveIndex = Record<string, { path: string; rows: number; bytes: number }>;

export async function oiArchive(): Promise<OiTrapResult> {
  if (!db) return { ok: false, skipped: "no database", actions: [] };
  if (!storageConfigured()) return { ok: false, skipped: "Supabase Storage not configured", actions: [] };
  const today = istNow().date;
  const actions: string[] = [];
  const index = (await getState<ArchiveIndex>(ARCHIVE_KEY)) ?? {};
  const days = (await db.selectDistinct({ date: oiSnapshot.date }).from(oiSnapshot).orderBy(asc(oiSnapshot.date))).map((d) => d.date);
  const counts = new Map(
    (await db.select({ date: oiSnapshot.date, n: count() }).from(oiSnapshot).groupBy(oiSnapshot.date)).map((r) => [r.date, Number(r.n)]),
  );
  // A day whose rows changed after it was saved (should not happen) is saved again.
  const todo = days.filter((d) => d < today && index[d]?.rows !== counts.get(d)).slice(0, 15);
  let error: string | undefined;
  if (todo.length) await ensureBucket(ARCHIVE_BUCKET);
  for (const d of todo) {
    const usedMb = Object.values(index).reduce((t, a) => t + a.bytes, 0) / 1e6;
    if (usedMb >= STORAGE_LIMIT_MB) {
      actions.push(`storage ${Math.round(usedMb)} MB: archiving stopped (limit ${STORAGE_LIMIT_MB} MB)`);
      if ((await getState<string>(STORAGE_FULL_KEY)) !== today) {
        await setState(STORAGE_FULL_KEY, today);
        await sendTelegram(`⚠️ <b>OI trap</b>: file storage holds ${Math.round(usedMb)} MB of OI snapshots (limit ${STORAGE_LIMIT_MB} MB of the free 1 GB), so archiving has stopped. New snapshots stay in the database until it reaches ${DB_LIMIT_MB} MB.`).catch(() => {});
      }
      break;
    }
    try {
      const rows = await db.select().from(oiSnapshot).where(eq(oiSnapshot.date, d)).orderBy(asc(oiSnapshot.slot), asc(oiSnapshot.symbol));
      const file = gzipSync(JSON.stringify({
        date: d,
        columns: ["slot", "symbol", "expiry", "nseTime", "spot", "strikes"],
        strikeColumns: ["strike", "ceOi", "ceOiChange", "ceLtp", "ceVolume", "ceBid", "ceAsk", "peOi", "peOiChange", "peLtp", "peVolume", "peBid", "peAsk"],
        rows: rows.map((r) => [r.slot, r.symbol, r.expiry, r.nseTime, r.spot, readSnapshot(r.strikes)]),
      }), { level: 9 });
      const path = `${d.slice(0, 4)}/${d}.json.gz`;
      await putFile(ARCHIVE_BUCKET, path, file, "application/gzip");
      if (!(await getFile(ARCHIVE_BUCKET, path)).equals(file)) throw new Error(`${path}: the stored file differs from the upload`);
      index[d] = { path, rows: rows.length, bytes: file.length };
      await setState(ARCHIVE_KEY, index);
      actions.push(`saved ${path}: ${rows.length} rows, ${(file.length / 1e6).toFixed(2)} MB`);
    } catch (e) {
      error = `${d}: ${(e as Error).message}`;
      break;
    }
  }

  const [firstOpen] = await db.select({ d: oiTrap.signalDate }).from(oiTrap).where(eq(oiTrap.status, "open")).orderBy(asc(oiTrap.signalDate)).limit(1);
  const prune = prunableDays(days, (d) => index[d]?.rows === counts.get(d), ARCHIVE_KEEP_DAYS, firstOpen?.d ?? null);
  if (prune.length) {
    await db.delete(oiSnapshot).where(inArray(oiSnapshot.date, prune));
    actions.push(`removed from the database: ${prune.join(", ")}`);
  }
  return { ok: !error, actions, error };
}
