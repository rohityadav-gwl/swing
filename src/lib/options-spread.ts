import "server-only";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { optionSpread } from "@/db/schema";
import { pickExpiry, priceAt, type OptionSide, type Tick } from "@/engine/options-momentum";
import { closeFills, credit, direction, maxLoss, openFills, SPREAD_RULES, spreadLegs, spreadPnl } from "@/engine/options-spread";
import { costsLabel, ratesFor, repriceSpread, slipBuy, slipSell } from "@/engine/option-costs";
import { istNow } from "./candles";
import { money } from "./format";
import { NseClient, type ChainSnapshot } from "./nse-options";
import { getCosts } from "./option-costs";
import { sendTelegram } from "./telegram";
import { fetchMinuteCloseAt } from "./yahoo";

/**
 * Live paper trading of the overnight hedged option selling (src/engine/options-spread.ts), run by the same
 * minute checks as the momentum paper trades (api/cron/options). Each check:
 *  1. from 3:25 PM (until 3:35), opens the day's spread at NSE's 3:25:00 prices (direction from NIFTY at 3:25 vs
 *     the previous close),
 *  2. from 9:20 AM on the next trading day, closes it at NSE's 9:20:00 prices.
 * Prices come from NSE's intraday history, so a late check changes when the alert arrives, not the paper result.
 * Rows store fills at the default 0.5 point slippage and the P&L at the default costs; the Telegram lines show prices
 * and P&L at the cost settings chosen on the Options page (src/engine/option-costs.ts), like the page does.
 */

const R = SPREAD_RULES;
type Row = typeof optionSpread.$inferSelect;

const hhmm = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
const rs = (n: number) => money(n, "INR", 2);
const signed = (n: number) => `${n >= 0 ? "+" : "−"}${money(Math.abs(n), "INR")}`;
const fmtExpiry = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
const legs = (r: Pick<Row, "sellStrike" | "buyStrike" | "side" | "expiry">) =>
  `SELL ${r.sellStrike} ${r.side} / BUY ${r.buyStrike} ${r.side} · ${fmtExpiry(r.expiry!)}`;
const ENTRY_AT = `${R.entryAt}:00`;
const EXIT_AT = `${R.exitAt}:00`;
/** Without NSE's price history the current price stands in for the 3:25 / 9:20 price only this many minutes late. */
const LIVE_GRACE_MIN = 3;
const minutesOf = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

export interface SpreadTickResult {
  ok: boolean;
  skipped?: string;
  actions: string[];
  error?: string;
}

const nifty = (v: number) => v.toLocaleString("en-IN", { maximumFractionDigits: 2 });
const niftyMove = (now: number, then: number | null) => (then == null ? "—" : `${now >= then ? "+" : "−"}${Math.abs(now - then).toFixed(1)}`);

const quote = (snap: ChainSnapshot, side: OptionSide, strike: number) => snap.quotes[side].find((q) => q.strike === strike)?.price ?? null;

/**
 * One option's price at `at` ("HH:MM:SS") today, from NSE's price history; within the first minutes the chain's
 * current price stands in when the history is unavailable. Null when neither is there.
 */
async function priceThen(nse: NseClient, snap: ChainSnapshot, expiry: string, side: OptionSide, strike: number, date: string, at: string, nowMin: number) {
  const ticks: Tick[] = await nse.ticks(expiry, side, strike, date).catch(() => []);
  const p = priceAt(ticks, at) ?? (ticks.length && ticks[0].time <= `${hhmm(minutesOf(at) + LIVE_GRACE_MIN)}:00` ? ticks[0].price : null);
  if (p != null) return p;
  return nowMin - minutesOf(at) <= LIVE_GRACE_MIN ? quote(snap, side, strike) : null;
}

async function skip(date: string, note: string, extra: Partial<Row> = {}) {
  await db!.insert(optionSpread).values({ tradeDate: date, status: "skipped", note, qty: R.qty, ...extra }).onConflictDoNothing();
}

