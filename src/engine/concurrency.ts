import type { Trade } from "./execution";

/**
 * Open positions over time. A trade counts as open on day d when entryDate ≤ d < exitDate
 * (a slot freed by an exit can be reused by an entry the same day) — the same rule as
 * Summary.maxConcurrent, so the numbers always agree.
 */
export interface Concurrency {
  /** Step series: number of open positions from each change date onward */
  series: { date: string; value: number }[];
  /** Same dates: total ₹ value (entry × qty) of the open positions */
  capitalSeries: { date: string; value: number }[];
  /** Highest total ₹ value open at once, and when */
  peakCapital: { value: number; date: string } | null;
  /** Time-weighted average ₹ value open */
  avgCapital: number;
  /** 90% of the time, at most this much ₹ was open */
  p90Capital: number;
  peak: { count: number; date: string; trades: Trade[] } | null;
  /** Time-weighted (calendar days) average number of open positions */
  avgOpen: number;
  /** 90% of the time, at most this many positions were open */
  p90: number;
  /** Highest number open at once in each calendar year */
  maxByYear: Map<string, number>;
}

export function concurrency(trades: Trade[]): Concurrency {
  const events = trades.flatMap((t) => [{ d: t.entryDate, k: 1, v: t.entry * t.qty }, { d: t.exitDate, k: -1, v: -t.entry * t.qty }]);
  events.sort((a, b) => a.d.localeCompare(b.d) || a.k - b.k);

  const series: Concurrency["series"] = [];
  const capitalSeries: Concurrency["capitalSeries"] = [];
  let open = 0, cap = 0;
  for (const e of events) {
    open += e.k;
    cap += e.v;
    if (Math.abs(cap) < 1e-6) cap = 0;
    if (series.at(-1)?.date === e.d) {
      series[series.length - 1].value = open;
      capitalSeries[capitalSeries.length - 1].value = cap;
    } else {
      series.push({ date: e.d, value: open });
      capitalSeries.push({ date: e.d, value: cap });
    }
  }
  if (!series.length) return { series, capitalSeries, peak: null, peakCapital: null, avgOpen: 0, avgCapital: 0, p90: 0, p90Capital: 0, maxByYear: new Map() };

  // Peak = first date with the highest count.
  const top = series.reduce((m, p) => (p.value > m.value ? p : m), series[0]);
  const peakTrades = trades.filter((t) => t.entryDate <= top.date && t.exitDate > top.date);

  // Time-weighted stats over the span between change points.
  const day = (s: string) => Date.parse(`${s}T00:00:00Z`) / 86_400_000;
  const weights = new Map<number, number>();
  let area = 0, span = 0;
  const maxByYear = new Map<string, number>();
  for (let i = 0; i < series.length; i++) {
    const { date, value } = series[i];
    const y = Number(date.slice(0, 4));
    maxByYear.set(String(y), Math.max(maxByYear.get(String(y)) ?? 0, value));
    // Positions still open on 1 January also count for every year the count carries into.
    const next = series[i + 1]?.date;
    const nextYear = next ? Number(next.slice(0, 4)) : y;
    for (let yy = y + 1; yy <= nextYear; yy++) maxByYear.set(String(yy), Math.max(maxByYear.get(String(yy)) ?? 0, value));
    const w = next ? day(next) - day(date) : 0;
    area += value * w;
    span += w;
    weights.set(value, (weights.get(value) ?? 0) + w);
  }
  let acc = 0, p90 = 0;
  for (const v of [...weights.keys()].sort((a, b) => a - b)) {
    acc += weights.get(v)!;
    p90 = v;
    if (span && acc / span >= 0.9) break;
  }

  // Same time-weighted stats for the ₹ value open.
  const topCap = capitalSeries.reduce((m, p) => (p.value > m.value ? p : m), capitalSeries[0]);
  let capArea = 0;
  const capW: { v: number; w: number }[] = [];
  for (let i = 0; i < capitalSeries.length - 1; i++) {
    const w = day(capitalSeries[i + 1].date) - day(capitalSeries[i].date);
    capArea += capitalSeries[i].value * w;
    capW.push({ v: capitalSeries[i].value, w });
  }
  capW.sort((a, b) => a.v - b.v);
  let capAcc = 0, p90Capital = 0;
  for (const { v, w } of capW) {
    capAcc += w;
    p90Capital = v;
    if (span && capAcc / span >= 0.9) break;
  }

  return {
    series,
    capitalSeries,
    peakCapital: { value: topCap.value, date: topCap.date },
    avgCapital: span ? capArea / span : 0,
    p90Capital,
    peak: { count: top.value, date: top.date, trades: peakTrades },
    avgOpen: span ? area / span : 0,
    p90,
    maxByYear,
  };
}
