/** Performance report of the NIFTY options paper trades (pure, so it is unit-tested apart from the database). */

export interface PaperRow {
  tradeDate: string;
  side: string;
  status: string;
  qty: number;
  fill: number | null;
  exitDate: string | null;
  exitPrice: number | null;
  exitReason: string | null;
  pnl: number | null;
}

export interface GroupStats {
  trades: number;
  wins: number;
  winRate: number;
  /** After charges and slippage */
  net: number;
  /** (sell − buy) × qty, before charges (slippage is already in the prices) */
  gross: number;
  charges: number;
  avg: number;
  /** Money won ÷ money lost; null when nothing was lost */
  profitFactor: number | null;
  /** Largest fall of the running total from its previous high, ₹ (≤ 0) */
  maxDrawdown: number;
}

export interface OptionStats extends GroupStats {
  avgWin: number;
  avgLoss: number;
  best: number;
  worst: number;
  /** Average of each trade's P&L ÷ money paid for it, % */
  avgReturnPct: number;
  maxWinStreak: number;
  maxLossStreak: number;
  /** Most money paid for options bought on one day (CE + PE), ₹: what the account needed */
  capital: number;
  returnOnCapital: number;
  /** Options picked at 9:20 / bought after the +50% trigger / days a side had no option in range */
  picks: number;
  bought: number;
  noRef: number;
  open: number;
  bySide: Record<"CE" | "PE", GroupStats>;
  byExit: Record<"stop" | "time", GroupStats>;
  byMonth: ({ month: string } & GroupStats)[];
  byWeekday: ({ weekday: string } & GroupStats)[];
  /** Running net P&L, one point per exit date */
  equity: { date: string; value: number }[];
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const pnlOf = (r: PaperRow) => r.pnl ?? 0;
const grossOf = (r: PaperRow) => ((r.exitPrice ?? 0) - (r.fill ?? 0)) * r.qty;

/** `rows` must be closed trades in exit order. */
function group(rows: PaperRow[]): GroupStats {
  const net = rows.reduce((a, r) => a + pnlOf(r), 0);
  const gross = rows.reduce((a, r) => a + grossOf(r), 0);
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

function groupBy<K extends string>(rows: PaperRow[], key: (r: PaperRow) => K): Map<K, PaperRow[]> {
  const m = new Map<K, PaperRow[]>();
  for (const r of rows) m.set(key(r), [...(m.get(key(r)) ?? []), r]);
  return m;
}

export function optionStats(rows: PaperRow[]): OptionStats {
  const closed = rows
    .filter((r) => r.status === "closed")
    .sort((a, b) => (a.exitDate ?? "").localeCompare(b.exitDate ?? "") || a.tradeDate.localeCompare(b.tradeDate) || a.side.localeCompare(b.side));
  const pnls = closed.map(pnlOf);
  const winners = pnls.filter((p) => p > 0);
  const losers = pnls.filter((p) => p <= 0);

  let maxWinStreak = 0, maxLossStreak = 0, w = 0, l = 0;
  for (const p of pnls) {
    if (p > 0) { w++; l = 0; } else { l++; w = 0; }
    maxWinStreak = Math.max(maxWinStreak, w);
    maxLossStreak = Math.max(maxLossStreak, l);
  }

  const equity: OptionStats["equity"] = [];
  let run = 0;
  for (const r of closed) {
    run += pnlOf(r);
    const date = r.exitDate ?? r.tradeDate;
    if (equity.at(-1)?.date === date) equity[equity.length - 1].value = run;
    else equity.push({ date, value: run });
  }

  const bought = rows.filter((r) => r.fill != null);
  const paidByDay = groupBy(bought, (r) => r.tradeDate);
  const capital = Math.max(0, ...[...paidByDay.values()].map((rs) => rs.reduce((a, r) => a + r.fill! * r.qty, 0)));

  const all = group(closed);
  return {
    ...all,
    avgWin: winners.length ? winners.reduce((a, p) => a + p, 0) / winners.length : 0,
    avgLoss: losers.length ? losers.reduce((a, p) => a + p, 0) / losers.length : 0,
    best: pnls.length ? Math.max(...pnls) : 0,
    worst: pnls.length ? Math.min(...pnls) : 0,
    avgReturnPct: closed.length ? closed.reduce((a, r) => a + (pnlOf(r) / (r.fill! * r.qty)) * 100, 0) / closed.length : 0,
    maxWinStreak,
    maxLossStreak,
    capital,
    returnOnCapital: capital ? (all.net / capital) * 100 : 0,
    picks: rows.filter((r) => r.status !== "no-ref").length,
    bought: bought.length,
    noRef: rows.filter((r) => r.status === "no-ref").length,
    open: rows.filter((r) => r.status === "filled").length,
    bySide: { CE: group(closed.filter((r) => r.side === "CE")), PE: group(closed.filter((r) => r.side === "PE")) },
    byExit: { stop: group(closed.filter((r) => r.exitReason === "stop")), time: group(closed.filter((r) => r.exitReason === "time")) },
    byMonth: [...groupBy(closed, (r) => (r.exitDate ?? r.tradeDate).slice(0, 7))].sort(([a], [b]) => b.localeCompare(a)).map(([month, rs]) => ({ month, ...group(rs) })),
    byWeekday: [...groupBy(closed, (r) => WEEKDAYS[new Date(`${r.tradeDate}T00:00:00Z`).getUTCDay()])]
      .sort(([a], [b]) => WEEKDAYS.indexOf(a) - WEEKDAYS.indexOf(b)).map(([weekday, rs]) => ({ weekday, ...group(rs) })),
    equity,
  };
}

/** CSV of the trade report (one line per paper order), for Excel/Sheets. */
export function tradesCsv(rows: (PaperRow & { expiry: string; strike: number | null; base: number | null; trigger: number | null; fillTime: string | null; stopLoss: number | null; exitTime: string | null })[]): string {
  const head = ["Trade date", "Side", "Strike", "Expiry", "9:20 premium", "Trigger", "Status", "Buy", "Buy time", "Stop loss", "Qty", "Sell", "Sell date", "Sell time", "Exit", "Gross P&L", "Charges", "Net P&L", "Return %"];
  const cell = (v: unknown) => (v == null ? "" : typeof v === "number" ? String(Math.round(v * 100) / 100) : `"${String(v).replaceAll('"', '""')}"`);
  const lines = rows.map((r) => {
    const closed = r.status === "closed";
    const gross = closed ? grossOf(r) : null;
    return [
      r.tradeDate, r.side, r.strike, r.expiry, r.base, r.trigger, r.status, r.fill, r.fillTime, r.stopLoss, r.qty,
      r.exitPrice, r.exitDate, r.exitTime, r.exitReason === "stop" ? "Stop loss" : r.exitReason === "time" ? "9:25 exit" : null,
      gross, closed ? gross! - pnlOf(r) : null, r.pnl, closed && r.fill ? (pnlOf(r) / (r.fill * r.qty)) * 100 : null,
    ].map(cell).join(",");
  });
  return [head.join(","), ...lines].join("\n");
}
