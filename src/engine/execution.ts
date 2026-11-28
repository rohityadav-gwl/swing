/**
 * Strategy-agnostic execution: turns signals into trades.
 * Entry at the signal bar's close; exit at stop / target / time; gaps fill at the open;
 * if stop and target are both inside one bar the stop is assumed first (conservative).
 */
import { atr, ema, sma } from "./indicators";
import type { Candle, Evaluation, ParamDef, Signal } from "./types";

export const EXEC_PARAMS: ParamDef[] = [
  { key: "riskPerTrade", label: "Risk per trade ₹ (0 = fixed capital)", default: 5000, min: 0, step: 500, group: "Position", hint: "Rupees lost if the stop loss is hit. qty = risk ÷ (entry − stop loss), so every losing trade costs about the same. 0 = put the same capital into every trade instead" },
  { key: "capitalPerTrade", label: "Capital per trade ₹ (max with risk sizing)", default: 100000, min: 1000, step: 10000, group: "Position", hint: "Fixed-capital mode: the amount in every trade. Risk-sizing mode: the most any one position may be worth, so a very tight stop cannot create a huge position" },
  { key: "maxCapital", label: "Total capital ₹ (0 = no limit)", default: 500000, min: 0, step: 50000, group: "Position", hint: "Your account size. A signal is skipped if buying it would push the money in open trades above this amount" },
  { key: "maxOpenPositions", label: "Max open positions (0 = no limit)", default: 0, min: 0, max: 500, int: true, group: "Position", hint: "Portfolio cap. When full, new signals are skipped (tighter-stop signals are taken first on the same day)" },
  { key: "chargesPct", label: "Charges % (round trip)", default: 0.25, min: 0, max: 5, step: 0.05, group: "Position", hint: "Delivery trades in India: STT 0.1% each side, stamp duty, exchange fees, DP charges and GST come to about 0.25% round trip" },
  { key: "maxHoldDays", label: "Max hold days (0 = off)", default: 0, min: 0, max: 1000, int: true, group: "Position" },
  { key: "marketSma", label: "Market filter: NIFTY 50 above SMA (0 = off)", default: 50, min: 0, max: 400, int: true, group: "Protection", hint: "Only take signals when the NIFTY 50 index closes above this SMA. The most effective protection found in research" },
  { key: "stockSma", label: "Stock must be above its SMA (0 = off)", default: 0, min: 0, max: 400, int: true, group: "Protection", hint: "Optional. Set 200 to ignore stocks closing below their own 200-day SMA. Off by default: in backtests it cut profit about 20–35% and only lowered drawdown in 2017–22" },
  { key: "bookPct", label: "Book % at target (100 = sell all)", default: 100, min: 0, max: 100, step: 25, group: "Exit after target", hint: "Share of the position sold when the target is hit. Below 100, the rest keeps running with the trailing rules below" },
  { key: "lockR", label: "After target, stop at entry + N R", default: 0, min: 0, max: 20, step: 0.5, group: "Exit after target", hint: "Where the stop moves once the target is hit (0 = breakeven, 1 = lock 1× the risk as profit)" },
  { key: "trailAtr", label: "Trail: N ATR below the high (0 = off)", default: 0, min: 0, max: 20, step: 0.5, group: "Exit after target", hint: "Remaining shares exit if price falls N × ATR(14) below the highest high since entry" },
  { key: "trailEma", label: "Trail: close below EMA N (0 = off)", default: 0, min: 0, max: 200, int: true, group: "Exit after target", hint: "Remaining shares exit at the close of the first day that closes below this EMA" },
  { key: "cooldownBars", label: "Cooldown after stop loss (bars)", default: 0, min: 0, max: 250, int: true, group: "Protection", hint: "Ignore signals in a stock for N bars after it hits its stop. Cuts repeat entries, but research shows re-entries are not worse trades" },
];

