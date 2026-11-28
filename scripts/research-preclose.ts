/**
 * Research: what happens if you BUY AT ~3:15 PM on the signal day, before the candle is final?
 *
 * Rebuilds every stock's candle "as of 3:15 PM" from Yahoo hourly bars (last 2 years; the last hourly
 * bar of an NSE day is 15:15–15:30, so everything before it = the candle at 3:15). Then compares:
 *   CLOSE  signals judged on the final daily candle, entry at the close   (what the backtest assumes)
 *   3:15   signals judged on the 3:15 PM candle, entry at the 3:15 price  (what you will actually do)
 * Questions:
 *   1. How often is a 3:15 signal still a signal at the close (and vice versa)?
 *   2. How far is the 3:15 price from the close?
 *   3. Are 3:15 trades as good as close-based trades? (per-trade R, and a ₹5L "Your rules" portfolio)
 * Breakout volume at 3:15 is only partial. Two pre-registered versions: raw partial volume, and partial
 * volume ÷ the typical share of the day's volume traded before 3:15 (measured below).
 * Yahoo's hourly 9:15 bars mostly report zero volume, so volume at 3:15 = daily volume − the 15:15 bar's volume.
 *
 * Settings: app defaults = "Your rules". NIFTY 200 (current members).
 *   npx tsx scripts/research-preclose.ts        (first run downloads ~200 hourly series into .cache/)
 */
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import postgres from "postgres";
import { applyMarketFilter, candidatesFor, EXEC_PARAMS, marketOkDates, runPortfolio, summarize, type Candidate, type ExecParams, type Trade } from "../src/engine/execution";
import { defaultsOf } from "../src/engine/params";
import type { Candle, Params, Signal } from "../src/engine/types";
import { breakout52w } from "../src/strategies/breakout-52w";
import { smaBounce } from "../src/strategies/sma-bounce";
import type { Strategy } from "../src/strategies/types";

const sql = postgres(process.env.DATABASE_URL ?? "postgres://swing:swing@localhost:5433/swing");
const E = defaultsOf(EXEC_PARAMS) as unknown as ExecParams; // Your rules
const CACHE = ".cache/hourly";

type Bar = { t: string; o: number; h: number; l: number; c: number; v: number };

async function hourly(sym: string): Promise<Bar[]> {
  const file = `${CACHE}/${encodeURIComponent(sym)}.json`;
  if (existsSync(file)) return JSON.parse(readFileSync(file, "utf8"));
  for (let attempt = 0; attempt < 4; attempt++) {
    const host = attempt % 2 ? "query1" : "query2";
    const r = await fetch(`https://${host}.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym + ".NS")}?range=2y&interval=1h`, { headers: { "User-Agent": "Mozilla/5.0" } });
    if (r.status === 429 || r.status >= 500) { await new Promise((ok) => setTimeout(ok, 1000 * (attempt + 1))); continue; }
    const j = await r.json();
    const res = j.chart?.result?.[0];
    if (!res?.timestamp) return [];
    const q = res.indicators.quote[0], off = res.meta.gmtoffset;
    const bars: Bar[] = [];
    res.timestamp.forEach((ts: number, i: number) => {
      if (q.open[i] == null || q.close[i] == null) return;
      bars.push({ t: new Date((ts + off) * 1000).toISOString().slice(0, 16).replace("T", " "), o: q.open[i], h: q.high[i], l: q.low[i], c: q.close[i], v: q.volume[i] ?? 0 });
    });
    writeFileSync(file, JSON.stringify(bars));
    return bars;
  }
  throw new Error(`hourly download failed: ${sym}`);
}

/** Candle as of 15:15 for each day: bars before 15:15. `lastVol` = volume of the 15:15–15:30 bar. */
function preClose(bars: Bar[]): Map<string, Candle & { lastVol: number }> {
  const byDay = new Map<string, Bar[]>();
  for (const b of bars) (byDay.get(b.t.slice(0, 10)) ?? byDay.set(b.t.slice(0, 10), []).get(b.t.slice(0, 10))!).push(b);
  const out = new Map<string, Candle & { lastVol: number }>();
  for (const [date, list] of byDay) {
    const before = list.filter((b) => b.t.slice(11) < "15:15");
    if (before.length < 5 || !list.some((b) => b.t.slice(11) === "15:15")) continue; // need a full session
    out.set(date, {
      date, open: before[0].o, high: Math.max(...before.map((b) => b.h)), low: Math.min(...before.map((b) => b.l)),
      close: before.at(-1)!.c, volume: 0, lastVol: list.find((b) => b.t.slice(11) === "15:15")!.v,
    });
  }
  return out;
}

