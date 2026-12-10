import "server-only";
import { and, eq, isNull } from "drizzle-orm";
import { db } from "@/db";
import { paperTrades } from "@/db/schema";
import type { TradeLeg } from "@/engine/execution";
import { istNow } from "./candles";
import { money, num } from "./format";
import { getIndex } from "./indices";
import {
  accountSummary, diffPaper, fromTrade, PAPER_ACCOUNTS, PAPER_START, soldLegs,
  type AccountSummary, type PaperAccount, type PaperTradeInput, type StoredPaper,
} from "./paper-trading";
import { resolveRun, runUniverse } from "./runner";
import { esc } from "./telegram";
import { resolveUniverse } from "./universe";

/**
 * Automatic paper trading of the swing strategies, database side.
 *
 * Every evening each account's trades are rebuilt by replaying the real engine from PAPER_START to the last finished
 * candle, with the plan's real capital limit (the alert scan runs without one, because there your journal's free
 * money decides). Position limits, sizing, charges, partial booking, trailing stops and crypto funding are therefore
 * exactly the backtest's, and a missed or late evening run only delays the alert, never changes the paper result.
 * The replay is then written to `paper_trades`: new trades are paper BUYs, new sales paper SELLs.
 */

/** The account's trades since go-live, as the engine takes them with its real capital (finished candles only). */
async function replay(acc: PaperAccount): Promise<{ trades: PaperTradeInput[]; loaded: Set<string>; failed: string[] }> {
  const run = resolveRun(acc.plan);
  const universe = await resolveUniverse(acc.plan.index, []);
  const res = await runUniverse(run, universe, PAPER_START, istNow().date);
  const company = new Map(universe.map((u) => [u.symbol, u.company]));
  return {
    trades: res.trades.filter((t) => t.entryDate >= PAPER_START).map((t) => fromTrade(acc, t, company.get(t.symbol) ?? t.symbol)),
    loaded: new Set(res.last.keys()),
    failed: res.errors.map((e) => e.symbol),
  };
}

const toStored = (r: typeof paperTrades.$inferSelect): StoredPaper => ({
  ...r, side: r.side === "short" ? "short" : "long", status: r.status === "open" ? "open" : "closed", legs: r.legs as TradeLeg[],
});

async function storedRows(account?: string): Promise<StoredPaper[]> {
  if (!db) return [];
  const q = db.select().from(paperTrades);
  const rows = account ? await q.where(eq(paperTrades.account, account)) : await q;
  return rows.map(toStored).sort((a, b) => a.entryDate.localeCompare(b.entryDate) || a.symbol.localeCompare(b.symbol));
}

export interface PaperSale { trade: PaperTradeInput; legs: TradeLeg[] }

export interface SyncResult {
  buys: PaperTradeInput[];
  sells: PaperSale[];
  /** Stored trades the replay no longer produces (kept as recorded) */
  missing: StoredPaper[];
  /** Symbols whose candles did not load this run */
  failed: string[];
}

/**
 * Replay one account and write the result. Inserts and updates are guarded (insert-if-absent, update-if-unchanged),
 * so two runs at once alert each event only once.
 */
export async function syncAccount(acc: PaperAccount): Promise<SyncResult> {
  if (!db) throw new Error("no database");
  const [r, stored] = await Promise.all([replay(acc), storedRows(acc.id)]);
  const diff = diffPaper(stored, r.trades, r.loaded);
  const out: SyncResult = { buys: [], sells: [], missing: diff.missing, failed: r.failed };
  const now = new Date();
  for (const t of diff.inserts) {
    const inserted = await db.insert(paperTrades).values({ ...t, updatedAt: now }).onConflictDoNothing().returning({ id: paperTrades.id });
    if (!inserted.length) continue;
    out.buys.push(t);
    const sold = soldLegs(t.legs);
    if (sold.length) out.sells.push({ trade: t, legs: sold });
  }
  for (const u of diff.updates) {
    const updated = await db.update(paperTrades).set({ ...u.next, missingSince: null, updatedAt: now })
      .where(and(eq(paperTrades.id, u.prev.id), eq(paperTrades.updatedAt, u.prev.updatedAt)))
      .returning({ id: paperTrades.id });
    if (updated.length && u.sold.length) out.sells.push({ trade: u.next, legs: u.sold });
  }
  const today = istNow().date;
  for (const m of diff.missing) {
    await db.update(paperTrades).set({ missingSince: today }).where(and(eq(paperTrades.id, m.id), isNull(paperTrades.missingSince)));
  }
  return out;
}

export interface AccountView {
  id: string;
  label: string;
  market: string;
  currency: "INR" | "USD";
  index: string;
  indexName: string;
  capital: number;
  chargesPct: number;
  leverage: number;
  summary: AccountSummary;
  rows: StoredPaper[];
}

/** Every account with its summary and trades (the Paper page). */
export async function paperAccounts(): Promise<AccountView[]> {
  const rows = await storedRows();
  return PAPER_ACCOUNTS.map((acc) => {
    const mine = rows.filter((r) => r.account === acc.id);
    return {
      id: acc.id, label: acc.label, market: acc.market, currency: acc.currency, index: acc.plan.index,
      indexName: getIndex(acc.plan.index)?.name ?? acc.plan.index, capital: acc.capital,
      chargesPct: acc.plan.exec.chargesPct, leverage: acc.plan.exec.leverage, summary: accountSummary(acc, mine), rows: mine,
    };
  });
}