/** `opts.now` (IST date + minutes since midnight) is for tests only; the route always uses the real time. */
export async function spreadTick(opts: { now?: { date: string; minutes: number } } = {}): Promise<SpreadTickResult> {
  if (!db) return { ok: false, skipped: "no database", actions: [] };
  const now = opts.now ?? istNow();
  const weekday = new Date(`${now.date}T00:00:00Z`).getUTCDay();
  if (weekday === 0 || weekday === 6) return { ok: true, skipped: "weekend", actions: [] };
  const time = hhmm(now.minutes);

  const open = (await db.select().from(optionSpread).where(eq(optionSpread.status, "open"))).filter((r) => r.tradeDate < now.date);
  const exiting = open.length > 0 && time >= R.exitAt && time <= "15:35";
  const entering = time >= R.entryAt && time <= R.entryUntil
    && !(await db.select({ id: optionSpread.id }).from(optionSpread).where(eq(optionSpread.tradeDate, now.date)).limit(1)).length;
  if (!exiting && !entering) return { ok: true, skipped: "nothing to do", actions: [] };

  const nse = new NseClient();
  const snaps = new Map<string, Promise<ChainSnapshot>>();
  const chain = (expiry: string) => {
    if (!snaps.has(expiry)) snaps.set(expiry, nse.chain(expiry));
    return snaps.get(expiry)!;
  };
  // Weekly expiry. On an expiry day today's contract is skipped and next week's is used (pickExpiry: after today).
  const expiries = entering ? await nse.expiries() : [];
  const expiry = entering ? pickExpiry(expiries, now.date) : null;
  const expiryDay = expiries.includes(now.date);
  // Market open today? NSE's snapshot must be from today and recent (a holiday serves the last day's data).
  const probe = await chain(expiry ?? open[0].expiry!);
  if (probe.date !== now.date || (!opts.now && now.minutes - minutesOf(probe.time) > 5)) {
    return { ok: true, skipped: `market closed (NSE data from ${probe.date} ${probe.time})`, actions: [] };
  }

  const actions: string[] = [];
  const msgs: string[] = [];
  const costs = await getCosts();
  const rates = ratesFor(costs);

  // 1. Close yesterday's spread at the 9:20:00 prices.
  for (const r of exiting ? open : []) {
    const snap = await chain(r.expiry!);
    const side = r.side as OptionSide;
    const [s, b] = await Promise.all([
      priceThen(nse, snap, r.expiry!, side, r.sellStrike!, now.date, EXIT_AT, now.minutes),
      priceThen(nse, snap, r.expiry!, side, r.buyStrike!, now.date, EXIT_AT, now.minutes),
    ]);
    if (s == null || b == null) {
      actions.push(`no 9:20 price for ${r.tradeDate}`);
      continue;
    }
    const f = closeFills(s, b);
    const p = spreadPnl(r.qty, r.sellEntry!, f.sellLeg, r.buyEntry!, f.buyLeg);
    // NIFTY at 9:20, as at the entry: Yahoo's 1-minute close, else NSE's live price while still near 9:20.
    const exitSpot = (await fetchMinuteCloseAt("^NSEI", now.date, R.exitAt).catch(() => null))
      ?? (now.minutes - minutesOf(R.exitAt) <= LIVE_GRACE_MIN ? snap.spot : null);
    const done = await db.update(optionSpread)
      .set({ status: "closed", exitDate: now.date, exitTime: R.exitAt, exitSpot, sellExit: f.sellLeg, buyExit: f.buyLeg, pnl: p.net })
      .where(and(eq(optionSpread.id, r.id), eq(optionSpread.status, "open"))).returning({ id: optionSpread.id });
    if (!done.length) continue;
    actions.push(`closed ${r.tradeDate}`);
    // The message at the chosen costs (the row keeps the defaults).
    const v = repriceSpread({ ...r, status: "closed", sellExit: f.sellLeg, buyExit: f.buyLeg }, costs);
    const vp = spreadPnl(r.qty, v.sellEntry!, v.sellExit!, v.buyEntry!, v.buyExit!, rates);
    msgs.push([
      `⏰ <b>Overnight spread · 9:20 exit</b> (paper): ${legs(r)}${exitSpot == null ? "" : ` · NIFTY ${nifty(exitSpot)} (${niftyMove(exitSpot, r.spot)} since 3:25 PM)`}`,
      `  Bought back ${r.sellStrike} ${side} at ${rs(v.sellExit!)} (sold ${rs(v.sellEntry!)}), sold ${r.buyStrike} ${side} at ${rs(v.buyExit!)} (bought ${rs(v.buyEntry!)})`,
      `  → <b>${signed(vp.net)}</b> after charges (${signed(vp.gross)} before ${money(vp.charges, "INR")} charges).`,
    ].join("\n"));
  }

  // 2. Open today's spread at the 3:25:00 prices.
  if (entering && expiry) {
    try {
      const { previousClose } = await nse.nifty();
      const yahoo = await fetchMinuteCloseAt("^NSEI", now.date, R.entryAt).catch(() => null);
      const spot = yahoo ?? (now.minutes - minutesOf(R.entryAt) <= LIVE_GRACE_MIN ? probe.spot : null);
      const dir = spot == null ? null : direction(spot, previousClose);
      if (spot == null) await skip(now.date, "no NIFTY price for 3:25 PM", { prevClose: previousClose, expiry });
      else if (!dir) await skip(now.date, "NIFTY exactly at the previous close", { prevClose: previousClose, spot, expiry });
      else {
        const l = spreadLegs(spot, dir);
        const [s, b] = await Promise.all([
          priceThen(nse, probe, expiry, l.side, l.sellStrike, now.date, ENTRY_AT, now.minutes),
          priceThen(nse, probe, expiry, l.side, l.buyStrike, now.date, ENTRY_AT, now.minutes),
        ]);
        const base = { direction: dir, side: l.side, expiry, prevClose: previousClose, spot, sellStrike: l.sellStrike, buyStrike: l.buyStrike };
        if (s == null || b == null) await skip(now.date, `no 3:25 PM price for the ${s == null ? l.sellStrike : l.buyStrike} ${l.side}`, base);
        else {
          const f = openFills(s, b);
          const row = { ...base, tradeDate: now.date, status: "open", qty: R.qty, sellEntry: f.sell, buyEntry: f.buy };
          const inserted = await db.insert(optionSpread).values(row).onConflictDoNothing().returning({ id: optionSpread.id });
          if (inserted.length) {
            actions.push(`opened ${dir}`);
            const shown = { sell: slipSell(s, costs.spreadSlippage, costs.spreadSlippageUnit), buy: slipBuy(b, costs.spreadSlippage, costs.spreadSlippageUnit) };
            const c = credit(shown.sell, shown.buy);
            const move = spot - previousClose;
            msgs.push([
              `🧾 <b>Overnight spread · 3:25 PM</b> (paper) · NIFTY ${spot.toLocaleString("en-IN", { maximumFractionDigits: 2 })} (${move >= 0 ? "+" : "−"}${Math.abs(move).toFixed(1)} today → <b>${dir}</b>)`,
              `  SELL <b>${l.sellStrike} ${l.side}</b> at ${rs(shown.sell)} · BUY <b>${l.buyStrike} ${l.side}</b> at ${rs(shown.buy)} (hedge) · expiry ${fmtExpiry(expiry)}`,
              `  Credit ${rs(c)} × ${R.qty} = ${money(c * R.qty, "INR")}. Most it can lose: ${money(maxLoss(shown.sell, shown.buy), "INR")} + charges.`,
              expiryDay ? `<i>Today is an expiry day: using next week's contract (${fmtExpiry(expiry)}).</i>` : "",
              time > R.entryAt ? `<i>Sent late (check ran at ${time}); prices are NSE's 3:25:00 trades.</i>` : "",
              `Exit both at 9:20 AM next trading day. 1 lot (${R.qty}).`,
            ].filter(Boolean).join("\n"));
          }
        }
      }
      if (!actions.some((a) => a.startsWith("opened"))) actions.push("entry skipped");
    } catch (e) {
      if (time >= R.entryUntil) await skip(now.date, `could not open: ${(e as Error).message}`).catch(() => undefined);
      throw e;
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
export async function spreadSummary(): Promise<string[]> {
  if (!db) return [];
  const today = istNow().date;
  // Prices and P&L at the cost settings chosen on the Options page.
  const costs = await getCosts();
  const rows = (await db.select().from(optionSpread)).map((r) => repriceSpread(r, costs));
  const out: string[] = [];
  const t = rows.find((r) => r.tradeDate === today);
  if (!t) out.push("No spread today (market closed, or no check ran between 3:25 and 3:35 PM).");
  else if (t.status === "skipped") out.push(`No spread today: ${t.note}.`);
  else out.push(`Today (${t.direction}): ${legs(t)}, credit ${rs(credit(t.sellEntry!, t.buyEntry!))}. Exit 9:20 AM next trading day.`);
  const closedToday = rows.filter((r) => r.status === "closed" && r.exitDate === today);
  for (const r of closedToday) out.push(`Closed at 9:20 (from ${r.tradeDate}): ${legs(r)} → ${signed(r.pnl ?? 0)}.`);
  const closed = rows.filter((r) => r.status === "closed");
  if (closed.length) {
    const net = closed.reduce((a, r) => a + (r.pnl ?? 0), 0);
    const wins = closed.filter((r) => (r.pnl ?? 0) > 0).length;
    out.push(`Spread paper total: ${closed.length} trades, ${Math.round((wins / closed.length) * 100)}% winners, <b>${signed(net)}</b> after charges and slippage (${costsLabel(costs, "spread")}).`);
  }
  return out;
}
