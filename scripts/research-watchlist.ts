/**
 * Research: how to rank stocks that are LIKELY TO TRIGGER an entry within the next 7 trading days.
 *
 * Every stock-day (t) that is eligible (structure in place, no signal today) gets a "closeness" score.
 * Label = the strategy really signals on any of bars t+1..t+7.
 * Each day, stocks are ranked by score (closest first). Metric = precision@K: the share of each day's
 * top K that really triggered, averaged over days. Base rate = share of ALL eligible stocks that triggered.
 *
 * Pre-registered measures (fixed before any result):
 *  SMA bounce (eligible: SMA50 rising, close > SMA50)
 *    pct     (close − SMA) / close                    — plain % distance
 *    atr     (low − SMA) / ATR14                       — how many daily ranges the low must fall
 *    atrProj (low − SMA projected 3 bars ahead) / ATR  — the SMA rises to meet price; low already falling
 *  52w breakout (eligible: close ≤ prior 252-day high)
 *    pct     (high252 − close) / close
 *    atr     (high252 − close) / ATR14
 *    atrVol  atr score, but only stocks whose 10-day avg volume ≥ their 50-day avg (demand building)
 *
 * Tests: IS = NIFTY 200 2017-22 · OOS = NIFTY 200 2023-26 · HOLD = Smallcap 250 2017-26.
 * Winner = best precision@20 in all three tests. Its score is then bucketed into a probability,
 * fitted on IS and checked on OOS + HOLD (calibration).
 *
 *   npx tsx scripts/research-watchlist.ts
 */
import postgres from "postgres";
import { atr, priorHighest, sma } from "../src/engine/indicators";
import { defaultsOf } from "../src/engine/params";
import type { Candle } from "../src/engine/types";
import { breakout52w } from "../src/strategies/breakout-52w";
import { smaBounce } from "../src/strategies/sma-bounce";

const sql = postgres(process.env.DATABASE_URL ?? "postgres://swing:swing@localhost:5433/swing");
const H = 7; // horizon in trading days
const KS = [10, 20];

type Row = { date: string; sym: string; label: boolean; m: Record<string, number | null> };

async function load(indexCode: string) {
  const syms = (await sql<{ symbol: string }[]>`select symbol from index_constituents where index_code = ${indexCode}`).map((r) => r.symbol);
  const rows = await sql<(Candle & { symbol: string })[]>`select symbol, date::text, open, high, low, close, volume from candles where symbol = any(${syms}) and date >= '2015-06-01' order by symbol, date`;
  const by = new Map<string, Candle[]>();
  for (const { symbol, ...c } of rows) (by.get(symbol) ?? by.set(symbol, []).get(symbol)!).push(c);
  return [...by].filter(([, c]) => c.length >= 300);
}

function bounceRows(sym: string, c: Candle[]): Row[] {
  const p = defaultsOf(smaBounce.params);
  const sig = smaBounce.evaluate(c, p).signals;
  const s = sma(c.map((x) => x.close), p.smaPeriod), a = atr(c, 14);
  const out: Row[] = [];
  for (let t = 260; t < c.length - H; t++) {
    const v = s[t], prev = s[t - 1], back = s[t - p.risingLookback], at = a[t];
    if (v == null || prev == null || back == null || at == null || at <= 0) continue;
    if (!(v > prev && v > back && c[t].close > v) || sig[t]) continue;
    const slope = (v - s[t - 5]!) / 5;
    let label = false;
    for (let k = 1; k <= H; k++) if (sig[t + k]) { label = true; break; }
    out.push({
      date: c[t].date, sym, label,
      m: { pct: (c[t].close - v) / c[t].close, atr: (c[t].low - v) / at, atrProj: (c[t].low - (v + 3 * slope)) / at },
    });
  }
  return out;
}

function breakoutRows(sym: string, c: Candle[]): Row[] {
  const p = defaultsOf(breakout52w.params);
  const sig = breakout52w.evaluate(c, p).signals;
  const hh = priorHighest(c.map((x) => x.high), p.lookback), a = atr(c, 14);
  const v10 = sma(c.map((x) => x.volume), 10), v50 = sma(c.map((x) => x.volume), 50);
  const out: Row[] = [];
  for (let t = 260; t < c.length - H; t++) {
    const h = hh[t], at = a[t];
    if (h == null || at == null || at <= 0 || c[t].close > h || sig[t]) continue;
    let label = false;
    for (let k = 1; k <= H; k++) if (sig[t + k]) { label = true; break; }
    const d = (h - c[t].close) / at;
    out.push({
      date: c[t].date, sym, label,
      m: { pct: (h - c[t].close) / c[t].close, atr: d, atrVol: v10[t] != null && v50[t] != null && v10[t]! >= v50[t]! ? d : null },
    });
  }
  return out;
}

