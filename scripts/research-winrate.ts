/**
 * Research: can the win rate be raised WITHOUT overfitting?
 *
 * Anti-overfitting protocol (decided before looking at any result):
 *  1. Every idea is a pre-registered hypothesis with a market reason and ONE conventional setting.
 *     No parameter grid is searched; a "neighbour" setting is shown only as a robustness check.
 *  2. Three independent tests:
 *       IS   = NIFTY 200, 2017-2022    (in-sample)
 *       OOS  = NIFTY 200, 2023-2026    (later period, never used to choose)
 *       HOLD = Smallcap 250, 2017-2026 (different stocks: zero overlap with NIFTY 200)
 *  3. An entry filter PASSES only if, in all three tests:
 *       - win rate improves, AND
 *       - average R (expectancy per trade) does not fall by more than 0.01R,
 *     and win rate improves in at least 7 of the 10 calendar years (NIFTY 200),
 *     and kept trades beat rejected trades with p < 0.05 in-sample (two-proportion z-test).
 *  4. Exit changes raise win rate mechanically, so for them the bar is expectancy:
 *     average R must not fall in any of the three tests.
 *
 * Uses the app's own strategy plugin, market filter and portfolio rules (one position per stock).
 * Baseline = app defaults: SMA50 bounce, 1:2 target, NIFTY 50 > SMA50, no 200-SMA filter, 0.1% charges.
 *
 *   npx tsx scripts/research-winrate.ts
 */
import postgres from "postgres";
import { applyMarketFilter, EXEC_PARAMS, LEGACY_EXEC, marketOkDates, runPortfolio, type Candidate, type ExecParams, type Trade } from "../src/engine/execution";
import { defaultsOf } from "../src/engine/params";
import { LEGACY_STOP } from "../src/strategies/helpers";
import { sma } from "../src/engine/indicators";
import type { Candle, Params, Signal } from "../src/engine/types";
import { smaBounce } from "../src/strategies/sma-bounce";

const sql = postgres(process.env.DATABASE_URL ?? "postgres://swing:swing@localhost:5433/swing");
const P: Params = { ...defaultsOf(smaBounce.params), ...LEGACY_STOP }; // results in docs were produced with the original stop rule
const E = { ...{ ...defaultsOf(EXEC_PARAMS), ...LEGACY_EXEC }, stockSma: 0, maxOpenPositions: 0 } as unknown as ExecParams;

// ── Data ────────────────────────────────────────────────────────────────────
type Ctx = { sym: string; c: Candle[]; closes: number[]; vol20: (number | null)[]; hi252: number[]; atr14: (number | null)[]; idxOf: Map<string, number> };

async function load(indexCode: string) {
  const syms = (await sql<{ symbol: string }[]>`select symbol from index_constituents where index_code = ${indexCode}`).map((r) => r.symbol);
  const rows = await sql<(Candle & { symbol: string })[]>`
    select symbol, date::text, open, high, low, close, volume from candles where symbol = any(${syms}) and date >= '2015-06-01' order by symbol, date`;
  const by = new Map<string, Candle[]>();
  for (const { symbol, ...c } of rows) (by.get(symbol) ?? by.set(symbol, []).get(symbol)!).push(c);
  const out: Ctx[] = [];
  for (const [sym, c] of by) {
    if (c.length < 300) continue;
    const closes = c.map((x) => x.close);
    const vol20 = c.map((_, i) => (i < 20 ? null : c.slice(i - 20, i).reduce((a, x) => a + x.volume, 0) / 20));
    const hi252: number[] = [];
    for (let i = 0; i < c.length; i++) hi252.push(Math.max(...c.slice(Math.max(0, i - 251), i + 1).map((x) => x.high)));
    const tr = c.map((x, i) => (i ? Math.max(x.high - x.low, Math.abs(x.high - c[i - 1].close), Math.abs(x.low - c[i - 1].close)) : x.high - x.low));
    const atr14 = sma(tr, 14);
    out.push({ sym, c, closes, vol20, hi252, atr14, idxOf: new Map(c.map((x, i) => [x.date, i])) });
  }
  return out;
}

// ── Hypotheses ──────────────────────────────────────────────────────────────
type Filter = { id: string; why: string; keep: (x: Ctx, i: number) => boolean; neighbour?: { label: string; keep: (x: Ctx, i: number) => boolean } };
let niftyClose = new Map<string, number>();
let niftyDates: string[] = [];