export interface ExecParams {
  riskPerTrade: number;
  maxCapital: number;
  capitalPerTrade: number;
  maxOpenPositions: number;
  chargesPct: number;
  maxHoldDays: number;
  marketSma: number;
  stockSma: number;
  cooldownBars: number;
  bookPct: number;
  lockR: number;
  trailAtr: number;
  trailEma: number;
}

/** "trail" = target was hit, part was booked, and the rest exited via the trailing rules. */
export type ExitReason = "target" | "stop" | "gap-stop" | "gap-target" | "trail" | "time" | "open";

export interface Trade {
  symbol: string;
  entryDate: string;
  entry: number;
  stopLoss: number;
  target: number;
  qty: number;
  exitDate: string;
  exit: number;
  reason: ExitReason;
  bars: number;
  pnl: number;
  pnlPct: number;
  /** P&L in multiples of initial risk */
  r: number;
}

export type SkipReason = "in-position" | "cooldown" | "max-positions" | "no-capital";

export interface Skipped {
  symbol: string;
  date: string;
  reason: SkipReason;
}

/** A trade that *would* happen if the signal is taken; the portfolio pass decides. */
export interface Candidate {
  trade: Trade;
  entryIdx: number;
  exitIdx: number;
  riskPct: number;
}

// ── Market regime ───────────────────────────────────────────────────────────

/** Dates on which the market index closed above its N-period SMA. */
export function marketOkDates(index: Candle[], period: number): Set<string> {
  const s = sma(index.map((c) => c.close), period);
  const ok = new Set<string>();
  index.forEach((c, i) => s[i] != null && c.close > s[i]! && ok.add(c.date));
  return ok;
}

/** Move signals on "bad market" days into `blocked`. `marketOk = null` → filter off. */
export function applyMarketFilter(ev: Evaluation, marketOk: Set<string> | null, period: number): Evaluation {
  if (!marketOk) return ev;
  const signals = ev.signals.slice();
  const blocked = ev.blocked.slice();
  signals.forEach((s, i) => {
    if (s && !marketOk.has(s.date)) {
      signals[i] = null;
      blocked.push({ index: s.index, date: s.date, reason: "market", detail: `NIFTY 50 below its ${period}-SMA` });
    }
  });
  return { ...ev, signals, blocked };
}

/**
 * Block signals where the stock closes at or below its own N-period SMA (or has < N bars of history).
 * `period = 0` → filter off.
 */
export function applyStockTrendFilter(ev: Evaluation, candles: Candle[], period: number): Evaluation {
  if (period <= 0) return ev;
  const s = sma(candles.map((c) => c.close), period);
  const signals = ev.signals.slice();
  const blocked = ev.blocked.slice();
  signals.forEach((sig, i) => {
    if (!sig) return;
    const v = s[sig.index];
    if (v == null || candles[sig.index].close <= v) {
      signals[i] = null;
      blocked.push({
        index: sig.index, date: sig.date, reason: "below-stock-sma",
        detail: v == null ? `less than ${period} days of history` : `close ${candles[sig.index].close.toFixed(2)} below its ${period}-SMA ${v.toFixed(2)}`,
      });
    }
  });
  return { ...ev, signals, blocked };
}

/**
 * Engine settings used before the ₹5L-account defaults (fixed ₹1L per trade, no account limit, 0.1% charges).
 * Research scripts and tests spread this over the defaults so documented results stay reproducible.
 */
export const LEGACY_EXEC = { riskPerTrade: 0, maxCapital: 0, chargesPct: 0.1 } as const;

// ── Position sizing ─────────────────────────────────────────────────────────

/**
 * Shares to buy.
 *  - riskPerTrade > 0: qty = floor(riskPerTrade / (entry − stop)), capped so qty × entry ≤ capitalPerTrade.
 *  - riskPerTrade = 0: qty = floor(capitalPerTrade / entry)  (same capital in every trade).
 */
