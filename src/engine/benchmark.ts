import type { Trade } from "./execution";
import type { Candle } from "./types";

export interface BenchmarkSide {
  /** Total return on the capital base, % */
  returnPct: number;
  /** Compound annual growth rate, % */
  cagrPct: number;
  /** Largest peak-to-trough fall of the account value (capital + P&L), % of the peak */
  maxDrawdownPct: number;
}

export interface BenchmarkResult {
  name: string;
  from: string;
  to: string;
  years: number;
  /** ₹ both sides are measured on: the strategy's peak capital in use */
  capital: number;
  startLevel: number;
  endLevel: number;
  strategy: BenchmarkSide;
  index: BenchmarkSide;
  /** Strategy return minus index return, percentage points */
  alphaPct: number;
  /** Average share of the capital actually invested in open trades (the index is always 100%) */
  utilizationPct: number;
  /** Cumulative return % over time for both (index daily, strategy on trade exits) */
  curve: { date: string; strategy: number | null; index: number }[];
  yearly: { year: number; strategyPct: number; indexPct: number; trades: number }[];
}

const cagr = (r: number, years: number) => (years > 0 && r > -1 ? (Math.pow(1 + r, 1 / years) - 1) * 100 : 0);

/**
 * Compare a backtest with buy-and-hold of the index over the same dates and the same capital.
 * Strategy return is realized P&L ÷ capital (P&L counted on exit dates; open trades at the last close).
 */
export function compareWithIndex(name: string, index: Candle[], trades: Trade[], capital: number, from: string, to: string): BenchmarkResult | null {
  const bars = index.filter((c) => c.date >= from && c.date <= to);
  if (bars.length < 2 || capital <= 0) return null;
  const start = bars[0].close;
  const end = bars[bars.length - 1].close;
  const years = (new Date(bars[bars.length - 1].date).getTime() - new Date(bars[0].date).getTime()) / (365.25 * 86400000);

  // Index: standard peak-to-trough drawdown.
  let peak = start, idxDd = 0;
  for (const b of bars) { peak = Math.max(peak, b.close); idxDd = Math.max(idxDd, (peak - b.close) / peak); }

  // Strategy: cumulative realized P&L by exit date.
  const byExit = [...trades].sort((a, b) => a.exitDate.localeCompare(b.exitDate));
  const pnlByDate = new Map<string, number>();
  for (const t of byExit) pnlByDate.set(t.exitDate, (pnlByDate.get(t.exitDate) ?? 0) + t.pnl);
  let cum = 0, sPeak = 0, sDd = 0;
  const pending = [...pnlByDate.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  let k = 0;
  const curve: BenchmarkResult["curve"] = [];
  for (const b of bars) {
    let changed = false;
    while (k < pending.length && pending[k][0] <= b.date) { cum += pending[k][1]; k++; changed = true; }
    sPeak = Math.max(sPeak, cum);
    sDd = Math.max(sDd, (sPeak - cum) / (capital + sPeak)); // account value = capital + realized P&L
    curve.push({ date: b.date, strategy: changed || curve.length === 0 ? (cum / capital) * 100 : null, index: (b.close / start - 1) * 100 });
  }
  while (k < pending.length) cum += pending[k++][1]; // exits after the last index bar (open trades marked later)
  curve[curve.length - 1].strategy = (cum / capital) * 100;

  // Calendar-year table.
  const years_ = [...new Set(bars.map((b) => Number(b.date.slice(0, 4))))];
  const yearly = years_.map((y) => {
    const yb = bars.filter((b) => b.date.startsWith(String(y)));
    const prevClose = bars.filter((b) => Number(b.date.slice(0, 4)) < y).at(-1)?.close ?? yb[0].close;
    const yt = trades.filter((t) => t.exitDate.startsWith(String(y)));
    return {
      year: y,
      strategyPct: (yt.reduce((a, t) => a + t.pnl, 0) / capital) * 100,
      indexPct: (yb[yb.length - 1].close / prevClose - 1) * 100,
      trades: yt.length,
    };
  });

  // Utilization: ₹-days invested ÷ (capital × days in the period).
  const dayMs = 86400000;
  const periodDays = Math.max(1, (new Date(bars[bars.length - 1].date).getTime() - new Date(bars[0].date).getTime()) / dayMs);
  const investedDays = trades.reduce((a, t) => a + t.entry * t.qty * Math.max(1, (new Date(t.exitDate).getTime() - new Date(t.entryDate).getTime()) / dayMs), 0);

  const sRet = cum / capital;
  const iRet = end / start - 1;
  return {
    name,
    from: bars[0].date,
    to: bars[bars.length - 1].date,
    years,
    capital,
    startLevel: start,
    endLevel: end,
    strategy: { returnPct: sRet * 100, cagrPct: cagr(sRet, years), maxDrawdownPct: sDd * 100 },
    index: { returnPct: iRet * 100, cagrPct: cagr(iRet, years), maxDrawdownPct: idxDd * 100 },
    alphaPct: (sRet - iRet) * 100,
    utilizationPct: Math.min(100, (investedDays / (capital * periodDays)) * 100),
    curve,
    yearly,
  };
}