const ret = (x: Ctx, i: number, n: number) => (i >= n ? x.closes[i] / x.closes[i - n] - 1 : null);
const niftyRet = (date: string, n: number) => {
  const k = niftyDates.indexOf(date);
  return k >= n ? niftyClose.get(date)! / niftyClose.get(niftyDates[k - n])! - 1 : null;
};
const rs = (n: number) => (x: Ctx, i: number) => {
  const a = ret(x, i, n), b = niftyRet(x.c[i].date, n);
  return a != null && b != null && a > b;
};
const bodyPos = (min: number) => (x: Ctx, i: number) => {
  const b = x.c[i];
  return b.high > b.low && (b.close - b.low) / (b.high - b.low) >= min;
};
const volAbove = (m: number) => (x: Ctx, i: number) => x.vol20[i] != null && x.c[i].volume > m * x.vol20[i]!;
const lowerWick = (m: number) => (x: Ctx, i: number) => {
  const b = x.c[i];
  return Math.min(b.open, b.close) - b.low >= m * (b.close - b.open);
};
const near52 = (pct: number) => (x: Ctx, i: number) => x.closes[i] >= (1 - pct / 100) * x.hi252[i];
const priorRed = (x: Ctx, i: number) => i > 0 && x.c[i - 1].close < x.c[i - 1].open;

const FILTERS: Filter[] = [
  { id: "Relative strength 3M", why: "Momentum: stocks outperforming the index tend to keep doing so (Jegadeesh & Titman). Stock 63-day return > NIFTY 50 63-day return.", keep: rs(63), neighbour: { label: "6M (126d)", keep: rs(126) } },
  { id: "Near 52-week high", why: "Leaders pulling back hold support better than laggards. Close within 15% of its 52-week high.", keep: near52(15), neighbour: { label: "within 25%", keep: near52(25) } },
  { id: "Volume above average", why: "Buying interest at support confirms demand. Signal-day volume > 20-day average volume.", keep: volAbove(1), neighbour: { label: "> 1.5× avg", keep: volAbove(1.5) } },
  { id: "Strong close", why: "Closing near the high shows buyers won the day. Close in the top third of the day's range.", keep: bodyPos(2 / 3), neighbour: { label: "top half", keep: bodyPos(0.5) } },
  { id: "Rejection wick", why: "A long lower wick shows the SMA was tested and rejected. Lower wick ≥ candle body.", keep: lowerWick(1), neighbour: { label: "wick ≥ 0.5× body", keep: lowerWick(0.5) } },
  { id: "Previous day red", why: "Buy a real pullback, not a drift. The day before the signal closed red.", keep: priorRed },
];

// ── Trade resolution with exit options (matches the engine when no options are set) ──
type ExitOpts = { rr: number; beAtR?: number; partialAtR?: number; partialFrac?: number };

function resolve(x: Ctx, s: Signal, o: ExitOpts, entryBarRisk = false): Candidate | null {
  const qty = Math.floor(E.capitalPerTrade / s.entry);
  if (qty < 1) return null;
  const risk = s.entry - s.stopLoss;
  const target = s.entry + o.rr * risk;
  let stop = s.stopLoss, left = qty, cash = 0, sold = 0, reason: Trade["reason"] = "open";
  let partialDone = !o.partialAtR, beDone = !o.beAtR;
  const sell = (px: number, q: number) => { cash += px * q; sold += px * q; left -= q; };
  let j = s.index + 1;
  // Entry-bar check for confirmation entries: if the entry bar also trades through the stop, assume the stop.
  if (entryBarRisk && x.c[s.index].low <= stop) { sell(stop, left); reason = "stop"; j = s.index; }
  for (; left > 0 && j < x.c.length; j++) {
    const b = x.c[j];
    if (b.open <= stop) { sell(b.open, left); reason = stop >= s.entry ? "time" : "gap-stop"; break; }
    if (b.open >= target) { sell(b.open, left); reason = "gap-target"; break; }
    if (b.low <= stop) { sell(stop, left); reason = stop >= s.entry ? "time" : "stop"; break; }
    if (!partialDone && b.high >= s.entry + o.partialAtR! * risk) {
      sell(s.entry + o.partialAtR! * risk, Math.floor(qty * (o.partialFrac ?? 0.5)));
      partialDone = true;
      stop = Math.max(stop, s.entry); // after booking half, the rest is risk-free
    }
    if (b.high >= target) { sell(target, left); reason = "target"; break; }
    if (!beDone && b.high >= s.entry + o.beAtR! * risk) { beDone = true; stop = Math.max(stop, s.entry); } // applies from next bar
  }
  if (left > 0) { j = x.c.length - 1; sell(x.c[j].close, left); reason = "open"; }
  const exitIdx = Math.min(j, x.c.length - 1);
  const charges = ((s.entry * qty + sold) * E.chargesPct) / 100 / 2;
  const pnl = cash - s.entry * qty - charges;
  return {
    entryIdx: s.index, exitIdx, riskPct: s.riskPct,
    trade: {
      symbol: x.sym, entryDate: s.date, entry: s.entry, stopLoss: s.stopLoss, target, qty,
      exitDate: x.c[exitIdx].date, exit: cash / qty, reason, bars: exitIdx - s.index, pnl,
      pnlPct: (pnl / (s.entry * qty)) * 100, r: pnl / (risk * qty),
    },
  };
}

