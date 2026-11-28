/**
 * Research: the best swing strategy for BTC, ETH and gold (PAXG) perpetual futures.
 *
 * Pre-registered (fixed before any result; textbook settings, no tuning):
 *   Entries  SMA50 bounce/rejection · 52-week (252-day) breakout/breakdown with volume ·
 *            Donchian 55-day breakout (Turtle 2, no volume rule) · Donchian 20-day breakout (Turtle 1)
 *   Sides    long only · short only · both
 *   Exits    A: fixed 1:2 target
 *            B: book 50% at 1:2, then the rest exits on a close beyond the 20-day EMA (let winners run)
 *   All      SL 1 ATR beyond the setup candle · BTC-trend filter (longs only when BTC > its 50-SMA, shorts only below)
 *            10× leverage (stops beyond the ~9.5% liquidation distance are skipped) · 0.055% fee per side
 *            real Bybit funding (0.03%/day where no history) · one position per coin · $10 risk per trade
 * Tests    IS   = BTC + ETH + PAXG, 2018–2022     OOS = same coins, 2023 → today
 *          HOLD = 11 other large coins, 2018 → today (never traded; a check that the edge isn't a BTC/ETH fluke)
 * Robust   = average R > 0 in all three tests. Winner = robust variant with the best worst-test average R.
 *
 *   npx tsx scripts/research-crypto.ts     (first run downloads ~14 coins into .cache/crypto)
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { applyLeverageFilter, applyMarketFilter, candidatesFor, EXEC_PARAMS, marketOkDates, runPortfolio, type ExecParams, type Trade } from "../src/engine/execution";
import { defaultsOf } from "../src/engine/params";
import type { Candle, Params } from "../src/engine/types";
import { CRYPTO_HOLDOUT, CRYPTO_UNIVERSE, fetchCryptoDaily, fetchFundingByDay, withFundingFallback } from "../src/lib/crypto";
import { breakout52w } from "../src/strategies/breakout-52w";
import { smaBounce } from "../src/strategies/sma-bounce";
import type { Strategy } from "../src/strategies/types";

const CACHE = ".cache/crypto";
type Coin = { sym: string; c: Candle[]; funding: Map<string, number> };

async function loadCoin(sym: string): Promise<Coin> {
  const file = `${CACHE}/${sym}.json`;
  let data: { c: Candle[]; f: [string, number][] };
  if (existsSync(file) && Date.now() - JSON.parse(readFileSync(file, "utf8")).at < 6 * 3600e3) data = JSON.parse(readFileSync(file, "utf8"));
  else {
    const c = await fetchCryptoDaily(sym, "2017-01-01");
    const f = [...(await fetchFundingByDay(sym, "2017-01-01"))];
    data = { c, f };
    writeFileSync(file, JSON.stringify({ at: Date.now(), ...data }));
  }
  const today = new Date().toISOString().slice(0, 10);
  const c = data.c.filter((x) => x.date < today); // finished UTC candles only
  return { sym, c, funding: withFundingFallback(c, new Map(data.f)) };
}

const BASE_EXEC = {
  ...defaultsOf(EXEC_PARAMS),
  riskPerTrade: 10, capitalPerTrade: 500, maxCapital: 0, maxOpenPositions: 0,
  chargesPct: 0.11, leverage: 10, maintenanceMarginPct: 0.5, qtyStep: 0.0001, marketSma: 50, stockSma: 0, cooldownBars: 0,
} as unknown as ExecParams;

type Entry = { id: string; strategy: Strategy; params: Partial<Params> };
const ENTRIES: Entry[] = [
  { id: "SMA50 bounce", strategy: smaBounce, params: {} },
  { id: "52w breakout", strategy: breakout52w, params: {} },
  { id: "Donchian 55", strategy: breakout52w, params: { lookback: 55, volMult: 0 } },
  { id: "Donchian 20", strategy: breakout52w, params: { lookback: 20, volMult: 0 } },
];
const SIDES: [string, number][] = [["long", 1], ["short", -1], ["both", 0]];
const EXITS: [string, Partial<ExecParams>][] = [
  ["1:2 fixed", { bookPct: 100 }],
  ["½ at 1:2 + trail EMA20", { bookPct: 50, lockR: 0, trailEma: 20 }],
];

function run(coins: Coin[], ok: Set<string>, e: Entry, exec: ExecParams, from: string, to: string) {
  let liqSkips = 0;
  const cands = coins.flatMap((k) => {
    const p = { ...defaultsOf(e.strategy.params), ...e.params } as Params;
    let ev = e.strategy.evaluate(k.c, p);
    ev = applyMarketFilter(ev, ok, exec.marketSma, "BTC");
    const before = ev.signals.filter((s) => s && s.date >= from && s.date <= to).length;
    ev = applyLeverageFilter(ev, exec);
    liqSkips += before - ev.signals.filter((s) => s && s.date >= from && s.date <= to).length;
    return candidatesFor(k.sym, k.c, ev.signals, exec, from, to, k.funding);
  });
  return { trades: runPortfolio(cands, exec).trades.filter((t) => t.reason !== "open"), liqSkips };
}

function st(t: Trade[]) {
  const n = t.length;
  return {
    n,
    win: n ? (t.filter((x) => x.pnl > 0).length / n) * 100 : 0,
    avgR: n ? t.reduce((a, x) => a + x.r, 0) / n : 0,
    totalR: t.reduce((a, x) => a + x.r, 0),
    pnl: t.reduce((a, x) => a + x.pnl, 0),
    funding: t.reduce((a, x) => a + (x.funding ?? 0), 0),
    days: n ? t.reduce((a, x) => a + x.bars, 0) / n : 0,
  };
}

async function main() {
  mkdirSync(CACHE, { recursive: true });
  const main = await Promise.all(CRYPTO_UNIVERSE.map((u) => loadCoin(u.symbol)));
  const hold: Coin[] = [];
  for (const s of CRYPTO_HOLDOUT) hold.push(await loadCoin(s));
  const btc = main.find((k) => k.sym === "BTCUSDT")!;
  const ok = marketOkDates(btc.c, 50);
  console.log(`main: ${main.map((k) => `${k.sym} ${k.c[0].date}`).join(", ")} · holdout: ${hold.length} coins\n`);

  const tests: [string, Coin[], string, string][] = [["IS", main, "2018-01-01", "2022-12-31"], ["OOS", main, "2023-01-01", "2026-12-31"], ["HOLD", hold, "2018-01-01", "2026-12-31"]];
  const YEARS = Array.from({ length: 9 }, (_, i) => String(2018 + i));
  const rows: { name: string; minR: number; robust: boolean; res: ReturnType<typeof st>[]; yrs: number; liq: number }[] = [];

  console.log(`${"variant".padEnd(52)}` + tests.map(([k]) => `${k.padEnd(27)}`).join("│ ") + "│ yrs+  liq-skips");
  console.log(`${"".padEnd(52)}` + tests.map(() => "trades  win%   avgR  totR   ").join("│ "));
  for (const e of ENTRIES) for (const [sname, dir] of SIDES) for (const [xname, xp] of EXITS) {
    const exec = { ...BASE_EXEC, direction: dir, ...xp } as ExecParams;
    let liq = 0;
    const res = tests.map(([, coins, from, to]) => { const r = run(coins, ok, e, exec, from, to); liq += r.liqSkips; return st(r.trades); });
    const all = run(main, ok, e, exec, "2018-01-01", "2026-12-31").trades;
    const yrs = YEARS.filter((y) => st(all.filter((t) => t.exitDate.startsWith(y))).totalR > 0).length;
    const name = `${e.id} · ${sname} · ${xname}`;
    const robust = res.every((r) => r.n >= 10 && r.avgR > 0);
    rows.push({ name, minR: Math.min(...res.map((r) => r.avgR)), robust, res, yrs, liq });
    console.log(`${name.padEnd(52)}` + res.map((r) => `${String(r.n).padStart(6)} ${r.win.toFixed(1).padStart(5)} ${r.avgR.toFixed(3).padStart(6)} ${r.totalR.toFixed(0).padStart(5)}   `).join("│ ") + `│ ${String(yrs).padStart(2)}/9  ${liq}${robust ? "  ✅" : ""}`);
  }

  console.log("\n━━━ ROBUST VARIANTS (avg R > 0 in all three tests), best worst-case first ━━━");
  for (const r of rows.filter((x) => x.robust).sort((a, b) => b.minR - a.minR))
    console.log(`${r.name.padEnd(52)} worst-test avgR ${r.minR.toFixed(3)} · IS/OOS/HOLD win ${r.res.map((x) => x.win.toFixed(0)).join("/")}% · positive years ${r.yrs}/9 · avg hold ${r.res[0].days.toFixed(0)}d · funding paid IS $${r.res[0].funding.toFixed(0)}`);
}

/**
 * Part 2 (npx tsx scripts/research-crypto.ts --part2): leverage sensitivity and per-coin breakdown.
 * Leverage does not change the risk per trade (fixed $ risk); it only decides which stops are allowed
 * (liquidation distance) and how much margin is locked. 1× = no liquidation constraint.
 */
