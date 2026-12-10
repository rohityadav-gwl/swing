import "server-only";
import { and, eq, inArray, isNotNull } from "drizzle-orm";
import { db } from "@/db";
import { optionPaper } from "@/db/schema";
import {
  entryLevels, exitFill, firstStop, OPTION_RULES, paperPnl, pickExpiry, pickReference, pickReferenceAt, priceAt, replayEntry, stopFor,
  type OptionSide, type Tick,
} from "@/engine/options-momentum";
import { type CostSettings, costsLabel, momentumPnl, rawBuy, repriceMomentum, slipBuy, slipSell, slipText } from "@/engine/option-costs";
import { istNow } from "./candles";
import { money } from "./format";
import { getBeat, minutesSince, setBeat } from "./heartbeat";
import { NseClient, type ChainSnapshot } from "./nse-options";
import { getCosts } from "./option-costs";
import { sendTelegram } from "./telegram";

/**
 * Live paper trading of the NIFTY options momentum rules (src/engine/options-momentum.ts).
 * Called every minute from 9:15 to 15:30 IST on weekdays (cron-job.org → api/cron/options). Each call:
 *  1. from 9:20, picks the day's CE and PE options at NSE's 9:20:00 prices (also when the check runs late),
 *  2. replays the day's trades for waiting buy orders (trigger at +50%, fill within the limit),
 *  3. exits open paper trades at the 50% stop loss, or at the 9:25:00 price on the next trading day.
 * Prices come from NSE's intraday history (a trade about every 10 seconds), so a late or missed check changes
 * when the Telegram alert arrives, not the paper result.
 * Rows store fills at the default 0.5% slippage and the P&L at the default costs; the Telegram lines show prices and
 * P&L at the cost settings chosen on the Options page (src/engine/option-costs.ts), like the page does.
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

const OPEN = ["watching", "triggered", "filled"];
/** "HH:MM" → "HH:MM:SS" */
const sec = (t: string) => (t.length === 5 ? `${t}:00` : t);
const SELECT_AT = sec(R.selectAt);
const EXIT_AT = sec(R.exitAt);

/**
 * The option's trades today from NSE's price history (about every 10 seconds), so a late or missed check still
 * sees the exact 9:20 / 9:25 prices and every trigger or stop between checks. If the history is unavailable,
 * the current price stands in as a single trade.
 */
async function tradesOf(nse: NseClient, chains: Chains, row: Row, date: string, time: string): Promise<{ ticks: Tick[]; history: boolean }> {
  const side = row.side as OptionSide;
  const ticks = await nse.ticks(row.expiry, side, row.strike!, date).catch(() => null);
  if (ticks?.length) return { ticks, history: true };
  const snap = await chains.get(row.expiry).catch(() => null);
  const p = snap ? priceOf(snap, side, row.strike!) : null;
  return { ticks: p == null ? [] : [{ time: sec(time), price: p }], history: false };
}

/** Closes a paper trade (guarded, so two overlapping checks cannot close it twice). Returns the Telegram line. */
async function closeTrade(row: Row, price: number, date: string, at: string, reason: "stop" | "time", costs: CostSettings): Promise<string | null> {
  const exit = exitFill(price);
  const pnl = paperPnl(row.qty, row.fill!, exit);
  const done = await db!.update(optionPaper)
    .set({ status: "closed", exitDate: date, exitTime: at.slice(0, 5), exitPrice: exit, exitReason: reason, pnl, lastPrice: price, lastCheck: new Date() })
    .where(and(eq(optionPaper.id, row.id), eq(optionPaper.status, "filled"))).returning({ id: optionPaper.id });
  if (!done.length) return null;
  // The message at the chosen costs (the row keeps the defaults).
  const bought = slipBuy(rawBuy(row.fill!), costs.momentumSlippage, costs.momentumSlippageUnit);
  const sold = slipSell(price, costs.momentumSlippage, costs.momentumSlippageUnit);
  const net = momentumPnl(row.qty, bought, sold, costs);
  return reason === "stop"
    ? `🔴 <b>Paper stop loss hit</b> at ${at.slice(0, 5)}: ${label(row)} traded ${rs(price)} (SL ${rs(row.stopLoss!)}). Sold ${rs(sold)} (bought ${rs(bought)}) → <b>${signed(net)}</b> after charges.`
    : `⏰ <b>9:25 exit</b>: ${label(row)} at the 9:25:00 price ${rs(price)}, sold ${rs(sold)} (bought ${rs(bought)}) → <b>${signed(net)}</b> after charges.`;
}