/** Next-day confirmation: enter only if tomorrow trades above the signal candle's high. */
function confirm(x: Ctx, s: Signal): Signal | null {
  const n = x.c[s.index + 1];
  const sig = x.c[s.index];
  if (!n || n.high <= sig.high) return null;
  const entry = Math.max(n.open, sig.high);
  const risk = entry - s.stopLoss;
  return { ...s, index: s.index + 1, date: n.date, entry, target: entry + 2 * risk, riskPct: (risk / entry) * 100 };
}

// ── Runner ─────────────────────────────────────────────────────────────────
type Variant = { keep?: (x: Ctx, i: number) => boolean; exit?: ExitOpts; confirm?: boolean };

function run(universe: Ctx[], ok: Set<string>, from: string, to: string, v: Variant) {
  const cands: Candidate[] = [];
  const rejected: Trade[] = [];
  for (const x of universe) {
    const ev = applyMarketFilter(smaBounce.evaluate(x.c, P), ok, E.marketSma);
    for (const s of ev.signals) {
      if (!s || s.date < from || s.date > to) continue;
      let sig: Signal | null = s;
      if (v.confirm) sig = confirm(x, s);
      if (!sig) continue;
      const cand = resolve(x, sig, v.exit ?? { rr: 2 }, !!v.confirm);
      if (!cand) continue;
      if (v.keep && !v.keep(x, s.index)) rejected.push(cand.trade);
      else cands.push(cand);
    }
  }
  const trades = runPortfolio(cands, E).trades.filter((t) => t.reason !== "open");
  return { trades, rejected: rejected.filter((t) => t.reason !== "open") };
}

function st(t: Trade[]) {
  const n = t.length, w = t.filter((x) => x.pnl > 0).length;
  const R = t.reduce((a, x) => a + x.r, 0);
  const gw = t.filter((x) => x.pnl > 0).reduce((a, x) => a + x.pnl, 0), gl = -t.filter((x) => x.pnl <= 0).reduce((a, x) => a + x.pnl, 0);
  return { n, w, win: n ? (w / n) * 100 : 0, avgR: n ? R / n : 0, totalR: R, pnl: t.reduce((a, x) => a + x.pnl, 0), pf: gl ? gw / gl : 0 };
}
/** Two-proportion z-test p-value (two-sided). */
function pval(w1: number, n1: number, w2: number, n2: number) {
  if (!n1 || !n2) return 1;
  const p = (w1 + w2) / (n1 + n2), z = (w1 / n1 - w2 / n2) / Math.sqrt(p * (1 - p) * (1 / n1 + 1 / n2));
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const d = 0.3989423 * Math.exp((-z * z) / 2);
  const tail = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return 2 * tail;
}
const YEARS = ["2017", "2018", "2019", "2020", "2021", "2022", "2023", "2024", "2025", "2026"];
const byYear = (t: Trade[]) => Object.fromEntries(YEARS.map((y) => [y, st(t.filter((x) => x.exitDate.startsWith(y)))]));

