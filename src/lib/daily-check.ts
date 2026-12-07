import "server-only";
import { and, eq, inArray, lte } from "drizzle-orm";
import { db } from "@/db";
import { positions, signals } from "@/db/schema";
import { EXEC_PARAMS } from "@/engine/execution";
import { defaultsOf } from "@/engine/params";
import { DEFAULT_STRATEGY_ID, getStrategy } from "@/strategies";
import { CRYPTO_PRESETS, CRYPTO_STRATEGY, RULE_PRESETS } from "@/components/presets";
import { addDays, istNow } from "./candles";
import { deliveryCharges } from "./charges";
import { money, num } from "./format";
import { getIndex } from "./indices";
import { optionsSummary } from "./options-paper";
import { listPositions } from "./positions";
import { resolveRun, runUniverse, type MarketState } from "./runner";
import { recentSignals, REPLAY_DAYS, type SignalRow } from "./scan";
import { esc, sendTelegram } from "./telegram";
import { resolveUniverse } from "./universe";

/**
 * The daily job behind api/cron/daily: scan with the same setup as the Dashboard, record the signals,
 * close journal trades whose stop loss / target was hit, and report everything on Telegram.
 *
 *  - "preclose" (about 3:20 PM IST, weekdays): stocks only, today's unfinished candle. Buy alerts for the
 *    3:15–3:25 PM entry the backtest is based on (docs/research-preclose.md).
 *  - "close" (after 3:35 PM IST, every day): final stock signals, crypto signals, journal stop / target check,
 *    and a summary that is sent even when nothing happened, so silence always means something is broken.
 */

type Market = "stock" | "crypto";

interface Plan {
  market: Market;
  index: string;
  strategy: string;
  params: Record<string, number>;
  exec: Record<string, number>;
}

/** Stocks: the Dashboard's default setup ("Your rules" preset). ALERT_INDEX picks another universe, e.g. NIFTY200. */
const stockPlan = (): Plan => ({
  market: "stock",
  index: process.env.ALERT_INDEX || "NIFTY50",
  strategy: DEFAULT_STRATEGY_ID,
  params: {},
  exec: { ...defaultsOf(EXEC_PARAMS), ...RULE_PRESETS.find((p) => p.id === "yours")!.exec },
});

/** Crypto: the Dashboard's crypto section ("Your crypto rules"). */
const cryptoPlan = (): Plan => ({
  market: "crypto",
  index: "CRYPTO",
  strategy: CRYPTO_STRATEGY.id,
  params: { ...CRYPTO_STRATEGY.params },
  exec: { ...defaultsOf(EXEC_PARAMS), ...CRYPTO_PRESETS[0].exec },
});

interface ScanOutcome {
  plan: Plan;
  /** Fresh trades on the latest candle (today's unfinished one in a live scan) */
  found: SignalRow[];
  /** Latest candle date the scan looked at */
  cutoff: string;
  market: MarketState;
  pricesAsOf: number | null;
  failedSymbols: number;
  /** symbol|entryDate of every trade in the replay (to settle older pre-close signals) */
  tradeKeys: Set<string>;
  /** Symbols whose candles loaded: a symbol that failed must not count as "no longer a signal" */
  loaded: Set<string>;
}

const keyOf = (symbol: string, date: string) => `${symbol}|${date}`;

async function scan(plan: Plan, live: boolean): Promise<ScanOutcome> {
  const run = resolveRun(plan);
  const universe = await resolveUniverse(plan.index, []);
  const today = istNow().date;
  const res = await runUniverse(run, universe, addDays(today, -REPLAY_DAYS), today, { live });
  const { cutoff, results } = recentSignals(res, universe, 1, today);
  // Live: only signals on today's unfinished candle (on a holiday there is none, so nothing is reported).
  const found = results.filter((r) => r.status === "open" && (!live || r.provisional));
  return {
    plan, found, cutoff, market: res.market, pricesAsOf: res.pricesAsOf, failedSymbols: res.errors.length,
    tradeKeys: new Set(res.trades.map((t) => keyOf(t.symbol, t.entryDate))),
    loaded: new Set(res.last.keys()),
  };
}

type SignalRecord = typeof signals.$inferSelect;

interface Recorded {
  /** Not seen before: these are the alerts */
  fresh: SignalRow[];
  /** Pre-close signals still there at the close */
  confirmed: SignalRow[];
  /** Pre-close signals from an earlier day (its close run did not happen) that turned out to be signals */
  lateConfirmed: SignalRecord[];
  /** Pre-close signals gone at the close */
  dropped: SignalRecord[];
  /** A pre-close run recorded something for the latest candle */
  precloseRan: boolean;
}

