import type { Candle } from "@/lib/types";

export type { Candle };

/** Flat numeric parameter map. Every strategy/engine setting is a number (0 = off for toggles). */
export type Params = Record<string, number>;

/** Declarative parameter definition — drives form rendering, defaults and server-side validation. */
export interface ParamDef {
  key: string;
  label: string;
  default: number;
  min?: number;
  max?: number;
  step?: number;
  /** Must be an integer */
  int?: boolean;
  hint?: string;
  /** UI grouping, e.g. "Setup", "Risk", "Sideways protection" */
  group?: string;
  /** Show as buttons instead of a number box */
  choices?: { value: number; label: string }[];
  /** Only shown (and only used) when another setting meets this condition, e.g. trailing only when not selling all at the target */
  showIf?: { key: string; op: ">" | "<" | "!="; value: number };
}

/** Is this setting relevant given the other settings? */
export function isShown(d: ParamDef, p: Params): boolean {
  if (!d.showIf) return true;
  const v = p[d.showIf.key];
  if (v == null) return true;
  return d.showIf.op === ">" ? v > d.showIf.value : d.showIf.op === "<" ? v < d.showIf.value : v !== d.showIf.value;
}

/** A long entry produced by a strategy on bar `index` (entry at that bar's close). */
export interface Signal {
  /** "short": profit when price falls; stop above entry, target below. Default long. */
  side?: "long" | "short";
  index: number;
  date: string;
  entry: number;
  stopLoss: number;
  target: number;
  /** |entry − SL| / entry, in % */
  riskPct: number;
}

/** A setup that matched the core rules but was rejected by a filter. */
export interface Blocked {
  index: number;
  date: string;
  /** Machine-readable reason, e.g. "market", "flat-sma" */
  reason: string;
  detail: string;
}

/** A line to draw on the price chart (e.g. an SMA). */
export interface Overlay {
  id: string;
  label: string;
  color: string;
  points: { time: string; value: number }[];
}

export interface Evaluation {
  /** One entry per candle: the signal on that bar, or null */
  signals: (Signal | null)[];
  blocked: Blocked[];
  overlays: Overlay[];
}
