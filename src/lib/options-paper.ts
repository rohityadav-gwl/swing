import "server-only";
import { and, eq, inArray, isNotNull } from "drizzle-orm";
import { db } from "@/db";
import { optionPaper } from "@/db/schema";
import {
  entryLevels, entryStep, exitFill, OPTION_RULES, paperPnl, pickExpiry, pickReference, stopFor, type OptionSide,
} from "@/engine/options-momentum";
import { istNow } from "./candles";
import { money } from "./format";
import { NseClient, type ChainSnapshot } from "./nse-options";
import { sendTelegram } from "./telegram";

/**
 * Live paper trading of the NIFTY options momentum rules (src/engine/options-momentum.ts).
 * Called every minute from 9:15 to 15:30 IST on weekdays (cron-job.org → api/cron/options). Each call:
 *  1. exits open paper trades (50% stop loss, or 9:25 AM on the next trading day),
 *  2. moves the day's waiting entry orders (trigger at +50%, fill within the limit),
 *  3. at 9:20 picks the day's CE and PE reference options.
 * Prices are NSE's last traded price at each check, so moves between two checks are not seen.
 */

const R = OPTION_RULES;
type Row = typeof optionPaper.$inferSelect;

const hhmm = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
const rs = (n: number) => money(n, "INR", 2);
const signed = (n: number) => `${n >= 0 ? "+" : "−"}${money(Math.abs(n), "INR")}`;
const fmtExpiry = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
const label = (r: Pick<Row, "expiry" | "strike" | "side">) => `NIFTY ${fmtExpiry(r.expiry)} ${r.strike} ${r.side}`;

export interface TickResult {
  ok: boolean;
  skipped?: string;
  actions: string[];
  error?: string;
}

/** Snapshots per expiry for this tick (one NSE call each). */
class Chains {
  private cache = new Map<string, Promise<ChainSnapshot>>();
  constructor(private nse: NseClient) {}
  get(expiry: string) {
    if (!this.cache.has(expiry)) this.cache.set(expiry, this.nse.chain(expiry));
    return this.cache.get(expiry)!;
  }
}

const priceOf = (snap: ChainSnapshot, side: OptionSide, strike: number) => snap.quotes[side].find((q) => q.strike === strike)?.price ?? null;

