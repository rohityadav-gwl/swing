import { spreadPnl } from "@/engine/options-spread";

/** Performance report of the overnight spread paper trades (pure, so it is unit-tested apart from the database). */

export interface SpreadRow {
  tradeDate: string;
  direction: string | null;
  status: string;
  qty: number;
  sellEntry: number | null;
  buyEntry: number | null;
  sellExit: number | null;
  buyExit: number | null;
  exitDate: string | null;
  pnl: number | null;
}

export interface SpreadGroup {
  trades: number;
  wins: number;
  winRate: number;
  net: number;
  gross: number;
  charges: number;
  avg: number;
  profitFactor: number | null;
  /** Largest fall of the running total from its previous high, ₹ (≤ 0) */
  maxDrawdown: number;
}

export interface SpreadStats extends SpreadGroup {
  best: number;
  worst: number;
  avgCredit: number;
  open: number;
  skipped: number;
  byDirection: Record<"up" | "down", SpreadGroup>;
  byMonth: ({ month: string } & SpreadGroup)[];
  byWeekday: ({ weekday: string } & SpreadGroup)[];
  equity: { date: string; value: number }[];
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const pnlOf = (r: SpreadRow) => r.pnl ?? 0;
export const spreadGross = (r: SpreadRow) =>
  r.sellEntry == null || r.sellExit == null || r.buyEntry == null || r.buyExit == null
    ? 0 : spreadPnl(r.qty, r.sellEntry, r.sellExit, r.buyEntry, r.buyExit).gross;

function group(rows: SpreadRow[]): SpreadGroup {
  const net = rows.reduce((a, r) => a + pnlOf(r), 0);
  const gross = rows.reduce((a, r) => a + spreadGross(r), 0);
  const won = rows.filter((r) => pnlOf(r) > 0).reduce((a, r) => a + pnlOf(r), 0);
  const lost = -rows.filter((r) => pnlOf(r) <= 0).reduce((a, r) => a + pnlOf(r), 0);
  const wins = rows.filter((r) => pnlOf(r) > 0).length;
  let run = 0, peak = 0, maxDrawdown = 0;
  for (const r of rows) {
    run += pnlOf(r);
    peak = Math.max(peak, run);
    maxDrawdown = Math.min(maxDrawdown, run - peak);
  }
  return {
    trades: rows.length, wins, winRate: rows.length ? (wins / rows.length) * 100 : 0,
    net, gross, charges: gross - net, avg: rows.length ? net / rows.length : 0,
    profitFactor: lost > 0 ? won / lost : null, maxDrawdown,
  };
}

function groupBy(rows: SpreadRow[], key: (r: SpreadRow) => string): [string, SpreadRow[]][] {
  const m = new Map<string, SpreadRow[]>();
  for (const r of rows) m.set(key(r), [...(m.get(key(r)) ?? []), r]);
  return [...m];
}

export function spreadStats(rows: SpreadRow[]): SpreadStats {
  const closed = rows.filter((r) => r.status === "closed")
    .sort((a, b) => (a.exitDate ?? "").localeCompare(b.exitDate ?? "") || a.tradeDate.localeCompare(b.tradeDate));
  const pnls = closed.map(pnlOf);
  const traded = rows.filter((r) => r.sellEntry != null && r.buyEntry != null);
  const equity: SpreadStats["equity"] = [];
  let run = 0;
  for (const r of closed) {
    run += pnlOf(r);
    const date = r.exitDate ?? r.tradeDate;
    if (equity.at(-1)?.date === date) equity[equity.length - 1].value = run;
    else equity.push({ date, value: run });
  }
  return {
    ...group(closed),
    best: pnls.length ? Math.max(...pnls) : 0,
    worst: pnls.length ? Math.min(...pnls) : 0,
    avgCredit: traded.length ? traded.reduce((a, r) => a + (r.sellEntry! - r.buyEntry!), 0) / traded.length : 0,
    open: rows.filter((r) => r.status === "open").length,
    skipped: rows.filter((r) => r.status === "skipped").length,
    byDirection: { up: group(closed.filter((r) => r.direction === "up")), down: group(closed.filter((r) => r.direction === "down")) },
    byMonth: groupBy(closed, (r) => (r.exitDate ?? r.tradeDate).slice(0, 7)).sort(([a], [b]) => b.localeCompare(a)).map(([month, rs]) => ({ month, ...group(rs) })),
    byWeekday: groupBy(closed, (r) => WEEKDAYS[new Date(`${r.tradeDate}T00:00:00Z`).getUTCDay()])
      .sort(([a], [b]) => WEEKDAYS.indexOf(a) - WEEKDAYS.indexOf(b)).map(([weekday, rs]) => ({ weekday, ...group(rs) })),
    equity,
  };
}
