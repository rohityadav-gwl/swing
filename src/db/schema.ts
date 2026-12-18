import {
  customType,
  date,
  doublePrecision,
  index,
  jsonb,
  pgTable,
  primaryKey,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

/** Daily OHLCV cache (one row per NSE symbol per trading day). */
export const candles = pgTable(
  "candles",
  {
    symbol: text("symbol").notNull(),
    date: date("date", { mode: "string" }).notNull(),
    open: doublePrecision("open").notNull(),
    high: doublePrecision("high").notNull(),
    low: doublePrecision("low").notNull(),
    close: doublePrecision("close").notNull(),
    volume: doublePrecision("volume").notNull(),
  },
  (t) => [primaryKey({ columns: [t.symbol, t.date] })],
);

/** Tracks how far back we have data for a symbol and when it was last refreshed. */
export const symbolSync = pgTable("symbol_sync", {
  symbol: text("symbol").primaryKey(),
  firstDate: date("first_date", { mode: "string" }).notNull(),
  lastDate: date("last_date", { mode: "string" }).notNull(),
  syncedAt: timestamp("synced_at", { withTimezone: true }).notNull(),
});

/** Cached index constituents from NSE (refreshed daily). */
export const indexConstituents = pgTable(
  "index_constituents",
  {
    indexCode: text("index_code").notNull(),
    symbol: text("symbol").notNull(),
    company: text("company").notNull(),
    industry: text("industry").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.indexCode, t.symbol] }), index("idx_constituents_code").on(t.indexCode)],
);

