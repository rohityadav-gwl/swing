import "server-only";
import { desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { positions } from "@/db/schema";
import { getCandles, istNow } from "./candles";
import { deliveryCharges } from "./charges";
import { getQuotes, type Quote } from "./quotes";
import type { Candle } from "./types";

export type PositionRow = typeof positions.$inferSelect;

export interface PositionView extends PositionRow {
  quote: Quote | null;
  /** Live price for open trades, exit price for closed ones */
  mark: number;
  /** (mark − entry) × qty, before charges */
  grossPnl: number;
  /** Delivery charges (STT, stamp duty, exchange, SEBI, GST, DP). Open trades: estimate if sold at the mark */
  charges: number;
  /** Net P&L after charges */
  pnl: number;
  pnlPct: number;
  r: number;
  daysHeld: number;
  /** For open trades: has a daily candle (or today's range) touched SL / target since entry? */
  alert: { type: "stop" | "target"; date: string; price: number } | null;
}

const daysBetween = (a: string, b: string) => Math.max(0, Math.round((new Date(b).getTime() - new Date(a).getTime()) / 86400000));

type AlertInput = Pick<PositionRow, "entryDate" | "stopLoss" | "target" | "levelsChangedOn">;

/**
 * First stop-loss / target touch. Only prices after the entry day — and after the day the levels were last
 * edited — count: a stop trailed up to breakeven must not "hit" on a dip from before it was moved.
 * On that day itself the day's high / low may predate the change, so only the current price is used.
 */
export function findAlert(p: AlertInput, candles: Candle[], q: Quote | null, today: string): PositionView["alert"] {
  const since = p.levelsChangedOn && p.levelsChangedOn > p.entryDate ? p.levelsChangedOn : p.entryDate;
  for (const c of candles) {
    if (c.date <= since) continue;
    if (c.low <= p.stopLoss) return { type: "stop", date: c.date, price: Math.min(c.open, p.stopLoss) };
    if (c.high >= p.target) return { type: "target", date: c.date, price: Math.max(c.open, p.target) };
  }
  if (!q) return null;
  const low = since >= today ? q.price : q.dayLow;
  const high = since >= today ? q.price : q.dayHigh;
  // A gap through the level fills worse than it: the day never traded above `high` (stop) or below `low` (target).
  if (low <= p.stopLoss) return { type: "stop", date: today, price: Math.min(p.stopLoss, high) };
  if (high >= p.target) return { type: "target", date: today, price: Math.max(p.target, low) };
  return null;
}

async function detectAlert(p: PositionRow, q: Quote | null): Promise<PositionView["alert"]> {
  let candles: Candle[] = [];
  try {
    candles = await getCandles(p.symbol, p.entryDate);
  } catch {
    /* fall back to the live check */
  }
  return findAlert(p, candles, q, istNow().date);
}

export async function listPositions(): Promise<PositionView[]> {
  if (!db) return [];
  const rows = await db.select().from(positions).orderBy(desc(positions.createdAt));
  const open = rows.filter((r) => r.status === "open");
  const quotes = await getQuotes(open.map((r) => r.symbol));
  const today = istNow().date;
  return Promise.all(
    rows.map(async (p) => {
      const quote = quotes[p.symbol] ?? null;
      const mark = p.status === "closed" ? p.exitPrice! : (quote?.price ?? p.entryPrice);
      const grossPnl = (mark - p.entryPrice) * p.qty;
      const charges = deliveryCharges(p.qty, p.entryPrice, mark).total;
      const pnl = grossPnl - charges;
      const risk = (p.entryPrice - (p.initialStopLoss ?? p.stopLoss)) * p.qty;
      return {
        ...p,
        quote,
        mark,
        grossPnl,
        charges,
        pnl,
        pnlPct: (pnl / (p.entryPrice * p.qty)) * 100,
        r: risk > 0 ? pnl / risk : 0,
        daysHeld: daysBetween(p.entryDate, p.exitDate ?? today),
        alert: p.status === "open" ? await detectAlert(p, quote) : null,
      };
    }),
  );
}

export async function getPosition(id: number) {
  if (!db) return null;
  const [row] = await db.select().from(positions).where(eq(positions.id, id));
  return row ?? null;
}
