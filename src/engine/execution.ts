/**
 * Strategy-agnostic execution: turns signals into trades.
 * Entry at the signal bar's close; exit at stop / target / time; gaps fill at the open;
 * if stop and target are both inside one bar the stop is assumed first (conservative).
 */
import { atr, ema, sma } from "./indicators";
import type { Candle, Evaluation, ParamDef, Signal } from "./types";

export const EXEC_PARAMS: ParamDef[] = [
  { key: "riskPerTrade", label: "Risk per trade (0 = fixed capital)", default: 5000, min: 0, step: 500, group: "Position", hint: "Rupees lost if the stop loss is hit. qty = risk ÷ (entry − stop loss), so every losing trade costs about the same. 0 = put the same capital into every trade instead" },
  { key: "capitalPerTrade", label: "Capital per trade (max with risk sizing)", default: 100000, min: 1, step: 10000, group: "Position", hint: "Fixed-capital mode: the amount in every trade. Risk-sizing mode: the most any one position may be worth, so a very tight stop cannot create a huge position" },
  { key: "maxCapital", label: "Total capital (0 = no limit)", default: 500000, min: 0, step: 50000, group: "Position", hint: "Your account size. A signal is skipped if buying it would push the money in open trades above this amount" },
  { key: "maxOpenPositions", label: "Max open positions (0 = no limit)", default: 0, min: 0, max: 500, int: true, group: "Position", hint: "Portfolio cap. When full, new signals are skipped (tighter-stop signals are taken first on the same day)" },
  { key: "chargesPct", label: "Charges % (round trip)", default: 0.25, min: 0, max: 5, step: 0.05, group: "Position", hint: "Delivery trades in India: STT 0.1% each side, stamp duty, exchange fees, DP charges and GST come to about 0.25% round trip" },
  { key: "maxHoldDays", label: "Max hold days (0 = off)", default: 0, min: 0, max: 1000, int: true, group: "Position" },
  { key: "marketSma", label: "Market filter: index trend SMA (0 = off)", default: 50, min: 0, max: 400, int: true, group: "Protection", hint: "Stocks: buy only when NIFTY 50 closes above this SMA. Crypto: longs only when Bitcoin is above it, shorts only when below. The most consistent protection found in research" },
  { key: "stockSma", label: "Stock must be above its SMA (0 = off)", default: 0, min: 0, max: 400, int: true, group: "Protection", hint: "Optional. Set 200 to ignore stocks closing below their own 200-day SMA. Off by default: in backtests it cut profit about 20–35% and only lowered drawdown in 2017–22" },
  { key: "bookPct", label: "How to exit", default: 100, min: 0, max: 100, step: 25, group: "Exit", choices: [{ value: 100, label: "Sell all at the target" }, { value: 50, label: "Sell half, trail the rest" }], hint: "Share of the position sold when the target is hit. Below 100, the rest keeps running with the trailing rules below" },
  { key: "lockR", label: "Then move the stop for the rest to entry + N R (0 = breakeven)", default: 0, min: 0, max: 20, step: 0.5, group: "Exit", showIf: { key: "bookPct", op: "<", value: 100 },  hint: "Where the stop moves once the target is hit (0 = breakeven, 1 = lock 1× the risk as profit)" },
  { key: "trailAtr", label: "Trail: N ATR below the high (0 = off)", default: 0, min: 0, max: 20, step: 0.5, group: "Exit", showIf: { key: "bookPct", op: "<", value: 100 },  hint: "Remaining shares exit if price falls N × ATR(14) below the highest high since entry" },
  { key: "trailEma", label: "Trail the rest: exit on a close below EMA N (0 = off)", default: 0, min: 0, max: 200, int: true, group: "Exit", showIf: { key: "bookPct", op: "<", value: 100 },  hint: "Remaining shares exit at the close of the first day that closes below this EMA" },
  { key: "direction", label: "Trade direction", default: 1, min: -1, max: 1, int: true, group: "Leverage & direction", choices: [{ value: 1, label: "Long only" }, { value: -1, label: "Short only" }, { value: 0, label: "Long & short" }], hint: "Long = profit when price rises. Short = profit when price falls. Research: long only did best on BTC, ETH and gold" },
  { key: "leverage", label: "Leverage", default: 1, min: 1, max: 100, step: 1, group: "Leverage & direction", choices: [1, 2, 3, 5, 10, 20].map((v) => ({ value: v, label: `${v}×` })), hint: "Leverage does not change how much you lose on a stop (that is the risk per trade). It sets how much margin a trade locks up and where liquidation sits: higher leverage = liquidation closer, so wide-stop setups are skipped" },
  { key: "maintenanceMarginPct", label: "Maintenance margin %", default: 0.5, min: 0, max: 10, step: 0.1, group: "Leverage & direction", showIf: { key: "leverage", op: ">", value: 1 }, hint: "Liquidation happens about (100 ÷ leverage − this)% away from entry. Signals whose stop is beyond that are skipped" },
  { key: "qtyStep", label: "Quantity step", default: 1, min: 0.000001, step: 0.0001, group: "Leverage & direction", hint: "Smallest tradable unit: 1 share for stocks, 0.0001 for crypto" },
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
  direction: number;
  leverage: number;
  maintenanceMarginPct: number;
  qtyStep: number;
  bookPct: number;
  lockR: number;
  trailAtr: number;
  trailEma: number;
}