// ---------- Telegram ----------

const fmtDate = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
const px = (n: number, acc: PaperAccount) => money(n, acc.currency, n < 10 ? 4 : 2);
const amt = (n: number, acc: PaperAccount) => money(n, acc.currency);
const signed = (n: number, acc: PaperAccount) => `${n >= 0 ? "+" : "−"}${amt(Math.abs(n), acc)}`;
const big = (n: number, acc: PaperAccount) => (acc.currency === "INR" ? `₹${num(n / 1e5, 2)}L` : amt(n, acc));
const qtyText = (q: number, acc: PaperAccount) => num(q, acc.market === "crypto" ? 4 : 0);

const WHY: Record<TradeLeg["why"], string> = {
  target: "target", "gap-target": "target (gap open)", stop: "stop loss", "gap-stop": "stop loss (gap open)",
  "breakeven-stop": "rest stopped at breakeven", "trail-ema": "rest closed below the trailing EMA", "trail-atr": "rest hit the ATR trail",
  time: "time exit", liquidated: "liquidated", open: "open",
};

function buyLine(t: PaperTradeInput, acc: PaperAccount): string {
  const verb = acc.market === "crypto" ? (t.side === "short" ? "SHORT" : "LONG") : "BUY";
  const name = t.company && t.company !== t.symbol ? ` · ${esc(t.company)}` : "";
  return `🟢 Paper ${verb} <b>${esc(t.symbol)}</b>${name}: ${qtyText(t.qty, acc)} at ${px(t.entryPrice, acc)} (≈ ${amt(t.qty * t.entryPrice, acc)}) on ${fmtDate(t.entryDate)} · SL ${px(t.stopLoss, acc)} · Target ${px(t.target, acc)}`;
}

function sellLine(s: PaperSale, acc: PaperAccount): string[] {
  const t = s.trade;
  const verb = t.side === "short" ? "COVER" : "SELL";
  return s.legs.map((l, i) => {
    // The sales are the newest ones, so the last of a closed trade is its exit.
    const last = t.status === "closed" && i === s.legs.length - 1;
    const icon = l.why === "stop" || l.why === "gap-stop" || l.why === "liquidated" ? "🔴" : l.why === "target" || l.why === "gap-target" ? "🎯" : "⚪";
    const rest = !last && l.newStop != null ? `, rest trails with stop ${px(l.newStop, acc)}` : "";
    const result = last ? ` → trade closed, <b>${signed(t.pnl, acc)}</b> net` : "";
    return `${icon} Paper ${verb} <b>${esc(t.symbol)}</b>: ${qtyText(l.qty, acc)} at ${px(l.price, acc)} on ${fmtDate(l.date)} (${WHY[l.why]})${rest}${result}`;
  });
}

export interface PaperRun {
  acc: PaperAccount;
  result?: SyncResult;
  error?: unknown;
  /** Why the account was not replayed this run (e.g. NSE shut on weekends) */
  skipped?: string;
}

/** Telegram lines for the evening summary: per account the paper buys / sells of this run and the account state. */
export async function paperSummary(runs: PaperRun[], errText: (e: unknown) => string): Promise<string[]> {
  if (!db) return ["Paper trading is off (no database)."];
  const rows = await storedRows();
  const out: string[] = [`Automatic paper trades of each strategy since ${fmtDate(PAPER_START)}, own money per account (not in your journal).`];
  for (const { acc, result, error, skipped } of runs) {
    const where = acc.market === "stock" ? ` · ${esc(getIndex(acc.plan.index)?.name ?? acc.plan.index)}` : "";
    out.push("", `<b>${esc(acc.label)}${where}</b> (${big(acc.capital, acc)})`);
    if (error) out.push(`⚠️ Paper update failed: ${errText(error)}`);
    if (skipped) out.push(skipped);
    if (result) {
      for (const t of result.buys) out.push(buyLine(t, acc));
      for (const s of result.sells) out.push(...sellLine(s, acc));
      if (!result.buys.length && !result.sells.length) out.push("No paper buys or sells today.");
      for (const m of result.missing) out.push(`⚠️ ${esc(m.symbol)} (${fmtDate(m.entryDate)}) is no longer in the replay (data revised); kept as recorded.`);
      const f = result.failed;
      if (f.length) out.push(`⚠️ ${f.length <= 3 ? esc(f.join(", ")) : `${f.length} symbols`} did not load; paper trades may change once ${f.length > 1 ? "they load" : "it loads"}.`);
    }
    const s = accountSummary(acc, rows.filter((r) => r.account === acc.id));
    const won = s.closed ? ` · ${s.closed} closed, ${num(s.winRate, 0)}% won` : "";
    out.push(`💼 ${s.open} open · cash ${big(s.cash, acc)} · equity ${big(s.equity, acc)} · net P&amp;L <b>${signed(s.netPnl, acc)}</b> (${s.returnPct >= 0 ? "+" : "−"}${num(Math.abs(s.returnPct), 2)}%)${won}`);
  }
  return out;
}