function st(t: Trade[]) {
  const n = t.length;
  return { n, win: n ? (t.filter((x) => x.pnl > 0).length / n) * 100 : 0, avgR: n ? t.reduce((a, x) => a + x.r, 0) / n : 0 };
}

async function main() {
  mkdirSync(CACHE, { recursive: true });
  const syms = (await sql<{ symbol: string }[]>`select symbol from index_constituents where index_code = 'NIFTY200'`).map((r) => r.symbol);
  const rows = await sql<(Candle & { symbol: string })[]>`select symbol, date::text, open, high, low, close, volume from candles where symbol = any(${syms}) and date >= '2023-01-01' order by symbol, date`;
  const daily = new Map<string, Candle[]>();
  for (const { symbol, ...c } of rows) (daily.get(symbol) ?? daily.set(symbol, []).get(symbol)!).push(c);
  const idx = await sql<{ date: string; close: number }[]>`select date::text, close from candles where symbol = '^NSEI' order by date`;
  const ok = marketOkDates(idx.map((r) => ({ ...r, open: r.close, high: r.close, low: r.close, volume: 0 })), E.marketSma);

  // Download hourly (4 at a time, cached).
  const pre = new Map<string, ReturnType<typeof preClose>>();
  let k = 0;
  await Promise.all(Array.from({ length: 4 }, async () => {
    while (k < syms.length) {
      const s = syms[k++];
      try { pre.set(s, preClose(await hourly(s))); } catch (e) { console.error((e as Error).message); }
    }
  }));
  const firstHourly = [...pre.values()].flatMap((m) => [...m.keys()]).sort()[0];
  console.log(`hourly data for ${pre.size} stocks, from ${firstHourly}\n`);

  // Sanity + share of the day's volume traded before 3:15.
  const fracs: number[] = [], priceDiff: number[] = [];
  for (const [s, m] of pre) for (const c of daily.get(s) ?? []) {
    const p = m.get(c.date);
    if (!p) continue;
    priceDiff.push((c.close / p.close - 1) * 100);
    if (c.volume > 0 && p.lastVol > 0 && p.lastVol < c.volume) fracs.push(1 - p.lastVol / c.volume);
  }
  fracs.sort((a, b) => a - b);
  const volFrac = fracs[Math.floor(fracs.length / 2)];
  const absDiff = priceDiff.map(Math.abs).sort((a, b) => a - b);
  console.log(`share of daily volume traded before 3:15 PM (median): ${(volFrac * 100).toFixed(0)}%`);
  console.log(`3:15 price vs final close, all stock-days: median gap ${absDiff[Math.floor(absDiff.length / 2)].toFixed(2)}%, 90% within ${absDiff[Math.floor(absDiff.length * 0.9)].toFixed(2)}%\n`);

  for (const strat of [smaBounce, breakout52w] as Strategy[]) {
    const p: Params = defaultsOf(strat.params);
    const W = strat.warmupBars(p) + 40;
    const variants = strat.id === "breakout-52w" ? [["raw partial volume", 1], [`volume ÷ ${(volFrac * 100).toFixed(0)}% (projected)`, volFrac]] as const : [["", 1]] as const;
    for (const [vlabel, vdiv] of variants) {
      const closeC: Candidate[] = [], earlyC: Candidate[] = [];
      let A = 0, B = 0, both = 0;
      const earlyOnly: Trade[] = [], closeOnly: Trade[] = [];
      for (const [s, m] of pre) {
        const c = daily.get(s);
        if (!c || c.length < W + 10) continue;
        const realSig = applyMarketFilter(strat.evaluate(c, p), ok, E.marketSma).signals;
        const earlySig: (Signal | null)[] = new Array(c.length).fill(null);
        for (let t = W; t < c.length; t++) {
          const pc = m.get(c[t].date);
          if (!pc) continue;
          const partialVol = Math.max(0, c[t].volume - pc.lastVol); // volume traded before 3:15
          const win = [...c.slice(t - W, t), { date: pc.date, open: pc.open, high: pc.high, low: pc.low, close: pc.close, volume: partialVol / vdiv }];
          const sig = applyMarketFilter(strat.evaluate(win, p), ok, E.marketSma).signals.at(-1);
          if (sig) earlySig[t] = { ...sig, index: t };
        }
        const from = firstHourly, to = "2026-12-31";
        const cc = candidatesFor(s, c, realSig, E, from, to);
        // 3:15 entries: also stopped out the same afternoon if the final low broke the stop.
        const ec = candidatesFor(s, c, earlySig, E, from, to).map((x) => {
          const day = c[x.entryIdx];
          if (day.low > x.trade.stopLoss) return x;
          const loss = (x.trade.stopLoss - x.trade.entry) * x.trade.qty - ((x.trade.entry + x.trade.stopLoss) * x.trade.qty * E.chargesPct) / 200;
          return { ...x, exitIdx: x.entryIdx, trade: { ...x.trade, exit: x.trade.stopLoss, exitDate: day.date, reason: "stop" as const, bars: 0, pnl: loss, r: loss / ((x.trade.entry - x.trade.stopLoss) * x.trade.qty) } };
        });
        closeC.push(...cc);
        earlyC.push(...ec);
        const cd = new Set(cc.map((x) => x.trade.entryDate)), ed = new Set(ec.map((x) => x.trade.entryDate));
        A += ed.size; B += cd.size;
        for (const d of ed) if (cd.has(d)) both++;
        earlyOnly.push(...ec.filter((x) => !cd.has(x.trade.entryDate)).map((x) => x.trade));
        closeOnly.push(...cc.filter((x) => !ed.has(x.trade.entryDate)).map((x) => x.trade));
      }
      // One open trade per stock (the app's rule), no capital limit.
      const fin = (cs: Candidate[]) => runPortfolio(cs, { ...E, maxCapital: 0, maxOpenPositions: 0 }).trades.filter((t) => t.reason !== "open");
      const sc = st(fin(closeC)), se = st(fin(earlyC));
      console.log(`=== ${strat.name}${vlabel ? ` · ${vlabel}` : ""} · ${firstHourly} → today`);
      console.log(`signals: at close ${B} · at 3:15 ${A} · both ${both}`);
      console.log(`  3:15 signals still valid at the close: ${((both / A) * 100).toFixed(0)}%   close signals already visible at 3:15: ${((both / B) * 100).toFixed(0)}%`);
      console.log(`  per trade (one per stock, no capital limit): close-based ${sc.n} trades, win ${sc.win.toFixed(1)}%, avg ${sc.avgR.toFixed(3)}R │ 3:15-based ${se.n} trades, win ${se.win.toFixed(1)}%, avg ${se.avgR.toFixed(3)}R`);
      const eo = st(earlyOnly.filter((t) => t.reason !== "open")), co = st(closeOnly.filter((t) => t.reason !== "open"));
      console.log(`  3:15-only signals (gone by the close): ${eo.n}, win ${eo.win.toFixed(1)}%, avg ${eo.avgR.toFixed(3)}R │ missed (only at close): ${co.n}, win ${co.win.toFixed(1)}%, avg ${co.avgR.toFixed(3)}R`);
      const pc = summarize(runPortfolio(closeC, E).trades.filter((t) => t.reason !== "open"));
      const pe = summarize(runPortfolio(earlyC, E).trades.filter((t) => t.reason !== "open"));
      console.log(`  ₹5L "Your rules" portfolio: close-based P&L ₹${(pc.totalPnl / 1e5).toFixed(2)}L (DD ₹${(pc.maxDrawdown / 1e5).toFixed(2)}L, ${pc.trades} trades) │ 3:15-based ₹${(pe.totalPnl / 1e5).toFixed(2)}L (DD ₹${(pe.maxDrawdown / 1e5).toFixed(2)}L, ${pe.trades} trades)\n`);
    }
  }
  await sql.end();
}
main();
