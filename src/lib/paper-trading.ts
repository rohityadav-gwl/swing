import type { Trade, TradeLeg } from "@/engine/execution";
import { STOCK_PLANS } from "@/components/presets";
import { cryptoPlan, stockPlans, type Market, type Plan } from "./plans";

/**
 * Automatic paper trading, pure part: the accounts, engine trade → stored row, the diff between the replay and the
 * stored rows (which become paper BUY / SELL alerts), and account cash / equity. The database side is src/lib/paper.ts.
 */

/**
 * Go-live date of every paper account: the first day signals were recorded live. Trades are the engine's replay of
 * signals from this date on, with each account starting flat and fully in cash.
 */
export const PAPER_START = "2026-12-09";

export interface PaperAccount {
  id: string;
  label: string;
  market: Market;
  plan: Plan;
  /** Account size (the plan's maxCapital: the engine's limit on money in open positions) */
  capital: number;
  currency: "INR" | "USD";
}

/** One account per strategy, each with its own money (never pooled): ₹5L per stock strategy, $1,000 for crypto. */
export const PAPER_ACCOUNTS: PaperAccount[] = [
  ...stockPlans().map((plan): PaperAccount => ({
    id: plan.strategy,
    label: STOCK_PLANS.find((p) => p.strategy === plan.strategy)!.label,
    market: "stock",
    plan,
    capital: plan.exec.maxCapital,
    currency: "INR",
  })),
  ((plan): PaperAccount => ({ id: "crypto", label: "Crypto 20-day breakout", market: "crypto", plan, capital: plan.exec.maxCapital, currency: "USD" }))(cryptoPlan()),
];

export type PaperStatus = "open" | "closed";

/** A paper trade as the replay produces it (a `paper_trades` row without id and bookkeeping). */
export interface PaperTradeInput {
  account: string;
  market: string;
  strategy: string;
  symbol: string;
  company: string;
  side: "long" | "short";
  entryDate: string;
  entryPrice: number;
  qty: number;
  stopLoss: number;
  target: number;
  status: PaperStatus;
  exitDate: string | null;
  exitPrice: number | null;
  exitReason: string | null;
  /** Net of charges and funding; an open trade is marked at lastPrice (its exit charges included) */
  pnl: number;
  funding: number | null;
  legs: TradeLeg[];
  lastPrice: number;
  lastDate: string;
}

export interface StoredPaper extends PaperTradeInput {
  id: number;
  missingSince: string | null;
  updatedAt: Date;
}

export const paperKey = (t: { symbol: string; entryDate: string }) => `${t.symbol}|${t.entryDate}`;

/** Engine trade → paper row. An open trade's last leg ("open") is the remaining quantity at the last close. */
export function fromTrade(acc: PaperAccount, t: Trade, company: string): PaperTradeInput {
  const open = t.reason === "open";
  const legs = t.legs ?? [];
  return {
    account: acc.id, market: acc.market, strategy: acc.plan.strategy, symbol: t.symbol, company, side: t.side ?? "long",
    entryDate: t.entryDate, entryPrice: t.entry, qty: t.qty, stopLoss: t.stopLoss, target: t.target,
    status: open ? "open" : "closed",
    exitDate: open ? null : t.exitDate, exitPrice: open ? null : t.exit, exitReason: open ? null : t.reason,
    pnl: t.pnl, funding: t.funding ?? null, legs,
    lastPrice: legs.at(-1)?.price ?? t.exit, lastDate: t.exitDate,
  };
}

/** Sales that actually happened (the trailing "open" leg of an open trade is only a mark). */
export const soldLegs = (legs: TradeLeg[]) => legs.filter((l) => l.why !== "open");

/** Fields compared to decide whether a stored row needs rewriting. */
const FIELDS: (keyof PaperTradeInput)[] = [
  "company", "side", "entryPrice", "qty", "stopLoss", "target", "status", "exitDate", "exitPrice", "exitReason", "pnl", "funding", "lastPrice", "lastDate",
];

const sameLegs = (a: TradeLeg[], b: TradeLeg[]) => JSON.stringify(a) === JSON.stringify(b);

export interface PaperUpdate {
  prev: StoredPaper;
  next: PaperTradeInput;
  /** Sales new since the stored row: paper SELL alerts */
  sold: TradeLeg[];
}

export interface PaperDiff {
  /** Trades not stored yet: paper BUY alerts (plus SELL alerts for any sales already made) */
  inserts: PaperTradeInput[];
  /** Stored trades the replay changed (new price, a sale, the exit) or that came back after going missing */
  updates: PaperUpdate[];
  /** Stored trades the replay no longer produces (data revision), first noticed now. Kept, never deleted */
  missing: StoredPaper[];
}

/**
 * Compare one account's replay with its stored rows. `loaded` = symbols whose candles loaded this run: a stored trade
 * of a symbol that failed to load is left alone rather than reported missing.
 */