/** Saved backtest runs. */
export const backtestRuns = pgTable("backtest_runs", {
  id: serial("id").primaryKey(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  label: text("label").notNull(),
  strategy: text("strategy").notNull().default("sma-bounce"),
  params: jsonb("params").notNull(),
  summary: jsonb("summary").notNull(),
  trades: jsonb("trades").notNull(),
});

/** Trade journal: positions the user actually took (paper or real). */
export const positions = pgTable(
  "positions",
  {
    id: serial("id").primaryKey(),
    symbol: text("symbol").notNull(),
    company: text("company").notNull().default(""),
    industry: text("industry").notNull().default(""),
    strategy: text("strategy").notNull().default("manual"),
    /** Candle date of the strategy signal (null for manual trades) */
    signalDate: date("signal_date", { mode: "string" }),
    entryDate: date("entry_date", { mode: "string" }).notNull(),
    entryPrice: doublePrecision("entry_price").notNull(),
    qty: doublePrecision("qty").notNull(),
    stopLoss: doublePrecision("stop_loss").notNull(),
    /** Stop loss at entry — R multiples are measured against this even after trailing */
    initialStopLoss: doublePrecision("initial_stop_loss"),
    target: doublePrecision("target").notNull(),
    /** Day the stop loss / target were last edited; SL / target alerts only look at prices after it */
    levelsChangedOn: date("levels_changed_on", { mode: "string" }),
    status: text("status").notNull().default("open"), // open | closed
    exitDate: date("exit_date", { mode: "string" }),
    exitPrice: doublePrecision("exit_price"),
    exitReason: text("exit_reason"), // target | stop | manual
    notes: text("notes").notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("idx_positions_status").on(t.status)],
);

/**
 * Strategy signals found by the daily cron job (api/cron/daily), so they are recorded even when nobody opens the app.
 * status: provisional (pre-close scan, today's candle unfinished) → confirmed (still a signal at the close) or dropped.
 */
export const signals = pgTable(
  "signals",
  {
    id: serial("id").primaryKey(),
    market: text("market").notNull(), // stock | crypto
    strategy: text("strategy").notNull(),
    symbol: text("symbol").notNull(),
    company: text("company").notNull().default(""),
    signalDate: date("signal_date", { mode: "string" }).notNull(),
    side: text("side").notNull().default("long"),
    entry: doublePrecision("entry").notNull(),
    stopLoss: doublePrecision("stop_loss").notNull(),
    target: doublePrecision("target").notNull(),
    qty: doublePrecision("qty").notNull(),
    status: text("status").notNull(), // provisional | confirmed | dropped
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("uq_signals_key").on(t.strategy, t.symbol, t.signalDate), index("idx_signals_date").on(t.signalDate)],
);

/**
 * NIFTY options momentum, paper-traded live (api/cron/options): one row per trading day per side (CE / PE).
 * status: no-ref (nothing in ₹50–75 at 9:20) | watching | triggered (price jumped past the limit, waiting) |
 *         filled | closed | no-fill (the DAY entry order never filled)
 */
export const optionPaper = pgTable(
  "option_paper",
  {
    id: serial("id").primaryKey(),
    tradeDate: date("trade_date", { mode: "string" }).notNull(),
    side: text("side").notNull(), // CE | PE
    expiry: date("expiry", { mode: "string" }).notNull(),
    strike: doublePrecision("strike"),
    base: doublePrecision("base"),
    baseTime: text("base_time"),
    trigger: doublePrecision("trigger"),
    limit: doublePrecision("limit_price"),
    status: text("status").notNull(),
    fill: doublePrecision("fill"),
    fillTime: text("fill_time"),
    stopLoss: doublePrecision("stop_loss"),
    qty: doublePrecision("qty").notNull(),
    exitDate: date("exit_date", { mode: "string" }),
    exitTime: text("exit_time"),
    exitPrice: doublePrecision("exit_price"),
    exitReason: text("exit_reason"), // stop | time
    /** Net P&L after charges, ₹ */
    pnl: doublePrecision("pnl"),
    lastPrice: doublePrecision("last_price"),
    lastCheck: timestamp("last_check", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("uq_option_paper_day_side").on(t.tradeDate, t.side), index("idx_option_paper_status").on(t.status)],
);

/**
 * NIFTY overnight hedged option selling, paper-traded live (api/cron/options): one row per trading day.
 * 3:25 PM: sell the ATM option against the day's move, buy the one 200 points further out; exit 9:20 AM next day.
 * status: open | closed | skipped (no trade: NIFTY flat, or no price; see note)
 */
export const optionSpread = pgTable(
  "option_spread",
  {
    id: serial("id").primaryKey(),
    tradeDate: date("trade_date", { mode: "string" }).notNull(),
    direction: text("direction"), // up | down
    side: text("side"), // PE (up day) | CE (down day)
    expiry: date("expiry", { mode: "string" }),
    prevClose: doublePrecision("prev_close"),
    /** NIFTY at 3:25 PM */
    spot: doublePrecision("spot"),
    sellStrike: doublePrecision("sell_strike"),
    buyStrike: doublePrecision("buy_strike"),
    status: text("status").notNull(),
    note: text("note"),
    qty: doublePrecision("qty").notNull(),
    /** Fills, slippage included */
    sellEntry: doublePrecision("sell_entry"),
    buyEntry: doublePrecision("buy_entry"),
    exitDate: date("exit_date", { mode: "string" }),
    exitTime: text("exit_time"),
    /** NIFTY at the 9:20 AM exit */
    exitSpot: doublePrecision("exit_spot"),
    sellExit: doublePrecision("sell_exit"),
    buyExit: doublePrecision("buy_exit"),
    /** Net P&L after charges, ₹ */
    pnl: doublePrecision("pnl"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("uq_option_spread_day").on(t.tradeDate), index("idx_option_spread_status").on(t.status)],
);

/**
 * Intraday option chains of every F&O stock, saved at each 15-minute candle close (api/cron/oi-trap), so the
 * OI trap rules (src/engine/oi-trap.ts) can be studied on real intraday OI later. Nearest (monthly) expiry,
 * strikes within ±10% of the price. `strikes`: deflate-compressed JSON (read it with readSnapshot in lib/oi-trap),
 * one array per strike: [strike, ceOi, ceOiChange, ceLtp, ceVolume, ceBid, ceAsk, peOi, peOiChange, peLtp, peVolume,
 * peBid, peAsk] (OI in contracts; OI change is against yesterday's close). Compressed to fit a free 0.5 GB database.
 */
const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => "bytea" });

export const oiSnapshot = pgTable(
  "oi_snapshot",
  {
    id: serial("id").primaryKey(),
    date: date("date", { mode: "string" }).notNull(),
    /** Candle close "HH:MM" (09:30 … 15:30) */
    slot: text("slot").notNull(),
    symbol: text("symbol").notNull(),
    expiry: date("expiry", { mode: "string" }).notNull(),
    /** NSE's data time "HH:MM:SS" and the stock price then */
    nseTime: text("nse_time").notNull(),
    spot: doublePrecision("spot").notNull(),
    strikes: bytea("strikes").notNull(),
  },
  (t) => [uniqueIndex("uq_oi_snapshot").on(t.date, t.slot, t.symbol), index("idx_oi_snapshot_symbol").on(t.symbol, t.date)],
);

/**
 * OI trap momentum paper trades on F&O stocks (src/engine/oi-trap.ts): one per stock, side and series.
 * status: open | closed. exitReason: stop | trail | time | expiry (no-momentum: the old day-2 rule, before 18 Dec 2026)
 */
export const oiTrap = pgTable(
  "oi_trap",
  {
    id: serial("id").primaryKey(),
    symbol: text("symbol").notNull(),
    direction: text("direction").notNull(), // bull | bear
    side: text("side").notNull(), // CE | PE
    expiry: date("expiry", { mode: "string" }).notNull(),
    /** Yesterday's close, the max OI level and its OI then; the OI and price at the signal */
    prevClose: doublePrecision("prev_close").notNull(),
    level: doublePrecision("level").notNull(),
    levelOiPrev: doublePrecision("level_oi_prev").notNull(),
    levelOiNow: doublePrecision("level_oi_now").notNull(),
    signalDate: date("signal_date", { mode: "string" }).notNull(),
    signalSlot: text("signal_slot").notNull(),
    spot: doublePrecision("spot").notNull(),
    strike: doublePrecision("strike").notNull(),
    qty: doublePrecision("qty").notNull(),
    /** Paper buy (the ask) and the last price then */
    entry: doublePrecision("entry").notNull(),
    entryLtp: doublePrecision("entry_ltp"),
    status: text("status").notNull(),
    /** Highest last price seen while open (how far the move went) */
    peak: doublePrecision("peak"),
    peakDate: date("peak_date", { mode: "string" }),
    lastPrice: doublePrecision("last_price"),
    lastCheck: timestamp("last_check", { withTimezone: true }),
    exitDate: date("exit_date", { mode: "string" }),
    exitTime: text("exit_time"),
    exitPrice: doublePrecision("exit_price"),
    exitReason: text("exit_reason"),
    /** Net P&L after charges, ₹ */
    pnl: doublePrecision("pnl"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  // One open trade per stock and side; after an exit a fresh signal on a later day may open another.
  (t) => [uniqueIndex("uq_oi_trap_open").on(t.symbol, t.side).where(sql`${t.status} = 'open'`), index("idx_oi_trap_status").on(t.status)],
);

/** Small key → JSON store for app bookkeeping (e.g. when each scheduler last called). */
export const appState = pgTable("app_state", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Automatic paper trading of the swing strategies (src/lib/paper.ts), one account each: SMA bounce (₹5L),
 * 52-week high (₹5L), crypto 20-day breakout ($1,000). Separate from the journal (`positions`): never mixed with
 * real trades or their free money. Rows are the engine's replay since go-live, rewritten by the evening job.
 * status: open | closed. `pnl` is net of charges (and funding); for an open trade it is marked at `lastPrice`.
 */
export const paperTrades = pgTable(
  "paper_trades",
  {
    id: serial("id").primaryKey(),
    account: text("account").notNull(), // sma-bounce | breakout-52w | crypto
    market: text("market").notNull(), // stock | crypto
    strategy: text("strategy").notNull(),
    symbol: text("symbol").notNull(),
    company: text("company").notNull().default(""),
    side: text("side").notNull().default("long"),
    entryDate: date("entry_date", { mode: "string" }).notNull(),
    entryPrice: doublePrecision("entry_price").notNull(),
    qty: doublePrecision("qty").notNull(),
    /** Stop loss at entry (after the target is booked the rest trails; see legs) */
    stopLoss: doublePrecision("stop_loss").notNull(),
    target: doublePrecision("target").notNull(),
    status: text("status").notNull(),
    exitDate: date("exit_date", { mode: "string" }),
    /** Average exit price over all legs */
    exitPrice: doublePrecision("exit_price"),
    exitReason: text("exit_reason"), // target | stop | gap-stop | gap-target | trail | time | liquidated
    pnl: doublePrecision("pnl").notNull(),
    /** Funding paid (+) or received (−), crypto only, already in pnl */
    funding: doublePrecision("funding"),
    /** Every sale in order (engine TradeLeg[]); an open trade ends with an "open" leg marked at the last close */
    legs: jsonb("legs").notNull(),
    lastPrice: doublePrecision("last_price").notNull(),
    lastDate: date("last_date", { mode: "string" }).notNull(),
    /** First run whose replay no longer had this trade (data revision); kept as recorded, never deleted */
    missingSince: date("missing_since", { mode: "string" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("uq_paper_trades_key").on(t.account, t.symbol, t.entryDate), index("idx_paper_trades_account").on(t.account)],
);
