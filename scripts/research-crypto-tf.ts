/**
 * Research part 3: which CANDLE TIMEFRAME (and leverage) works best for BTC / ETH / gold?
 *
 * Same pre-registered rules on every timeframe, measured in bars (Turtle-style):
 *   Entries  Donchian 20 · Donchian 55 (no volume rule) · SMA50 bounce/rejection
 *   Sides    long only · both
 *   Exits    1:2 fixed · ½ at 1:2 then trail the rest on a close beyond the 20-bar EMA
 *   Stop     1 ATR(14 bars) beyond the setup candle
 *   Regime   BTC daily close vs its 50-day SMA. Daily bars use that day's close (signal is at the close);
 *            intraday bars use the PREVIOUS day's regime (no look-ahead)
 *   Costs    0.055% taker fee per side; Bybit funding assigned to the bar in which it was paid
 *            (0.01% per 8 h where no history)
 *   Sizing   $10 risk per trade (1% of $1,000), $1,000 margin limit, one position per coin
 * Timeframes 1d · 12h · 4h · 1h        Leverage 10× (sensitivity 3× / 5× for the winner)
 * Tests      IS = BTC+ETH+PAXG 2018–2022 · OOS = same 2023→ · HOLD = 11 other coins 2018→
 * Winner     robust (avg R > 0 in all three tests) with the most $ per year on BTC+ETH+gold
 *            and a max drawdown no worse than 2× the daily winner's.
 *
 *   npx tsx scripts/research-crypto-tf.ts       (first run downloads 4 timeframes × 14 coins into .cache/crypto-tf)
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { applyLeverageFilter, applyMarketFilter, candidatesFor, EXEC_PARAMS, marketOkDates, runPortfolio, type ExecParams, type Trade } from "../src/engine/execution";
import { defaultsOf } from "../src/engine/params";
import type { Candle, Params } from "../src/engine/types";
import { CRYPTO_HOLDOUT, CRYPTO_UNIVERSE, fetchCryptoKlines, fetchFundingEvents, type CryptoInterval } from "../src/lib/crypto";
import { breakout52w } from "../src/strategies/breakout-52w";
import { breakoutRetest } from "../src/strategies/breakout-retest";
import { smaBounce } from "../src/strategies/sma-bounce";
import type { Strategy } from "../src/strategies/types";

const CACHE = ".cache/crypto-tf";
const TFS: CryptoInterval[] = ["1d", "12h", "4h", "1h"];
const BAR_HOURS: Record<CryptoInterval, number> = { "1d": 24, "12h": 12, "4h": 4, "1h": 1 };
type Coin = { sym: string; c: Candle[]; funding: Map<string, number> };

const barKey = (ms: number, tf: CryptoInterval) => (tf === "1d" ? new Date(ms).toISOString().slice(0, 10) : new Date(ms).toISOString().slice(0, 16).replace("T", " "));
const barStart = (key: string) => Date.parse(key.length === 10 ? `${key}T00:00:00Z` : `${key.replace(" ", "T")}:00Z`);

async function cached<T>(file: string, make: () => Promise<T>): Promise<T> {
  if (existsSync(file)) {
    const d = JSON.parse(readFileSync(file, "utf8"));
    if (Date.now() - d.at < 24 * 3600e3) return d.v;
  }
  const v = await make();
  writeFileSync(file, JSON.stringify({ at: Date.now(), v }));
  return v;
}

async function loadCoin(sym: string, tf: CryptoInterval): Promise<Coin> {
  const all = await cached(`${CACHE}/${sym}-${tf}.json`, () => fetchCryptoKlines(sym, "2017-01-01", tf));
  const events = await cached(`${CACHE}/${sym}-funding.json`, () => fetchFundingEvents(sym, "2017-01-01"));
  const c = all.slice(0, -1); // drop the unfinished bar
  const funding = new Map<string, number>();
  for (const e of events) {
    const k = barKey(Math.floor(e.t / (BAR_HOURS[tf] * 3600e3)) * BAR_HOURS[tf] * 3600e3, tf);
    funding.set(k, (funding.get(k) ?? 0) + e.rate);
  }
  const firstEvent = events[0]?.t ?? Infinity;
  const fallback = 0.0001 * (BAR_HOURS[tf] / 8);
  for (const b of c) if (!funding.has(b.date) && barStart(b.date) < firstEvent) funding.set(b.date, fallback);
  return { sym, c, funding };
}

const ENTRIES: { id: string; strategy: Strategy; params: Partial<Params> }[] = [
  { id: "Donchian 20", strategy: breakout52w, params: { lookback: 20, volMult: 0 } },
  { id: "Donchian 55", strategy: breakout52w, params: { lookback: 55, volMult: 0 } },
  { id: "SMA50 bounce", strategy: smaBounce, params: {} },
  // Support/resistance: retest of a broken 20-bar high/low (added at the user's request; same pre-registered defaults).
  { id: "Breakout retest 20", strategy: breakoutRetest, params: {} },
];
const SIDES: [string, number][] = [["long", 1], ["both", 0]];
const EXITS: [string, Partial<ExecParams>][] = [["1:2 fixed", { bookPct: 100 }], ["½ 1:2 + trail", { bookPct: 50, lockR: 0, trailEma: 20 }]];
const BASE = {
  ...defaultsOf(EXEC_PARAMS), riskPerTrade: 10, capitalPerTrade: 500, maxCapital: 1000, maxOpenPositions: 0,
  chargesPct: 0.11, leverage: 10, maintenanceMarginPct: 0.5, qtyStep: 0.0001, marketSma: 50, stockSma: 0, cooldownBars: 0,
} as unknown as ExecParams;

function regimeKeys(btcDaily: Candle[], coins: Coin[], tf: CryptoInterval): Set<string> {
  const okDays = marketOkDates(btcDaily, 50);
  if (tf === "1d") return okDays;
  const prevDay = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  const keys = new Set<string>();
  for (const k of coins) for (const b of k.c) if (okDays.has(prevDay(b.date.slice(0, 10)))) keys.add(b.date);
  return keys;
}

function run(coins: Coin[], ok: Set<string>, e: (typeof ENTRIES)[number], exec: ExecParams, from: string, to: string): Trade[] {
  const cands = coins.flatMap((k) => {
    let ev = e.strategy.evaluate(k.c, { ...defaultsOf(e.strategy.params), ...e.params } as Params);
    ev = applyLeverageFilter(applyMarketFilter(ev, ok, 50, "BTC"), exec);
    return candidatesFor(k.sym, k.c, ev.signals, exec, from, `${to}~`, k.funding);
  });
  return runPortfolio(cands, exec).trades.filter((t) => t.reason !== "open");
}

function st(t: Trade[]) {
  const n = t.length;
  let eq = 0, pk = 0, dd = 0;
  for (const x of [...t].sort((a, b) => a.exitDate.localeCompare(b.exitDate))) { eq += x.pnl; pk = Math.max(pk, eq); dd = Math.max(dd, pk - eq); }
  const costR = n ? t.reduce((a, x) => a + ((x.entry + x.exit) * x.qty * 0.0011) / 2 / (Math.abs(x.entry - x.stopLoss) * x.qty) + (x.funding ?? 0) / (Math.abs(x.entry - x.stopLoss) * x.qty), 0) / n : 0;
  return { n, win: n ? (t.filter((x) => x.pnl > 0).length / n) * 100 : 0, avgR: n ? t.reduce((a, x) => a + x.r, 0) / n : 0, pnl: eq, dd, costR };
}

async function main() {
  mkdirSync(CACHE, { recursive: true });
  const btcDaily = (await loadCoin("BTCUSDT", "1d")).c;
  const years = (Date.now() - Date.parse("2018-01-01")) / (365.25 * 86_400_000);
  const summary: string[] = [];
  for (const tf of TFS) {
    const main = await Promise.all(CRYPTO_UNIVERSE.map((u) => loadCoin(u.symbol, tf)));
    const hold: Coin[] = [];
    for (const s of CRYPTO_HOLDOUT) hold.push(await loadCoin(s, tf));
    const ok = regimeKeys(btcDaily, [...main, ...hold], tf);
    const tests: [string, Coin[], string, string][] = [["IS", main, "2018-01-01", "2022-12-31"], ["OOS", main, "2023-01-01", "2026-12-31"], ["HOLD", hold, "2018-01-01", "2026-12-31"]];
    console.log(`\n████ ${tf} candles ████`);
    console.log(`${"variant".padEnd(36)}` + tests.map(([k]) => `${k.padEnd(24)}`).join("│ ") + "│ BTC+ETH+gold 2018→: $/yr  maxDD  cost/trade");
    for (const e of ENTRIES) for (const [sname, dir] of SIDES) for (const [xname, xp] of EXITS) {
      const exec = { ...BASE, direction: dir, ...xp } as ExecParams;
      const res = tests.map(([, coins, from, to]) => st(run(coins, ok, e, exec, from, to)));
      const all = st(run(main, ok, e, exec, "2018-01-01", "2026-12-31"));
      const robust = res.every((r) => r.n >= 10 && r.avgR > 0);
      const name = `${e.id} · ${sname} · ${xname}`;
      console.log(`${name.padEnd(36)}` + res.map((r) => `${String(r.n).padStart(5)} ${r.win.toFixed(0).padStart(3)}% ${r.avgR.toFixed(3).padStart(6)}R    `).join("│ ") +
        `│ ${(all.pnl / years).toFixed(0).padStart(6)}  ${all.dd.toFixed(0).padStart(5)}  ${all.costR.toFixed(2)}R${robust ? "  ✅" : ""}`);
      if (robust) summary.push(`${tf.padEnd(4)} ${name.padEnd(36)} $${(all.pnl / years).toFixed(0)}/yr · maxDD $${all.dd.toFixed(0)} · ${all.n} trades (${(all.n / years).toFixed(0)}/yr) · win ${all.win.toFixed(0)}% · worst-test ${Math.min(...res.map((r) => r.avgR)).toFixed(3)}R · costs ${all.costR.toFixed(2)}R/trade`);
    }
  }
  console.log("\n━━━ ROBUST VARIANTS (avg R > 0 in all three tests) ━━━");
  summary.forEach((l) => console.log(l));
}
main();