export function positionQty(entry: number, stopLoss: number, p: Pick<ExecParams, "riskPerTrade" | "capitalPerTrade">): number {
  const byCapital = Math.floor(p.capitalPerTrade / entry);
  if (!(p.riskPerTrade > 0)) return byCapital;
  const perShare = entry - stopLoss;
  if (perShare <= 0) return 0;
  return Math.min(Math.floor(p.riskPerTrade / perShare), byCapital);
}

// ── Trade resolution ────────────────────────────────────────────────────────

interface TrailSeries {
  atr: (number | null)[] | null;
  ema: (number | null)[] | null;
}

function resolve(symbol: string, candles: Candle[], sig: Signal, p: ExecParams, ind: TrailSeries): Candidate | null {
  const qty = positionQty(sig.entry, sig.stopLoss, p);
  if (qty < 1) return null;
  const i = sig.index;
  const risk = sig.entry - sig.stopLoss;
  const bookQty = p.bookPct >= 100 ? qty : Math.floor((qty * p.bookPct) / 100);
  let left = qty, proceeds = 0, stop = sig.stopLoss, booked = false, high = 0;
  let reason: ExitReason = "open", j = i + 1;
  const sell = (px: number, q: number) => { proceeds += px * q; left -= q; };
  /** Target reached: book part, move the stop up for the rest. Returns true when nothing is left. */
  const book = (px: number, why: ExitReason, barHigh: number) => {
    sell(px, bookQty);
    booked = true;
    reason = why;
    stop = Math.max(stop, sig.entry + p.lockR * risk);
    high = barHigh;
    return left === 0;
  };

  for (; j < candles.length; j++) {
    const b = candles[j];
    if (!booked) {
      if (b.open <= stop) { sell(b.open, left); reason = "gap-stop"; break; }
      if (b.open >= sig.target) { if (book(b.open, "gap-target", b.high)) break; }
      else if (b.low <= stop) { sell(stop, left); reason = "stop"; break; }
      else if (b.high >= sig.target) { if (book(sig.target, "target", b.high)) break; }
    } else {
      // Runner: the stop only applies from the bar after it was set.
      if (b.open <= stop) { sell(b.open, left); reason = "trail"; break; }
      if (b.low <= stop) { sell(stop, left); reason = "trail"; break; }
      high = Math.max(high, b.high);
    }
    if (booked) {
      const e = ind.ema?.[j];
      if (p.trailEma > 0 && e != null && b.close < e) { sell(b.close, left); reason = "trail"; break; }
      const a = ind.atr?.[j];
      if (p.trailAtr > 0 && a != null) stop = Math.max(stop, high - p.trailAtr * a);
    }
    if (p.maxHoldDays > 0 && j - i >= p.maxHoldDays) { sell(b.close, left); reason = booked ? "trail" : "time"; break; }
  }
  if (left > 0) { j = candles.length - 1; sell(candles[j].close, left); reason = "open"; }

  const exit = proceeds / qty; // average exit price
  const charges = ((sig.entry * qty + proceeds) * p.chargesPct) / 100 / 2;
  const pnl = proceeds - sig.entry * qty - charges;
  return {
    entryIdx: i,
    exitIdx: j,
    riskPct: sig.riskPct,
    trade: {
      symbol, entryDate: sig.date, entry: sig.entry, stopLoss: sig.stopLoss, target: sig.target, qty,
      exitDate: candles[j].date, exit, reason, bars: j - i, pnl,
      pnlPct: (pnl / (sig.entry * qty)) * 100,
      r: pnl / (risk * qty),
    },
  };
}