/** `opts.now` (IST date + minutes since midnight) is for tests only; the route always uses the real time. */
export async function optionsTick(opts: { now?: { date: string; minutes: number } } = {}): Promise<TickResult> {
  if (!db) return { ok: false, skipped: "no database", actions: [] };
  const now = opts.now ?? istNow();
  const weekday = new Date(`${now.date}T00:00:00Z`).getUTCDay();
  if (weekday === 0 || weekday === 6) return { ok: true, skipped: "weekend", actions: [] };
  const time = hhmm(now.minutes);
  if (time < "09:15" || time > "15:35") return { ok: true, skipped: "outside market hours", actions: [] };

  // Only call NSE when there is something to do: the day's pick (from 9:20, made late if the 9:20 check was
  // missed), or a waiting order / open trade to watch. On most days that ends by midday.
  const openRows = () => db!.select().from(optionPaper).where(inArray(optionPaper.status, OPEN));
  let open = await openRows();
  const selecting = time >= R.selectAt && time < R.dayEnd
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
  const costs = await getCosts();

  // 1. The day's reference options, always at NSE's 9:20:00 prices (even when this check runs later).
  if (selecting && todayExpiry) {
    const snap = await chains.get(todayExpiry);
    const lines: string[] = [];
    for (const side of ["CE", "PE"] as const) {
      let found = 0;
      const at920 = (strike: number) => nse.ticks(todayExpiry, side, strike, now.date).then((t) => {
        if (t.length) found++;
        return priceAt(t, SELECT_AT);
      });
      let ref = await pickReferenceAt(snap.quotes[side], at920);
      // NSE's history unavailable: the current price is the 9:20 price only within the first minutes.
      if (!ref && !found && time < R.selectUntil) ref = pickReference(snap.quotes[side]);
      if (!ref && !found && time >= R.selectUntil) throw new Error(`NSE price history unavailable: cannot rebuild the ${side} 9:20 pick`);
      const lv = ref ? entryLevels(ref.base) : null;
      const inserted = await db.insert(optionPaper).values({
        tradeDate: now.date, side, expiry: todayExpiry, strike: ref?.strike ?? null, base: ref?.base ?? null, baseTime: R.selectAt,
        trigger: lv?.trigger ?? null, limit: lv?.limit ?? null, status: ref ? "watching" : "no-ref", qty: R.qty,
      }).onConflictDoNothing().returning({ id: optionPaper.id });
      if (!inserted.length) continue;
      actions.push(`${side} ${ref ? "selected" : "no-ref"}`);
      lines.push(ref && lv
        ? `<b>${side} ${ref.strike}</b> at ${rs(ref.base)} → BUY trigger <b>${rs(lv.trigger)}</b>, limit ${rs(lv.limit)}`
        : `<b>${side}</b>: no premium between ₹${R.minPremium} and ₹${R.maxPremium} at 9:20 → no ${side} trade today`);
    }
    if (lines.length) {
      msgs.push([
        `🎯 <b>NIFTY options · 9:20 picks</b> (paper) · expiry ${fmtExpiry(todayExpiry)} · NIFTY ${snap.spot.toLocaleString("en-IN")}`,
        ...lines,
        time > R.selectAt ? `<i>Sent late (check ran at ${time}); prices are NSE's 9:20:00 trades.</i>` : "",
        `SL = 50% of the actual buy price. Exit next trading day 9:25 AM. 1 lot (${R.qty}).`,
      ].filter(Boolean).join("\n"));
    }
    open = await openRows();
  }

  // 2. Waiting buy orders and open trades, replayed over the day's trades.
  for (const start of open) {
    if (start.strike == null) continue;
    let row = start;
    if (row.status !== "filled" && row.tradeDate < now.date) {
      await db.update(optionPaper).set({ status: "no-fill", lastCheck: new Date() }).where(eq(optionPaper.id, row.id));
      actions.push(`${row.side} no-fill`);
      continue;
    }
    const { ticks, history } = await tradesOf(nse, chains, row, now.date, time);
    const last = ticks.at(-1)?.price ?? row.lastPrice;

    if (row.status !== "filled") {
      // DAY stop-limit BUY: replayed from the pick, so the trigger and fill are found even between checks.
      const e = replayEntry(ticks, { trigger: row.trigger!, limit: row.limit! }, history ? sec(row.baseTime ?? R.selectAt) : "00:00:00",
        { triggered: !history && row.status === "triggered" });
      if (e.fill == null) {
        const expired = time >= R.dayEnd;
        await db.update(optionPaper)
          .set({ status: expired ? "no-fill" : e.triggered ? "triggered" : row.status, lastPrice: last, lastCheck: new Date() })
          .where(and(eq(optionPaper.id, row.id), inArray(optionPaper.status, ["watching", "triggered"])));
        if (expired) actions.push(`${row.side} no-fill`);
        continue;
      }
      const stop = stopFor(e.fill);
      const done = await db.update(optionPaper)
        .set({ status: "filled", fill: e.fill, fillTime: e.fillTime!.slice(0, 5), stopLoss: stop, lastPrice: last, lastCheck: new Date() })
        .where(and(eq(optionPaper.id, row.id), inArray(optionPaper.status, ["watching", "triggered"]))).returning({ id: optionPaper.id });
      if (!done.length) continue;
      actions.push(`${row.side} filled`);
      msgs.push([
        `🟢 <b>Paper BUY</b> ${label(row)} at <b>${rs(slipBuy(e.last!, costs.momentumSlippage, costs.momentumSlippageUnit))}</b> (${e.fillTime!.slice(0, 5)}, traded ${rs(e.last!)} + ${slipText(costs.momentumSlippage, costs.momentumSlippageUnit)} slippage)`,
        `  Base ${rs(row.base!)} → trigger ${rs(row.trigger!)}. SL-M at <b>${rs(stop)}</b> (50% of the buy). Exit next trading day 9:25 AM.`,
      ].join("\n"));
      row = { ...row, status: "filled", fill: e.fill, fillTime: e.fillTime, stopLoss: stop };
    }

    // Open trade: stop loss after the buy; from the next trading day, stop loss until 9:25, then the 9:25:00 price.
    const nextDay = row.tradeDate < now.date;
    const hit = nextDay ? firstStop(ticks, row.stopLoss!, "00:00:00", EXIT_AT) : firstStop(ticks, row.stopLoss!, sec(row.fillTime ?? "00:00"));
    let msg: string | null = null;
    if (hit) msg = await closeTrade(row, hit.price, now.date, hit.time, "stop", costs);
    else if (nextDay && time >= R.exitAt) {
      const p = priceAt(ticks, EXIT_AT) ?? ticks[0]?.price;
      if (p != null) msg = await closeTrade(row, p, now.date, history && priceAt(ticks, EXIT_AT) != null ? EXIT_AT : sec(time), "time", costs);
    } else {
      await db.update(optionPaper).set({ lastPrice: last, lastCheck: new Date() }).where(eq(optionPaper.id, row.id));
    }
    if (msg) {
      actions.push(`${row.side} closed (${hit ? "stop" : "time"})`);
      msgs.push(msg);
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

/**
 * Redo today's 9:20 pick (e.g. after a pick was made from late prices): deletes today's rows, so the next check
 * picks again at NSE's 9:20:00 prices and replays the day. Refused once a trade of today is closed.
 */
export async function resetTodayPicks(): Promise<number> {
  if (!db) return 0;
  const today = istNow().date;
  const rows = await db.select().from(optionPaper).where(eq(optionPaper.tradeDate, today));
  if (rows.some((r) => r.status === "closed")) throw new Error("a trade of today is already closed: not redoing the pick");
  return (await db.delete(optionPaper).where(eq(optionPaper.tradeDate, today)).returning({ id: optionPaper.id })).length;
}

/**
 * Called by a backup scheduler: if cron-job.org (the every-minute caller) has gone quiet during market hours,
 * warn once a day on Telegram.
 */
export async function warnIfSchedulerStopped(): Promise<boolean> {
  const now = istNow();
  const weekday = new Date(`${now.date}T00:00:00Z`).getUTCDay();
  const time = hhmm(now.minutes);
  if (weekday === 0 || weekday === 6 || time < "09:20" || time > "15:25") return false;
  const cron = await getBeat("cronjob");
  if (minutesSince(cron, now) <= 5 || cron?.warned === now.date) return false;
  await sendTelegram([
    `⚠️ <b>cron-job.org has stopped calling the app</b> (${cron?.day === now.date ? `last call ${cron.last}` : "no call today"}).`,
    "The GitHub backup is running the options checks every few minutes, so paper results stay exact, but alerts can be late.",
    "Please check the job on cron-job.org (enabled, URL, schedule, time zone Asia/Kolkata, Authorization header).",
  ].join("\n"));
  await setBeat("cronjob", { ...(cron ?? { day: "", first: "", last: "", count: 0 }), warned: now.date });
  return true;
}

/** Lines for the evening summary (api/cron/daily). */
export async function optionsSummary(): Promise<string[]> {
  if (!db) return [];
  const today = istNow().date;
  // DAY entry orders that never filled (e.g. the last check of the day was missed).
  await db.update(optionPaper).set({ status: "no-fill" })
    .where(and(inArray(optionPaper.status, ["watching", "triggered"]), eq(optionPaper.tradeDate, today), isNotNull(optionPaper.strike)))
    .catch(() => undefined);

  // Prices and P&L at the cost settings chosen on the Options page.
  const costs = await getCosts();
  const rows = (await db.select().from(optionPaper)).map((r) => repriceMomentum(r, costs));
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
  const weekday = new Date(`${today}T00:00:00Z`).getUTCDay();
  if (weekday !== 0 && weekday !== 6) {
    const [cron, gh] = await Promise.all([getBeat("cronjob"), getBeat("github")]).catch(() => [null, null]);
    out.push(cron?.day === today
      ? `Minute checks today: ${cron.count} calls from cron-job.org (${cron.first}–${cron.last})${gh?.day === today ? `, ${gh.count} from the GitHub backup` : ""}.`
      : `⚠️ cron-job.org did not call the app today${gh?.day === today ? ` (the GitHub backup called ${gh.count} times)` : ""}. Check the job on cron-job.org.`);
  }
  const closed = rows.filter((r) => r.status === "closed");
  if (closed.length) {
    const net = closed.reduce((a, r) => a + (r.pnl ?? 0), 0);
    const wins = closed.filter((r) => (r.pnl ?? 0) > 0).length;
    out.push(`Paper total: ${closed.length} trades, ${Math.round((wins / closed.length) * 100)}% winners, <b>${signed(net)}</b> after charges and slippage (${costsLabel(costs, "momentum")}).`);
  }
  return out;
}