/** `opts.now` (IST date + minutes since midnight) is for tests only; the route always uses the real time. */
export async function optionsTick(opts: { now?: { date: string; minutes: number } } = {}): Promise<TickResult> {
  if (!db) return { ok: false, skipped: "no database", actions: [] };
  const now = opts.now ?? istNow();
  const weekday = new Date(`${now.date}T00:00:00Z`).getUTCDay();
  if (weekday === 0 || weekday === 6) return { ok: true, skipped: "weekend", actions: [] };
  const time = hhmm(now.minutes);
  if (time < "09:15" || time > "15:35") return { ok: true, skipped: "outside market hours", actions: [] };

  // Only call NSE when there is something to do: picking at 9:20, or a waiting order / open trade to watch.
  // On most days that ends by midday, and later minutes cost nothing.
  const open = await db.select().from(optionPaper).where(inArray(optionPaper.status, ["watching", "triggered", "filled"]));
  const selecting = time >= R.selectAt && time < R.selectUntil
    && !(await db.select({ id: optionPaper.id }).from(optionPaper).where(eq(optionPaper.tradeDate, now.date)).limit(1)).length;
  if (!open.length && !selecting) return { ok: true, skipped: "nothing to watch", actions: [] };

  const nse = new NseClient();
  const chains = new Chains(nse);
  const expiries = selecting ? await nse.expiries() : [];
  const todayExpiry = selecting ? pickExpiry(expiries, now.date) : null;

  // Market open today? NSE's snapshot must be from today and recent (a holiday serves the last day's data).
  const probe = await chains.get(todayExpiry ?? open[0]?.expiry ?? expiries[0]);
  const [h, m] = probe.time.split(":").map(Number);
  if (probe.date !== now.date || (!opts.now && now.minutes - (h * 60 + m) > 5)) return { ok: true, skipped: `market closed (NSE data from ${probe.date} ${probe.time})`, actions: [] };

  const actions: string[] = [];
  const msgs: string[] = [];

  for (const row of open) {
    const snap = await chains.get(row.expiry).catch(() => null);
    const price = snap && row.strike != null ? priceOf(snap, row.side as OptionSide, row.strike) : null;

    // 1. Open paper trades: stop loss, or the 9:25 AM exit on a later trading day.
    if (row.status === "filled") {
      if (price == null) continue; // no trade in that strike this minute
      const nextDay = row.tradeDate < now.date;
      const reason = price <= row.stopLoss! ? "stop" : nextDay && time >= R.exitAt ? "time" : null;
      if (!reason) {
        await db.update(optionPaper).set({ lastPrice: price, lastCheck: new Date() }).where(eq(optionPaper.id, row.id));
        continue;
      }
      const exit = exitFill(price);
      const pnl = paperPnl(row.qty, row.fill!, exit);
      const done = await db.update(optionPaper)
        .set({ status: "closed", exitDate: now.date, exitTime: time, exitPrice: exit, exitReason: reason, pnl, lastPrice: price, lastCheck: new Date() })
        .where(and(eq(optionPaper.id, row.id), eq(optionPaper.status, "filled"))).returning({ id: optionPaper.id });
      if (!done.length) continue;
      actions.push(`${row.side} closed (${reason})`);
      msgs.push(reason === "stop"
        ? `🔴 <b>Paper stop loss hit</b>: ${label(row)} at ${rs(price)} (SL ${rs(row.stopLoss!)}). Sold ${rs(exit)} → <b>${signed(pnl)}</b> after charges.`
        : `⏰ <b>9:25 exit</b>: ${label(row)} sold ${rs(exit)} (bought ${rs(row.fill!)}) → <b>${signed(pnl)}</b> after charges.`);
      continue;
    }

    // 2. Waiting entry orders: DAY validity.
    if (row.tradeDate < now.date || time >= R.dayEnd) {
      await db.update(optionPaper).set({ status: "no-fill", lastCheck: new Date() }).where(eq(optionPaper.id, row.id));
      actions.push(`${row.side} no-fill`);
      continue;
    }
    if (price == null) continue;
    const step = entryStep(row.status === "triggered", price, { trigger: row.trigger!, limit: row.limit! });
    if (step.fill != null) {
      const stop = stopFor(step.fill);
      const done = await db.update(optionPaper)
        .set({ status: "filled", fill: step.fill, fillTime: time, stopLoss: stop, lastPrice: price, lastCheck: new Date() })
        .where(and(eq(optionPaper.id, row.id), inArray(optionPaper.status, ["watching", "triggered"]))).returning({ id: optionPaper.id });
      if (!done.length) continue;
      actions.push(`${row.side} filled`);
      msgs.push([
        `🟢 <b>Paper BUY</b> ${label(row)} at <b>${rs(step.fill)}</b> (${time}, market ${rs(price)} + ${R.slippagePct}% slippage)`,
        `  Base ${rs(row.base!)} → trigger ${rs(row.trigger!)}. SL-M at <b>${rs(stop)}</b> (50% of the buy). Exit next trading day 9:25 AM.`,
      ].join("\n"));
    } else {
      await db.update(optionPaper)
        .set({ status: step.triggered ? "triggered" : row.status, lastPrice: price, lastCheck: new Date() })
        .where(eq(optionPaper.id, row.id));
    }
  }

  // 3. 9:20 AM: the day's reference options.
  if (selecting && todayExpiry) {
    const snap = await chains.get(todayExpiry);
    const lines: string[] = [];
    for (const side of ["CE", "PE"] as const) {
      const ref = pickReference(snap.quotes[side]);
      const lv = ref ? entryLevels(ref.base) : null;
      const inserted = await db.insert(optionPaper).values({
        tradeDate: now.date, side, expiry: todayExpiry, strike: ref?.strike ?? null, base: ref?.base ?? null, baseTime: time,
        trigger: lv?.trigger ?? null, limit: lv?.limit ?? null, status: ref ? "watching" : "no-ref", qty: R.qty,
      }).onConflictDoNothing().returning({ id: optionPaper.id });
      if (!inserted.length) continue;
      actions.push(`${side} ${ref ? "selected" : "no-ref"}`);
      lines.push(ref && lv
        ? `<b>${side} ${ref.strike}</b> at ${rs(ref.base)} → BUY trigger <b>${rs(lv.trigger)}</b>, limit ${rs(lv.limit)}`
        : `<b>${side}</b>: no premium between ₹${R.minPremium} and ₹${R.maxPremium} → no ${side} trade today`);
    }
    if (lines.length) {
      msgs.push([
        `🎯 <b>NIFTY options · ${time} picks</b> (paper) · expiry ${fmtExpiry(todayExpiry)} · NIFTY ${snap.spot.toLocaleString("en-IN")}`,
        ...lines,
        `SL = 50% of the actual buy price. Exit next trading day 9:25 AM. 1 lot (${R.qty}).`,
      ].join("\n"));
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

/** Lines for the evening summary (api/cron/daily). */
export async function optionsSummary(): Promise<string[]> {
  if (!db) return [];
  const today = istNow().date;
  // DAY entry orders that never filled (e.g. the last check of the day was missed).
  await db.update(optionPaper).set({ status: "no-fill" })
    .where(and(inArray(optionPaper.status, ["watching", "triggered"]), eq(optionPaper.tradeDate, today), isNotNull(optionPaper.strike)))
    .catch(() => undefined);

  const rows = await db.select().from(optionPaper);
  const todays = rows.filter((r) => r.tradeDate === today);
  const out: string[] = [];
  for (const r of todays) {
    if (r.status === "no-ref") out.push(`${r.side}: nothing in ₹${R.minPremium}–${R.maxPremium} at 9:20, no trade.`);
    else if (r.status === "no-fill" || r.status === "watching" || r.status === "triggered") out.push(`${label(r)}: never reached the ${rs(r.trigger!)} trigger (base ${rs(r.base!)}), no trade.`);
    else if (r.status === "filled") out.push(`${label(r)}: bought ${rs(r.fill!)} at ${r.fillTime}, SL ${rs(r.stopLoss!)}. Holding to 9:25 AM next trading day (last ${rs(r.lastPrice ?? r.fill!)}).`);
    else if (r.status === "closed") out.push(`${label(r)}: ${r.exitReason === "stop" ? "stop loss" : "9:25 exit"} at ${rs(r.exitPrice!)} → ${signed(r.pnl ?? 0)}.`);
  }
  for (const r of rows.filter((x) => x.status === "filled" && x.tradeDate < today)) {
    out.push(`${label(r)} (from ${r.tradeDate}): still open, bought ${rs(r.fill!)}, SL ${rs(r.stopLoss!)}, last ${rs(r.lastPrice ?? r.fill!)}.`);
  }
  if (!todays.length) out.push("No 9:20 picks today (market closed or the minute checks are not running).");
  const closed = rows.filter((r) => r.status === "closed");
  if (closed.length) {
    const net = closed.reduce((a, r) => a + (r.pnl ?? 0), 0);
    const wins = closed.filter((r) => (r.pnl ?? 0) > 0).length;
    out.push(`Paper total: ${closed.length} trades, ${Math.round((wins / closed.length) * 100)}% winners, <b>${signed(net)}</b> after charges and slippage.`);
  }
  return out;
}