/** Save signals; returns which are new, which pre-close ones were confirmed, and which dropped off. */
async function record(s: ScanOutcome, status: "provisional" | "confirmed"): Promise<Recorded> {
  const out: Recorded = { fresh: [], confirmed: [], lateConfirmed: [], dropped: [], precloseRan: false };
  if (!db) return { ...out, fresh: s.found };
  const strategy = s.plan.strategy;
  const dates = [...new Set([s.cutoff, ...s.found.map((r) => r.date)])];
  const existing = await db.select().from(signals).where(and(eq(signals.strategy, strategy), inArray(signals.signalDate, dates)));
  const byKey = new Map(existing.map((e) => [keyOf(e.symbol, e.signalDate), e]));
  out.precloseRan = existing.some((e) => e.signalDate === s.cutoff);
  const handled = new Set<number>();

  for (const r of s.found) {
    const prev = byKey.get(keyOf(r.symbol, r.date));
    const levels = { side: r.side, entry: r.entry, stopLoss: r.stopLoss, target: r.target, qty: r.qty, updatedAt: new Date() };
    if (!prev) {
      const inserted = await db
        .insert(signals)
        .values({ market: s.plan.market, strategy, symbol: r.symbol, company: r.company, signalDate: r.date, status, ...levels })
        .onConflictDoNothing()
        .returning({ id: signals.id });
      if (inserted.length) out.fresh.push(r); // empty = a parallel run saved it first
    } else if (status === "confirmed" && prev.status !== "confirmed") {
      handled.add(prev.id);
      await db.update(signals).set({ status, ...levels }).where(eq(signals.id, prev.id));
      if (prev.status === "provisional") out.confirmed.push(r);
      else out.fresh.push(r); // dropped at an earlier run but a signal at the final close
    }
  }
  if (status !== "confirmed") return out;

  // Settle every pre-close signal up to the latest finished candle, including ones whose own close run was missed.
  // A symbol that failed to load stays provisional and is retried next time.
  const pending = await db.select().from(signals)
    .where(and(eq(signals.strategy, strategy), eq(signals.status, "provisional"), lte(signals.signalDate, s.cutoff)));
  for (const e of pending) {
    if (handled.has(e.id) || !s.loaded.has(e.symbol)) continue;
    if (s.tradeKeys.has(keyOf(e.symbol, e.signalDate))) out.lateConfirmed.push(e);
    else out.dropped.push(e);
  }
  const now = new Date();
  if (out.lateConfirmed.length) await db.update(signals).set({ status: "confirmed", updatedAt: now }).where(inArray(signals.id, out.lateConfirmed.map((d) => d.id)));
  if (out.dropped.length) await db.update(signals).set({ status: "dropped", updatedAt: now }).where(inArray(signals.id, out.dropped.map((d) => d.id)));
  return out;
}

/** Save signals, but never let a database problem swallow the alerts: fall back to reporting everything found. */
async function recordSafely(s: ScanOutcome, status: "provisional" | "confirmed", problems: string[]): Promise<Recorded> {
  try {
    return await record(s, status);
  } catch (e) {
    problems.push(`Could not save signals (alerts may repeat): ${errText(e)}`);
    return { fresh: s.found, confirmed: [], lateConfirmed: [], dropped: [], precloseRan: false };
  }
}

interface JournalOutcome {
  closed: { symbol: string; type: "stop" | "target"; date: string; price: number; pnl: number }[];
  open: number;
  openPnl: number;
}

/** Close open journal trades whose stop loss or target was touched (same rule as the Trades card alert). */
async function checkJournal(): Promise<JournalOutcome | null> {
  if (!db) return null;
  const views = await listPositions();
  const out: JournalOutcome = { closed: [], open: 0, openPnl: 0 };
  for (const p of views) {
    if (p.status !== "open") continue;
    const a = p.alert;
    if (!a) {
      out.open++;
      out.openPnl += p.pnl;
      continue;
    }
    const note = `Auto-closed by the daily check: ${a.type === "stop" ? "stop loss" : "target"} touched on ${a.date}.`;
    const updated = await db
      .update(positions)
      .set({ status: "closed", exitPrice: a.price, exitDate: a.date, exitReason: a.type, notes: p.notes ? `${p.notes}\n${note}` : note })
      .where(and(eq(positions.id, p.id), eq(positions.status, "open")))
      .returning({ id: positions.id });
    if (!updated.length) continue;
    const pnl = (a.price - p.entryPrice) * p.qty - deliveryCharges(p.qty, p.entryPrice, a.price).total;
    out.closed.push({ symbol: p.symbol, type: a.type, date: a.date, price: a.price, pnl });
  }
  return out;
}

