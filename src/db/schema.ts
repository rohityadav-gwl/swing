import {
  date,
  doublePrecision,
  index,
  jsonb,
  pgTable,
  primaryKey,
  serial,
  text,
  timestamp,
} from "drizzle-orm/pg-core";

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