/** "trail" = target was hit, part was booked, and the rest exited via the trailing rules. */
export type ExitReason = "target" | "stop" | "gap-stop" | "gap-target" | "trail" | "time" | "open" | "liquidated";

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
  /** Absent = long (all trades before short support) */
  side?: "long" | "short";
  /** Funding paid (+) or received (−) while holding a perpetual future, already included in pnl */
  funding?: number;
  /** Every sale in order (one leg for a plain exit; two or more when part is booked at the target and the rest trails) */
  legs?: TradeLeg[];
}

/** One sale (or buy-back for a short) that closed part or all of a position. */
export interface TradeLeg {
  date: string;
  price: number;
  qty: number;
  /** Why this part was closed */
  why: "target" | "gap-target" | "stop" | "gap-stop" | "breakeven-stop" | "trail-ema" | "trail-atr" | "time" | "liquidated" | "open";
  /** Stop in force for the rest after this leg (set when the target is booked) */
  newStop?: number;
  /** Trailing EMA value on the exit candle (why = "trail-ema") */
  ema?: number;
}

export type SkipReason = "in-position" | "cooldown" | "max-positions" | "no-capital";

const isShort = (s: { side?: string }) => s.side === "short";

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

/**
 * Market regime filter. Longs only on days the market index closed above its SMA; shorts only on days it
 * closed at or below it. `marketOk = null` → filter off. `marketName` is used in the explanation.
 */