// ---------- message formatting ----------

const cur = (m: Market) => (m === "crypto" ? "USD" : "INR");
const price = (n: number, m: Market) => money(n, cur(m), n < 10 ? 4 : 2);
const fmtDate = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const signed = (n: number, m: Market) => `${n >= 0 ? "+" : "−"}${money(Math.abs(n), cur(m))}`;

function signalLine(r: SignalRow, m: Market, inJournal: Set<string>): string {
  const verb = m === "crypto" ? (r.side === "short" ? "SHORT" : "LONG") : "BUY";
  const name = r.company && r.company !== r.symbol ? ` · ${esc(r.company)}` : "";
  const held = inJournal.has(r.symbol) ? " <i>(already in your trades)</i>" : "";
  return [
    `<b>${verb} ${esc(r.symbol)}</b>${name}${held}`,
    `  Entry ~${price(r.entry, m)} · SL ${price(r.stopLoss, m)} (${num(r.riskPct, 1)}%) · Target ${price(r.target, m)} · Qty ${num(r.qty, m === "crypto" ? 4 : 0)}`,
  ].join("\n");
}

function marketLine(s: ScanOutcome): string | null {
  const l = s.market.latest;
  if (!l) return null;
  const sma = s.plan.exec.marketSma;
  const what = s.plan.market === "crypto"
    ? (l.ok ? "longs allowed" : s.plan.exec.direction === 1 ? "no new longs" : "shorts allowed")
    : (l.ok ? "new buys allowed" : "no new buys (market filter)");
  return `${esc(s.market.name ?? "")} ${num(l.close, 0)} ${l.ok ? "above" : "below"} its ${sma}-SMA ${num(l.sma, 0)}: ${what}`;
}

const istTime = (ms: number) => new Date(ms + 5.5 * 3600e3).toISOString().slice(11, 16);

async function openSymbols(): Promise<Set<string>> {
  if (!db) return new Set();
  const rows = await db.select({ symbol: positions.symbol }).from(positions).where(eq(positions.status, "open"));
  return new Set(rows.map((r) => r.symbol));
}

/** Error text for a message: shortened (a failed SQL query can be thousands of characters), then escaped. */
const errText = (e: unknown) => {
  const msg = (e as Error)?.message ?? String(e);
  return esc(msg.length > 300 ? `${msg.slice(0, 300)}…` : msg);
};

// ---------- the two runs ----------

export interface CheckResult {
  mode: string;
  sent: boolean;
  message: string;
  /** Telegram refused or is not configured; the work (recording, closing trades) was still done */
  error?: string;
}

async function deliver(mode: string, message: string): Promise<CheckResult> {
  try {
    await sendTelegram(message);
    return { mode, sent: true, message };
  } catch (e) {
    return { mode, sent: false, message, error: (e as Error).message };
  }
}

async function precloseCheck(): Promise<CheckResult> {
  const plan = stockPlan();
  const problems: string[] = [];
  let lines: string[] = [];
  try {
    const s = await scan(plan, true);
    const { fresh } = await recordSafely(s, "provisional", problems);
    if (s.failedSymbols) problems.push(`${s.failedSymbols} stocks failed to load`);
    if (fresh.length) {
      const held = await openSymbols();
      const asOf = s.pricesAsOf ? `, prices as of ${istTime(s.pricesAsOf)}` : "";
      lines = [
        `<b>⏰ Pre-close signals · ${fmtDate(istNow().date)}${asOf}</b>`,
        `${esc(getIndex(plan.index)?.name ?? plan.index)} · ${esc(getStrategy(plan.strategy).name)}`,
        "",
        ...fresh.flatMap((r) => [signalLine(r, "stock", held), ""]),
        "Buy before 3:30 PM, then place the stop loss as an SL or GTT order with your broker.",
        "Provisional: about 1 in 12 disappear by the close. The evening summary confirms them.",
      ];
    }
  } catch (e) {
    problems.push(`Stock scan failed: ${errText(e)}`);
  }
  if (problems.length) lines.push("", `<b>⚠️ Problems</b>`, ...problems.map((p) => `• ${p}`));
  const message = lines.join("\n").trim();
  if (!message) return { mode: "preclose", sent: false, message: "No pre-close signals" };
  return deliver("preclose", message);
}