/** Every signal in [from, to] resolved as if taken. */
export function candidatesFor(symbol: string, candles: Candle[], signals: (Signal | null)[], p: ExecParams, from: string, to: string): Candidate[] {
  const out: Candidate[] = [];
  const runner = (p.bookPct ?? 100) < 100;
  const ind: TrailSeries = {
    atr: runner && p.trailAtr > 0 ? atr(candles, 14) : null,
    ema: runner && p.trailEma > 0 ? ema(candles.map((c) => c.close), p.trailEma) : null,
  };
  const ep = { ...p, bookPct: p.bookPct ?? 100, lockR: p.lockR ?? 0, trailAtr: p.trailAtr ?? 0, trailEma: p.trailEma ?? 0 };
  for (const s of signals) {
    if (!s || s.date < from || s.date > to) continue;
    const c = resolve(symbol, candles, s, ep, ind);
    if (c) out.push(c);
  }
  return out;
}

/**
 * Portfolio pass across all symbols in date order. Enforces:
 *  - one open position per symbol (a new entry is allowed from the previous exit bar)
 *  - cooldown after a stop loss (per symbol, in bars)
 *  - max open positions overall (same-day ties: tighter stop first)
 */
export function runPortfolio(candidates: Candidate[], p: ExecParams): { trades: Trade[]; skipped: Skipped[] } {
  const sorted = [...candidates].sort((a, b) => a.trade.entryDate.localeCompare(b.trade.entryDate) || a.riskPct - b.riskPct);
  const busyUntil = new Map<string, string>(); // symbol → exit date of current trade ("~" = still open)
  const cooldownUntil = new Map<string, number>(); // symbol → last blocked bar index
  let open: { exit: string; value: number }[] = []; // open positions: exit date + ₹ value at entry
  const trades: Trade[] = [];
  const skipped: Skipped[] = [];

  for (const c of sorted) {
    const t = c.trade;
    const skip = (reason: SkipReason) => skipped.push({ symbol: t.symbol, date: t.entryDate, reason });
    const busy = busyUntil.get(t.symbol);
    if (busy && t.entryDate < busy) { skip("in-position"); continue; }
    if (c.entryIdx <= (cooldownUntil.get(t.symbol) ?? -1)) { skip("cooldown"); continue; }
    open = open.filter((o) => o.exit > t.entryDate);
    if (p.maxOpenPositions > 0 && open.length >= p.maxOpenPositions) { skip("max-positions"); continue; }
    const value = t.entry * t.qty;
    if (p.maxCapital > 0 && open.reduce((a, o) => a + o.value, 0) + value > p.maxCapital) { skip("no-capital"); continue; }

    trades.push(t);
    const exitKey = t.reason === "open" ? "~" : t.exitDate;
    busyUntil.set(t.symbol, exitKey);
    open.push({ exit: exitKey, value });
    if ((t.reason === "stop" || t.reason === "gap-stop") && p.cooldownBars > 0) cooldownUntil.set(t.symbol, c.exitIdx + p.cooldownBars);
  }
  return { trades, skipped };
}

// ── Statistics ──────────────────────────────────────────────────────────────

export interface Summary {
  trades: number;
  closedTrades: number;
  wins: number;
  losses: number;
  winRate: number;
  totalPnl: number;
  avgPnl: number;
  avgR: number;
  profitFactor: number | null;
  maxDrawdown: number;
  avgBars: number;
  bestTrade: number;
  worstTrade: number;
  /** Peak number of positions open at once */
  maxConcurrent: number;
  capitalRequired: number;
  returnOnCapital: number;
  equity: { date: string; value: number }[];
  /** Per calendar year, grouped by EXIT date (when P&L is realised) */
  yearly?: YearStats[];
}

export interface YearStats {
  year: string;
  trades: number;
  wins: number;
  losses: number;
  winRate: number;
  pnl: number;
  avgPnl: number;
  avgR: number;
  profitFactor: number | null;
  /** Largest peak-to-trough fall of cumulative P&L within the year */
  maxDrawdown: number;
  targets: number;
  stops: number;
}