async function part2() {
  mkdirSync(CACHE, { recursive: true });
  const main = await Promise.all(CRYPTO_UNIVERSE.map((u) => loadCoin(u.symbol)));
  const hold: Coin[] = [];
  for (const s of CRYPTO_HOLDOUT) hold.push(await loadCoin(s));
  const ok = marketOkDates(main[0].c, 50);
  const tests: [string, Coin[], string, string][] = [["IS", main, "2018-01-01", "2022-12-31"], ["OOS", main, "2023-01-01", "2026-12-31"], ["HOLD", hold, "2018-01-01", "2026-12-31"]];
  const top: [string, Entry, number, Partial<ExecParams>][] = [
    ["Donchian 20 · long · ½ at 1:2 + trail", ENTRIES[3], 1, EXITS[1][1]],
    ["Donchian 20 · long · 1:2 fixed", ENTRIES[3], 1, EXITS[0][1]],
    ["Donchian 20 · both · ½ at 1:2 + trail", ENTRIES[3], 0, EXITS[1][1]],
    ["Donchian 55 · both · ½ at 1:2 + trail", ENTRIES[2], 0, EXITS[1][1]],
  ];
  console.log("━━━ PART 2: leverage sensitivity (same $10 risk per trade) ━━━");
  for (const [name, e, dir, xp] of top) {
    for (const lev of [1, 3, 5, 10]) {
      const exec = { ...BASE_EXEC, direction: dir, leverage: lev, ...xp } as ExecParams;
      const res = tests.map(([, coins, from, to]) => st(run(coins, ok, e, exec, from, to).trades));
      console.log(`${`${name} · ${lev}×`.padEnd(46)}` + res.map((r, k) => `${tests[k][0]} ${String(r.n).padStart(4)}t ${r.win.toFixed(0).padStart(3)}% ${r.avgR.toFixed(3).padStart(6)}R`).join("  │ "));
    }
  }
  console.log("\n━━━ per coin, Donchian 20 · long · ½ at 1:2 + trail, 2018 → today ━━━");
  for (const lev of [3, 10]) for (const k of main) {
    const exec = { ...BASE_EXEC, direction: 1, leverage: lev, ...EXITS[1][1] } as ExecParams;
    const s = st(run([k], ok, ENTRIES[3], exec, "2018-01-01", "2026-12-31").trades);
    console.log(`${lev}× ${k.sym.padEnd(9)} trades ${String(s.n).padStart(3)} · win ${s.win.toFixed(1)}% · avg ${s.avgR.toFixed(3)}R · total ${s.totalR.toFixed(1)}R ($${s.pnl.toFixed(0)} at $10 risk) · funding $${s.funding.toFixed(0)} · avg hold ${s.days.toFixed(0)}d`);
  }
}

if (process.argv.includes("--part2")) part2();
else main();