async function closeCheck(): Promise<CheckResult> {
  const problems: string[] = [];
  const out: string[] = [`<b>📊 Daily check · ${fmtDate(istNow().date)}</b>`];
  const held = await openSymbols().catch(() => new Set<string>());

  // NSE is shut on weekends: the stock scan would only repeat Friday. Crypto trades every day.
  const istDay = new Date(Date.now() + 5.5 * 3600e3).getUTCDay();
  const weekend = istDay === 0 || istDay === 6;
  if (weekend) out.push("", "<b>Stocks</b>", "Market closed today (weekend). Nothing new since the last trading day.");

  for (const plan of weekend ? [cryptoPlan()] : [stockPlan(), cryptoPlan()]) {
    const m = plan.market;
    const title = m === "crypto" ? "Crypto · 20-day breakout" : `Stocks · ${esc(getIndex(plan.index)?.name ?? plan.index)} · ${esc(getStrategy(plan.strategy).name)}`;
    out.push("", `<b>${title}</b>`);
    try {
      const s = await scan(plan, false);
      const rec = await recordSafely(s, "confirmed", problems);
      const ml = marketLine(s);
      if (ml) out.push(ml);
      const candle = m === "crypto" ? `daily candle of ${fmtDate(s.cutoff)} (closed 05:30 IST)` : `candle of ${fmtDate(s.cutoff)}`;
      if (rec.confirmed.length) {
        out.push("", `✅ Confirmed at the close (the pre-close alert was right):`, ...rec.confirmed.map((r) => signalLine(r, m, held)));
      }
      if (rec.fresh.length) {
        const note = m === "stock" && rec.precloseRan ? " <i>(not seen at 3:20 PM; the backtest buys at the close, so check the gap at tomorrow's open)</i>" : "";
        out.push("", `🟢 New signals on the ${candle}${note}:`, ...rec.fresh.map((r) => signalLine(r, m, held)));
      }
      const label = (d: SignalRecord) => (d.signalDate === s.cutoff ? esc(d.symbol) : `${esc(d.symbol)} (${fmtDate(d.signalDate)})`);
      if (rec.lateConfirmed.length) {
        out.push("", `✅ Earlier pre-close signals confirmed at their close: ${rec.lateConfirmed.map(label).join(", ")}.`);
      }
      if (rec.dropped.length) {
        out.push("", `⚠️ No longer a signal at the close: ${rec.dropped.map(label).join(", ")}. If you bought one, keep its stop loss and let it run.`);
      }
      if (!rec.fresh.length && !rec.confirmed.length && !rec.lateConfirmed.length && !rec.dropped.length) out.push(`No new signals on the ${candle}.`);
      if (s.failedSymbols) problems.push(`${m === "crypto" ? "Crypto" : "Stocks"}: ${s.failedSymbols} symbols failed to load`);
    } catch (e) {
      problems.push(`${m === "crypto" ? "Crypto" : "Stock"} scan failed: ${errText(e)}`);
      out.push("Scan failed (see below).");
    }
  }

  out.push("", "<b>NIFTY options · paper trading</b>");
  try {
    out.push(...(await optionsSummary()));
  } catch (e) {
    problems.push(`Options summary failed: ${errText(e)}`);
  }

  out.push("", "<b>Your trades</b>");
  try {
    const j = await checkJournal();
    if (!j) out.push("Trade journal is off (no database).");
    else {
      for (const c of j.closed) {
        const what = c.type === "stop" ? "🔴 Stop loss hit" : "🎯 Target hit";
        out.push(`${what}: <b>${esc(c.symbol)}</b> at ${price(c.price, "stock")} on ${fmtDate(c.date)}, about ${signed(c.pnl, "stock")} after charges. Closed in the journal (press Reopen in the app if you did not sell).`);
      }
      out.push(j.open ? `${j.open} open trade${j.open > 1 ? "s" : ""}, unrealised ${signed(j.openPnl, "stock")} after charges.` : "No open trades.");
    }
  } catch (e) {
    problems.push(`Trade check failed: ${errText(e)}`);
  }

  if (problems.length) out.push("", `<b>⚠️ Problems</b>`, ...problems.map((p) => `• ${p}`));
  const message = out.join("\n");
  return deliver("close", message);
}

export async function runDailyCheck(mode: "preclose" | "close" | "test"): Promise<CheckResult> {
  if (mode === "test") {
    const message = "✅ Swing alerts are connected. You will get a summary every evening and buy alerts at about 3:20 PM on trading days.";
    return deliver(mode, message);
  }
  return mode === "preclose" ? precloseCheck() : closeCheck();
}
