import type { Quote } from "@/lib/quotes";

export interface PositionView {
  id: number;
  symbol: string;
  company: string;
  industry: string;
  strategy: string;
  signalDate: string | null;
  entryDate: string;
  entryPrice: number;
  qty: number;
  stopLoss: number;
  initialStopLoss: number | null;
  target: number;
  status: "open" | "closed";
  exitDate: string | null;
  exitPrice: number | null;
  exitReason: string | null;
  notes: string;
  quote: Quote | null;
  mark: number;
  /** Before charges */
  grossPnl: number;
  /** Delivery charges (estimate if sold at the mark for open trades) */
  charges: number;
  /** After charges */
  pnl: number;
  pnlPct: number;
  r: number;
  daysHeld: number;
  alert: { type: "stop" | "target"; date: string; price: number } | null;
}

export interface MarketData {
  indices: { symbol: string; name: string; quote: Quote | null }[];
  nifty: { date: string; close: number; sma50: number | null; sma200: number | null; above50: boolean; above200: boolean; spark: { date: string; value: number }[] } | null;
}

export interface ScanHit {
  symbol: string;
  company: string;
  industry: string;
  date: string;
  entry: number;
  stopLoss: number;
  target: number;
  riskPct: number;
  qty: number;
  lastClose: number;
  barsAgo: number;
  status: string;
  side?: "long" | "short";
  /** Pre-close scan: today's candle isn't finished, the signal can still change before 15:30 */
  provisional?: boolean;
}

export interface ScanData {
  scanned: number;
  market: { date: string; close: number; sma: number; ok: boolean } | null;
  marketName?: string;
  marketSma: number;
  breadth: { above50: number; above200: number; advancers: number; counted: number };
  results: ScanHit[];
  filtered: { symbol: string; industry: string; date: string; reason: string; detail: string }[];
  errors: { symbol: string; error: string }[];
}