export function applyMarketFilter(ev: Evaluation, marketOk: Set<string> | null, period: number, marketName = "NIFTY 50"): Evaluation {
  if (!marketOk) return ev;
  const signals = ev.signals.slice();
  const blocked = ev.blocked.slice();
  signals.forEach((s, i) => {
    if (!s) return;
    const up = marketOk.has(s.date);
    if (isShort(s) ? up : !up) {
      signals[i] = null;
      blocked.push({ index: s.index, date: s.date, reason: "market", detail: `${marketName} ${isShort(s) ? "above" : "below"} its ${period}-SMA` });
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
    const close = candles[sig.index].close;
    // Longs need the close above the SMA; shorts need it below.
    if (v == null || (isShort(sig) ? close >= v : close <= v)) {
      signals[i] = null;
      blocked.push({
        index: sig.index, date: sig.date, reason: "below-stock-sma",
        detail: v == null ? `less than ${period} days of history` : `close ${close.toFixed(2)} ${isShort(sig) ? "above" : "below"} its ${period}-SMA ${v.toFixed(2)}`,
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
export function positionQty(
  entry: number,
  stopLoss: number,
  p: Pick<ExecParams, "riskPerTrade" | "capitalPerTrade"> & Partial<Pick<ExecParams, "leverage" | "qtyStep">>,
): number {
  const step = p.qtyStep && p.qtyStep > 0 ? p.qtyStep : 1;
  const lev = p.leverage && p.leverage > 1 ? p.leverage : 1;
  // Round away float noise (3 × 0.1 = 0.30000000000000004) so fractional quantities display and compare cleanly.
  const floorStep = (x: number) => roundQty(Math.floor(x / step + 1e-9) * step);
  // capitalPerTrade = most MARGIN one position may use; with leverage it controls lev × that in value.
  const byCapital = floorStep((p.capitalPerTrade * lev) / entry);
  if (!(p.riskPerTrade > 0)) return byCapital;
  const perShare = Math.abs(entry - stopLoss);
  if (perShare <= 0) return 0;
  return Math.min(floorStep(p.riskPerTrade / perShare), byCapital);
}

const roundQty = (q: number) => Math.round(q * 1e8) / 1e8;

/** Fraction of the entry price at which a leveraged position is liquidated (≈ 1/leverage − maintenance). */
export function liquidationDistance(p: Pick<ExecParams, "leverage" | "maintenanceMarginPct">): number | null {
  if (!(p.leverage > 1)) return null;
  return 1 / p.leverage - (p.maintenanceMarginPct ?? 0) / 100;
}

/** Skip signals whose stop is at or beyond the liquidation price (the exchange would close the trade first). */
export function applyLeverageFilter(ev: Evaluation, p: Pick<ExecParams, "leverage" | "maintenanceMarginPct">): Evaluation {
  const d = liquidationDistance(p);
  if (d == null) return ev;
  const signals = ev.signals.slice();
  const blocked = ev.blocked.slice();
  signals.forEach((s, i) => {
    if (s && s.riskPct / 100 >= d) {
      signals[i] = null;
      blocked.push({ index: s.index, date: s.date, reason: "liquidation", detail: `stop ${s.riskPct.toFixed(1)}% away, but ${p.leverage}× leverage liquidates at about ${(d * 100).toFixed(1)}%` });
    }
  });
  return { ...ev, signals, blocked };
}

// ── Trade resolution ────────────────────────────────────────────────────────

interface TrailSeries {
  atr: (number | null)[] | null;
  ema: (number | null)[] | null;
}

/** Price-negated copy: a short on these candles behaves exactly like a long (high ↔ −low). */
function mirror(c: Candle[]): Candle[] {
  return c.map((x) => ({ ...x, open: -x.open, high: -x.low, low: -x.high, close: -x.close }));
}

/**
 * Resolve one trade. Shorts are resolved as longs on mirrored candles (see `mirror`), so every exit rule —
 * gaps, same-bar stop-first, booking, trailing, time exit, liquidation — is shared by both sides.
 * `funding` = sum of funding rates per date (perpetuals); longs pay positive rates, shorts receive them.
 */
function resolve(symbol: string, candles: Candle[], sig: Signal, p: ExecParams, ind: TrailSeries, funding?: Map<string, number>): Candidate | null {
  const short = isShort(sig);
  const absEntry = sig.entry, absStop = sig.stopLoss, absTarget = sig.target;
  const qty = positionQty(absEntry, absStop, p);
  if (!(qty > 0)) return null;
  if (short) {
    candles = mirror(candles);
    sig = { ...sig, entry: -absEntry, stopLoss: -absStop, target: -absTarget };
  }
  const liqD = liquidationDistance(p);
  const liq = liqD == null ? -Infinity : sig.entry - Math.abs(sig.entry) * liqD;
  const step = p.qtyStep && p.qtyStep > 0 ? p.qtyStep : 1;
  const i = sig.index;
  const risk = sig.entry - sig.stopLoss;
  const bookQty = p.bookPct >= 100 ? qty : roundQty(Math.floor((qty * p.bookPct) / 100 / step + 1e-9) * step);
  let left = qty, proceeds = 0, stop = sig.stopLoss, booked = false, high = 0, atrStop = false;
  let reason: ExitReason = "open", j = i + 1;
  const legs: TradeLeg[] = [];
  const sell = (px: number, q: number, why: TradeLeg["why"], extra: Partial<TradeLeg> = {}) => {
    proceeds += px * q;
    left -= q;
    legs.push({ date: candles[j].date, price: Math.abs(px), qty: q, why, ...extra });
  };
  const emaAt = (k: number) => { const e = ind.ema?.[k]; return e == null ? null : short ? -e : e; }; // mirrored for shorts
  /** Target reached: book part, move the stop up for the rest. Returns true when nothing is left. */
  const book = (px: number, why: ExitReason, barHigh: number) => {
    booked = true;
    reason = why;
    stop = Math.max(stop, sig.entry + p.lockR * risk);
    sell(px, Math.min(bookQty, left), why === "gap-target" ? "gap-target" : "target", { newStop: Math.abs(stop) });
    high = barHigh;
    return left <= 1e-9;
  };

  for (; j < candles.length; j++) {
    const b = candles[j];
    // Leveraged position gapping through the liquidation price: the exchange closes it there.
    if (b.open <= liq) { sell(liq, left, "liquidated"); reason = "liquidated"; break; }
    if (!booked) {
      if (b.open <= stop) { sell(b.open, left, "gap-stop"); reason = "gap-stop"; break; }
      if (b.open >= sig.target) { if (book(b.open, "gap-target", b.high)) break; }
      else if (b.low <= stop) { sell(stop, left, "stop"); reason = "stop"; break; }
      else if (b.high >= sig.target) { if (book(sig.target, "target", b.high)) break; }
    } else {
      // Runner: the stop only applies from the bar after it was set.
      const why = atrStop ? "trail-atr" : "breakeven-stop";
      if (b.open <= stop) { sell(b.open, left, why); reason = "trail"; break; }
      if (b.low <= stop) { sell(stop, left, why); reason = "trail"; break; }
      high = Math.max(high, b.high);
    }
    if (booked) {
      const e = emaAt(j);
      if (p.trailEma > 0 && e != null && b.close < e) { sell(b.close, left, "trail-ema", { ema: Math.abs(e) }); reason = "trail"; break; }
      const a = ind.atr?.[j];
      if (p.trailAtr > 0 && a != null && high - p.trailAtr * a > stop) { stop = high - p.trailAtr * a; atrStop = true; }
    }
    if (p.maxHoldDays > 0 && j - i >= p.maxHoldDays) { sell(b.close, left, "time"); reason = booked ? "trail" : "time"; break; }
  }
  if (left > 1e-9) { j = candles.length - 1; sell(candles[j].close, left, "open"); reason = "open"; }

  // proceeds / entry are negative for shorts (mirrored); charges use real (absolute) values.
  const exit = Math.abs(proceeds / qty); // average exit price
  const notional = absEntry * qty;
  const charges = ((notional + Math.abs(proceeds)) * p.chargesPct) / 100 / 2;
  let fundingPaid = 0;
  if (funding) for (let k = i + 1; k <= j; k++) fundingPaid += (funding.get(candles[k].date) ?? 0) * notional * (short ? -1 : 1);
  const pnl = proceeds - sig.entry * qty - charges - fundingPaid;
  return {
    entryIdx: i,
    exitIdx: j,
    riskPct: sig.riskPct,
    trade: {
      symbol, entryDate: sig.date, entry: absEntry, stopLoss: absStop, target: absTarget, qty,
      exitDate: candles[j].date, exit, reason, bars: j - i, pnl,
      pnlPct: (pnl / notional) * 100,
      r: pnl / (risk * qty),
      ...(short ? { side: "short" as const } : {}),
      ...(funding ? { funding: fundingPaid } : {}),
      legs,
    },
  };
}

/**
 * Every signal in [from, to] resolved as if taken. `p.direction` picks sides (1 long, −1 short, 0 both).
 * `funding` (optional): date → summed funding rate that day, for perpetual futures.
 */
export function candidatesFor(
  symbol: string, candles: Candle[], signals: (Signal | null)[], p: ExecParams, from: string, to: string,
  funding?: Map<string, number>,
): Candidate[] {
  const out: Candidate[] = [];
  const runner = (p.bookPct ?? 100) < 100;
  const ind: TrailSeries = {
    atr: runner && p.trailAtr > 0 ? atr(candles, 14) : null,
    ema: runner && p.trailEma > 0 ? ema(candles.map((c) => c.close), p.trailEma) : null,
  };
  const ep = { ...p, bookPct: p.bookPct ?? 100, lockR: p.lockR ?? 0, trailAtr: p.trailAtr ?? 0, trailEma: p.trailEma ?? 0 };
  const dir = p.direction ?? 1;
  for (const s of signals) {
    if (!s || s.date < from || s.date > to) continue;
    if ((dir === 1 && isShort(s)) || (dir === -1 && !isShort(s))) continue;
    const c = resolve(symbol, candles, s, ep, ind, funding);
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
    const value = (t.entry * t.qty) / (p.leverage > 1 ? p.leverage : 1); // margin locked by this position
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