export function yearlyStats(trades: Trade[]): YearStats[] {
  const byYear = new Map<string, Trade[]>();
  for (const t of [...trades].sort((a, b) => a.exitDate.localeCompare(b.exitDate))) {
    const y = t.exitDate.slice(0, 4);
    (byYear.get(y) ?? byYear.set(y, []).get(y)!).push(t);
  }
  return [...byYear].map(([year, list]) => {
    const wins = list.filter((t) => t.pnl > 0);
    const gw = wins.reduce((a, t) => a + t.pnl, 0);
    const gl = -list.filter((t) => t.pnl <= 0).reduce((a, t) => a + t.pnl, 0);
    let eq = 0, peak = 0, dd = 0;
    for (const t of list) { eq += t.pnl; peak = Math.max(peak, eq); dd = Math.max(dd, peak - eq); }
    return {
      year,
      trades: list.length,
      wins: wins.length,
      losses: list.length - wins.length,
      winRate: (wins.length / list.length) * 100,
      pnl: eq,
      avgPnl: eq / list.length,
      avgR: list.reduce((a, t) => a + t.r, 0) / list.length,
      profitFactor: gl > 0 ? gw / gl : null,
      maxDrawdown: dd,
      targets: list.filter((t) => t.reason === "target" || t.reason === "gap-target" || t.reason === "trail").length,
      stops: list.filter((t) => t.reason === "stop" || t.reason === "gap-stop").length,
    };
  });
}

/** Capital needed = peak total value (entry × qty) of positions open at the same time. */
export function summarize(trades: Trade[]): Summary {
  const closed = trades.filter((t) => t.reason !== "open");
  const wins = closed.filter((t) => t.pnl > 0);
  const losses = closed.filter((t) => t.pnl <= 0);
  const grossWin = wins.reduce((a, t) => a + t.pnl, 0);
  const grossLoss = -losses.reduce((a, t) => a + t.pnl, 0);
  const totalPnl = trades.reduce((a, t) => a + t.pnl, 0);

  let eq = 0, peak = 0, maxDd = 0;
  const equity: { date: string; value: number }[] = [];
  for (const t of [...trades].sort((a, b) => a.exitDate.localeCompare(b.exitDate))) {
    eq += t.pnl;
    peak = Math.max(peak, eq);
    maxDd = Math.max(maxDd, peak - eq);
    if (equity.at(-1)?.date === t.exitDate) equity[equity.length - 1].value = eq;
    else equity.push({ date: t.exitDate, value: eq });
  }

  // Exits before entries on the same day (a freed slot can be reused).
  const events = trades.flatMap((t) => [{ d: t.entryDate, k: 1, v: t.entry * t.qty }, { d: t.exitDate, k: -1, v: -t.entry * t.qty }]);
  events.sort((a, b) => a.d.localeCompare(b.d) || a.k - b.k);
  let openCount = 0, maxConcurrent = 0, deployed = 0, capitalRequired = 0;
  for (const e of events) {
    openCount += e.k;
    deployed += e.v;
    maxConcurrent = Math.max(maxConcurrent, openCount);
    capitalRequired = Math.max(capitalRequired, deployed);
  }
  const n = trades.length;

  return {
    trades: n,
    closedTrades: closed.length,
    wins: wins.length,
    losses: losses.length,
    winRate: closed.length ? (wins.length / closed.length) * 100 : 0,
    totalPnl,
    avgPnl: n ? totalPnl / n : 0,
    avgR: n ? trades.reduce((a, t) => a + t.r, 0) / n : 0,
    profitFactor: grossLoss > 0 ? grossWin / grossLoss : null,
    maxDrawdown: maxDd,
    avgBars: n ? trades.reduce((a, t) => a + t.bars, 0) / n : 0,
    bestTrade: n ? Math.max(...trades.map((t) => t.pnl)) : 0,
    worstTrade: n ? Math.min(...trades.map((t) => t.pnl)) : 0,
    maxConcurrent,
    capitalRequired,
    returnOnCapital: capitalRequired ? (totalPnl / capitalRequired) * 100 : 0,
    equity,
    yearly: yearlyStats(trades),
  };
}