async function main() {
  const idx = await sql<{ date: string; close: number }[]>`select date::text, close from candles where symbol = '^NSEI' order by date`;
  niftyDates = idx.map((r) => r.date);
  niftyClose = new Map(idx.map((r) => [r.date, r.close]));
  const ok = marketOkDates(idx.map((r) => ({ ...r, open: r.close, high: r.close, low: r.close, volume: 0 })), E.marketSma);
  const n200 = await load("NIFTY200");
  const sc250 = await load("SMALLCAP250");
  console.log(`NIFTY 200: ${n200.length} stocks · Smallcap 250 (holdout, no overlap): ${sc250.length} stocks\n`);

  const tests = {
    IS: (v: Variant) => run(n200, ok, "2017-01-01", "2022-12-31", v),
    OOS: (v: Variant) => run(n200, ok, "2023-01-01", "2026-12-31", v),
    HOLD: (v: Variant) => run(sc250, ok, "2017-01-01", "2026-12-31", v),
  };
  const base = Object.fromEntries(Object.entries(tests).map(([k, f]) => [k, st(f({}).trades)])) as Record<string, ReturnType<typeof st>>;
  const baseYears = byYear(run(n200, ok, "2017-01-01", "2026-12-31", {}).trades);

  const line = (label: string, s: Record<string, ReturnType<typeof st>>) =>
    `${label.padEnd(34)}` + ["IS", "OOS", "HOLD"].map((k) => `${String(s[k].n).padStart(5)} ${s[k].win.toFixed(1).padStart(5)}% ${s[k].avgR.toFixed(3).padStart(6)}R`).join("  │ ");
  const header = `${"".padEnd(34)}` + ["IS N200 2017-22", "OOS N200 2023-26", "HOLD SC250 2017-26"].map((h) => h.padEnd(21)).join("│ ");
  const sub = `${"variant".padEnd(34)}` + ["trades  win%   avgR  ", "trades  win%   avgR  ", "trades  win%   avgR"].join("│ ");

  console.log("━━━ BASELINE (app defaults) ━━━");
  console.log(header); console.log(sub); console.log(line("baseline", base));

  console.log("\n━━━ A. ENTRY FILTERS (pre-registered, one setting each) ━━━");
  console.log(header); console.log(sub);
  const verdicts: string[] = [];
  for (const f of FILTERS) {
    const res = Object.fromEntries(Object.entries(tests).map(([k, fn]) => [k, fn({ keep: f.keep })]));
    const s = Object.fromEntries(Object.entries(res).map(([k, r]) => [k, st(r.trades)])) as Record<string, ReturnType<typeof st>>;
    console.log(line(f.id, s));
    if (f.neighbour) {
      const sn = Object.fromEntries(Object.entries(tests).map(([k, fn]) => [k, st(fn({ keep: f.neighbour!.keep }).trades)])) as Record<string, ReturnType<typeof st>>;
      console.log(line(`   neighbour: ${f.neighbour.label}`, sn));
    }
    const rj = st(res.IS.rejected), kp = s.IS;
    const p = pval(kp.w, kp.n, rj.w, rj.n);
    const yrs = byYear(run(n200, ok, "2017-01-01", "2026-12-31", { keep: f.keep }).trades);
    const better = YEARS.filter((y) => yrs[y].n && yrs[y].win > baseYears[y].win).length;
    const winUp = ["IS", "OOS", "HOLD"].every((k) => s[k].win > base[k].win);
    const rOk = ["IS", "OOS", "HOLD"].every((k) => s[k].avgR >= base[k].avgR - 0.01);
    const pass = winUp && rOk && better >= 7 && p < 0.05;
    console.log(`   IS kept ${kp.win.toFixed(1)}% vs rejected ${rj.win.toFixed(1)}% (p=${p.toFixed(3)}) · better win% in ${better}/10 years · trades kept ${((s.IS.n / base.IS.n) * 100).toFixed(0)}% → ${pass ? "PASS ✅" : "FAIL ❌"}`);
    verdicts.push(`${f.id}: ${pass ? "PASS" : "FAIL"} (win↑ all 3: ${winUp}, avgR held: ${rOk}, years ${better}/10, p=${p.toFixed(3)})`);
  }

  console.log("\n━━━ B. ENTRY TIMING ━━━");
  console.log(header); console.log(sub);
  const cf = Object.fromEntries(Object.entries(tests).map(([k, fn]) => [k, st(fn({ confirm: true }).trades)])) as Record<string, ReturnType<typeof st>>;
  console.log(line("Next-day break of signal high", cf));

  console.log("\n━━━ C. EXIT MANAGEMENT (win rate rises mechanically — judge by avgR) ━━━");
  console.log(header); console.log(sub);
  const exits: [string, ExitOpts][] = [
    ["Target 1:2 (current)", { rr: 2 }],
    ["Target 1:1.5", { rr: 1.5 }],
    ["Target 1:1", { rr: 1 }],
    ["1:2 + stop to entry at +1R", { rr: 2, beAtR: 1 }],
    ["Book 50% at 1R, rest 1:2, SL→entry", { rr: 2, partialAtR: 1, partialFrac: 0.5 }],
    ["Book 50% at 1R, rest 1:3, SL→entry", { rr: 3, partialAtR: 1, partialFrac: 0.5 }],
  ];
  for (const [label, o] of exits) {
    const s = Object.fromEntries(Object.entries(tests).map(([k, fn]) => [k, st(fn({ exit: o }).trades)])) as Record<string, ReturnType<typeof st>>;
    console.log(line(label, s) + `   P&L ₹L IS/OOS/HOLD: ${["IS", "OOS", "HOLD"].map((k) => (s[k].pnl / 1e5).toFixed(1)).join("/")}`);
  }

  console.log("\n━━━ D. BEST PASSING FILTERS COMBINED (only if ≥2 passed) ━━━");
  const passed = FILTERS.filter((f) => verdicts.find((v) => v.startsWith(f.id + ": PASS")));
  if (passed.length >= 2) {
    console.log(header); console.log(sub);
    const keep = (x: Ctx, i: number) => passed.every((f) => f.keep(x, i));
    const s = Object.fromEntries(Object.entries(tests).map(([k, fn]) => [k, st(fn({ keep }).trades)])) as Record<string, ReturnType<typeof st>>;
    console.log(line(passed.map((f) => f.id).join(" + ").slice(0, 34), s));
    const yrs = byYear(run(n200, ok, "2017-01-01", "2026-12-31", { keep }).trades);
    console.log("   per year win% base → combined: " + YEARS.map((y) => `${y}: ${baseYears[y].win.toFixed(0)}→${yrs[y].win.toFixed(0)}`).join("  "));
  } else console.log(`(${passed.length} filter passed — nothing to combine)`);

  console.log("\n━━━ E. POST-HOC IDEA (suggested by earlier exploration of NIFTY 200 → only the Smallcap 250 holdout counts) ━━━");
  console.log(header); console.log(sub);
  const riskAtr = (m: number) => (x: Ctx, i: number) => {
    const a = x.atr14[i];
    const stop = x.c[i].low * (1 - P.slBufferPct / 100);
    return a != null && x.c[i].close - stop >= m * a;
  };
  for (const [label, m] of [["Stop ≥ 1× ATR(14) away", 1], ["   neighbour: ≥ 0.75× ATR", 0.75], ["   neighbour: ≥ 1.25× ATR", 1.25]] as const) {
    const res = Object.fromEntries(Object.entries(tests).map(([k, fn]) => [k, fn({ keep: riskAtr(m) })]));
    const s = Object.fromEntries(Object.entries(res).map(([k, r]) => [k, st(r.trades)])) as Record<string, ReturnType<typeof st>>;
    const rj = st(res.HOLD.rejected);
    console.log(line(label, s) + `   HOLD kept ${s.HOLD.win.toFixed(1)}% vs rejected ${rj.win.toFixed(1)}% p=${pval(s.HOLD.w, s.HOLD.n, rj.w, rj.n).toFixed(4)}`);
  }
  {
    const yrs = byYear(run(sc250, ok, "2017-01-01", "2026-12-31", { keep: riskAtr(1) }).trades);
    const by0 = byYear(run(sc250, ok, "2017-01-01", "2026-12-31", {}).trades);
    console.log("   SC250 per-year win% base → ATR filter: " + YEARS.map((y) => `${y}: ${by0[y].win.toFixed(0)}→${yrs[y].win.toFixed(0)}`).join("  "));
    console.log("   better in " + YEARS.filter((y) => yrs[y].win > by0[y].win).length + "/10 years");
  }

  console.log("\n━━━ VERDICTS ━━━");
  console.log("(6 filters tested → Bonferroni-adjusted significance level is 0.05/6 ≈ 0.008)");
  verdicts.forEach((v) => console.log(v));
  await sql.end();
}
main();