function precisionAtK(rows: Row[], measure: string, k: number) {
  const byDay = new Map<string, Row[]>();
  for (const r of rows) if (r.m[measure] != null) (byDay.get(r.date) ?? byDay.set(r.date, []).get(r.date)!).push(r);
  let sum = 0, days = 0;
  for (const list of byDay.values()) {
    if (list.length < k) continue;
    list.sort((x, y) => x.m[measure]! - y.m[measure]!);
    sum += list.slice(0, k).filter((r) => r.label).length / k;
    days++;
  }
  return days ? (sum / days) * 100 : 0;
}

/** Probability of a trigger by score bucket (equal-width buckets in ATR units). */
function calibration(rows: Row[], measure: string, edges: number[]) {
  return edges.slice(0, -1).map((lo, i) => {
    const hi = edges[i + 1];
    const g = rows.filter((r) => r.m[measure] != null && r.m[measure]! >= lo && r.m[measure]! < hi);
    return { lo, hi, n: g.length, p: g.length ? (g.filter((r) => r.label).length / g.length) * 100 : 0 };
  });
}

async function main() {
  const n200 = await load("NIFTY200"), sc250 = await load("SMALLCAP250");
  const inRange = (rows: Row[], from: string, to: string) => rows.filter((r) => r.date >= from && r.date <= to);

  // Calibration uses each strategy's winning measure (decided by the precision table above, in all 3 tests).
  for (const [name, fn, measures, calMeasure, edges] of [
    ["SMA bounce", bounceRows, ["pct", "atr", "atrProj"], "pct", [0, 0.005, 0.01, 0.015, 0.02, 0.03, 0.04, 0.06, 0.1, Infinity]],
    ["52-week breakout", breakoutRows, ["pct", "atr", "atrVol"], "atr", [0, 0.25, 0.5, 0.75, 1, 1.5, 2, 3, 5, Infinity]],
  ] as const) {
    const allN = n200.flatMap(([s, c]) => fn(s, c));
    const allS = sc250.flatMap(([s, c]) => fn(s, c));
    const tests = { IS: inRange(allN, "2017-01-01", "2022-12-31"), OOS: inRange(allN, "2023-01-01", "2026-12-31"), HOLD: inRange(allS, "2017-01-01", "2026-12-31") };
    console.log(`\n████ ${name} — trigger within ${H} trading days ████`);
    console.log("base rate (any eligible stock): " + Object.entries(tests).map(([k, r]) => `${k} ${((r.filter((x) => x.label).length / r.length) * 100).toFixed(1)}%`).join(" · "));
    console.log(`${"measure".padEnd(10)}` + Object.keys(tests).map((k) => KS.map((K) => `${k} P@${K}`.padStart(11)).join("")).join(" │"));
    for (const m of measures)
      console.log(`${m.padEnd(10)}` + Object.values(tests).map((r) => KS.map((K) => `${precisionAtK(r, m, K).toFixed(1)}%`.padStart(11)).join("")).join(" │"));

    const unit = calMeasure === "pct" ? "%" : "ATR";
    const fmt = (v: number) => (calMeasure === "pct" ? (v * 100).toFixed(1) : v.toFixed(2));
    console.log(`\ncalibration of '${calMeasure}' (chance of a trigger within ${H} days by distance in ${unit}):`);
    console.log(`${`distance (${unit})`.padEnd(16)}` + Object.keys(tests).map((k) => `${k.padStart(8)} (n)`.padEnd(20)).join("│"));
    const cal = Object.fromEntries(Object.entries(tests).map(([k, r]) => [k, calibration(r, calMeasure, [...edges])]));
    cal.IS.forEach((b, i) => {
      const label = `${fmt(b.lo)}–${b.hi === Infinity ? "∞" : fmt(b.hi)}`;
      console.log(`${label.padEnd(16)}` + Object.keys(tests).map((k) => `${cal[k][i].p.toFixed(1).padStart(7)}% (${String(cal[k][i].n).padStart(6)})`.padEnd(20)).join("│"));
    });
  }
  await sql.end();
}
main();
