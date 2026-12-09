/**
 * Each stock strategy has its own account (₹5L each). Money in use = open journal trades tagged with that strategy;
 * manual trades belong to no strategy and are not counted.
 */

export interface StrategyCapital {
  total: number;
  used: number;
  free: number;
  open: number;
  /** Full-size positions (max per position) that still fit */
  room: number;
}

export function strategyCapital(
  open: { strategy: string; entryPrice: number; qty: number }[], strategy: string, total: number, maxPerPosition: number,
): StrategyCapital {
  const mine = open.filter((p) => p.strategy === strategy);
  const used = mine.reduce((a, p) => a + p.entryPrice * p.qty, 0);
  const free = Math.max(0, total - used);
  return { total, used, free, open: mine.length, room: Math.floor(free / maxPerPosition) };
}

/**
 * Which signals the free money can buy, taken in the order given (tightest stop first, as in the backtest).
 * A signal that does not fit is skipped and later, smaller ones may still fit.
 */
export function fitSignals(values: number[], free: number): boolean[] {
  let left = free;
  return values.map((v) => {
    if (v > left) return false;
    left -= v;
    return true;
  });
}