export function diffPaper(stored: StoredPaper[], replay: PaperTradeInput[], loaded: Set<string>): PaperDiff {
  const byKey = new Map(stored.map((s) => [paperKey(s), s]));
  const seen = new Set<string>();
  const out: PaperDiff = { inserts: [], updates: [], missing: [] };
  for (const next of replay) {
    const k = paperKey(next);
    seen.add(k);
    const prev = byKey.get(k);
    if (!prev) { out.inserts.push(next); continue; }
    const changed = prev.missingSince != null || FIELDS.some((f) => prev[f] !== next[f]) || !sameLegs(prev.legs, next.legs);
    if (!changed) continue;
    out.updates.push({ prev, next, sold: soldLegs(next.legs).slice(soldLegs(prev.legs).length) });
  }
  for (const s of stored) if (!seen.has(paperKey(s)) && s.missingSince == null && loaded.has(s.symbol)) out.missing.push(s);
  return out;
}

const dir = (t: { side: string }) => (t.side === "short" ? -1 : 1);

/** Net P&L of one sale, with the engine's charges rule (chargesPct of buy + sell value, round trip). */
export function legPnl(t: Pick<PaperTradeInput, "side" | "entryPrice">, leg: Pick<TradeLeg, "price" | "qty">, chargesPct: number): number {
  return dir(t) * (leg.price - t.entryPrice) * leg.qty - ((t.entryPrice + leg.price) * leg.qty * chargesPct) / 200;
}

export interface OpenView {
  /** Quantity still held */
  qty: number;
  /** Booked so far (part sold at the target), net */
  realised: number;
  /** Rest marked at the last close, net of its estimated exit charges (and funding so far) */
  unrealised: number;
  /** Money locked: entry value of what is still held (margin, for leveraged crypto) */
  locked: number;
}

/** What is left of an open trade. realised + unrealised = the engine's pnl. */
export function openView(acc: PaperAccount, t: PaperTradeInput): OpenView {
  const sold = soldLegs(t.legs);
  const qty = Math.max(0, t.qty - sold.reduce((a, l) => a + l.qty, 0));
  const realised = sold.reduce((a, l) => a + legPnl(t, l, acc.plan.exec.chargesPct), 0);
  const lev = acc.plan.exec.leverage > 1 ? acc.plan.exec.leverage : 1;
  return { qty, realised, unrealised: t.pnl - realised, locked: (t.entryPrice * qty) / lev };
}

export interface AccountSummary {
  capital: number;
  /** Capital + booked P&L − money locked in open positions */
  cash: number;
  /** Capital + booked P&L + open positions marked at the last close */
  equity: number;
  realised: number;
  unrealised: number;
  /** equity − capital */
  netPnl: number;
  returnPct: number;
  open: number;
  closed: number;
  wins: number;
  winRate: number;
  /** Money in open positions at entry (the engine allows at most `capital`) */
  locked: number;
  /** Net P&L over time: booked P&L by sale date, the last point including open positions */
  curve: { date: string; value: number }[];
}

/** Cash, equity and P&L of one account from its rows. P&L is not reinvested: sizing always uses the plan's capital. */
export function accountSummary(acc: PaperAccount, rows: PaperTradeInput[]): AccountSummary {
  let realised = 0, unrealised = 0, locked = 0, wins = 0, closed = 0, open = 0;
  const booked = new Map<string, number>();
  const book = (date: string, v: number) => booked.set(date, (booked.get(date) ?? 0) + v);
  let lastDate = PAPER_START;
  for (const t of rows) {
    if (t.lastDate > lastDate) lastDate = t.lastDate;
    if (t.status === "closed") {
      closed++;
      if (t.pnl > 0) wins++;
      realised += t.pnl;
      book(t.exitDate ?? t.lastDate, t.pnl);
      continue;
    }
    open++;
    const v = openView(acc, t);
    realised += v.realised;
    unrealised += v.unrealised;
    locked += v.locked;
    for (const l of soldLegs(t.legs)) book(l.date, legPnl(t, l, acc.plan.exec.chargesPct));
  }
  const netPnl = realised + unrealised;
  const curve = [{ date: PAPER_START, value: 0 }];
  let run = 0;
  for (const d of [...booked.keys()].sort()) {
    run += booked.get(d)!;
    if (d === PAPER_START) curve[0].value = run;
    else curve.push({ date: d, value: run });
  }
  if (open) {
    if (curve.at(-1)!.date === lastDate) curve.at(-1)!.value = netPnl;
    else if (lastDate > curve.at(-1)!.date) curve.push({ date: lastDate, value: netPnl });
  }
  return {
    capital: acc.capital, cash: acc.capital + realised - locked, equity: acc.capital + netPnl, realised, unrealised, netPnl,
    returnPct: acc.capital ? (netPnl / acc.capital) * 100 : 0, open, closed, wins, winRate: closed ? (wins / closed) * 100 : 0, locked, curve,
  };
}
