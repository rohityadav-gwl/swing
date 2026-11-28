/**
 * Crypto watchlist calibration: for a coin that closed at or below its prior 20-day high (no signal today),
 * how often does the 20-day breakout fire (green close above the prior 20-day high) within the next 7 daily candles?
 * Bucketed by distance to the high in ATR(14). Fitted 2018–2022 on all 14 coins, checked on 2023 → today.
 *
 *   npx tsx scripts/research-crypto-watch.ts    (needs .cache/crypto from scripts/research-crypto.ts)
 */
import { readFileSync } from "node:fs";
import { atr, priorHighest, priorLowest } from "../src/engine/indicators";
import type { Candle } from "../src/engine/types";
import { CRYPTO_HOLDOUT, CRYPTO_UNIVERSE } from "../src/lib/crypto";

const BOUNDS = [0.25, 0.5, 0.75, 1, 1.5, 2, 3, 5, Infinity];
const H = 7, LOOKBACK = 20;
const today = new Date().toISOString().slice(0, 10);

type Tally = { n: number; hit: number }[];
const blank = (): Tally => BOUNDS.map(() => ({ n: 0, hit: 0 }));
const fit = blank(), check = blank();
const sFit = blank(), sCheck = blank(); // short side: distance above the prior 20-day low, red close below it

for (const sym of [...CRYPTO_UNIVERSE.map((u) => u.symbol), ...CRYPTO_HOLDOUT]) {
  const c = (JSON.parse(readFileSync(`.cache/crypto/${sym}.json`, "utf8")).c as Candle[]).filter((x) => x.date < today);
  const hh = priorHighest(c.map((x) => x.high), LOOKBACK);
  const a = atr(c, 14);
  const signal = c.map((x, i) => hh[i] != null && x.close > hh[i]! && x.close > x.open);
  for (let i = 0; i + H < c.length; i++) {
    if (hh[i] == null || a[i] == null || a[i]! <= 0 || c[i].close > hh[i]! || signal[i]) continue;
    const d = (hh[i]! - c[i].close) / a[i]!;
    const b = BOUNDS.findIndex((x) => d <= x);
    const hit = signal.slice(i + 1, i + 1 + H).some(Boolean);
    const t = c[i].date < "2023-01-01" ? fit : check;
    t[b].n++;
    if (hit) t[b].hit++;
  }
  const ll = priorLowest(c.map((x) => x.low), LOOKBACK);
  const down = c.map((x, i) => ll[i] != null && x.close < ll[i]! && x.close < x.open);
  for (let i = 0; i + H < c.length; i++) {
    if (ll[i] == null || a[i] == null || a[i]! <= 0 || c[i].close < ll[i]! || down[i]) continue;
    const d = (c[i].close - ll[i]!) / a[i]!;
    const b = BOUNDS.findIndex((x) => d <= x);
    const t = c[i].date < "2023-01-01" ? sFit : sCheck;
    t[b].n++;
    if (down.slice(i + 1, i + 1 + H).some(Boolean)) t[b].hit++;
  }
}

console.log("distance (ATR) ≤   fit 2018–22: n  chance   │ check 2023→: n  chance");
BOUNDS.forEach((b, k) => {
  const f = fit[k], c = check[k];
  console.log(`${String(b).padStart(8)}          ${String(f.n).padStart(6)}  ${((f.hit / (f.n || 1)) * 100).toFixed(0).padStart(4)}%   │ ${String(c.n).padStart(6)}  ${((c.hit / (c.n || 1)) * 100).toFixed(0).padStart(4)}%`);
});
console.log(`\nTable for the app: [${BOUNDS.map((b, k) => `[${b === Infinity ? "Infinity" : b}, ${Math.round((fit[k].hit / (fit[k].n || 1)) * 100)}]`).join(", ")}]`);

console.log("\nSHORT side (distance above the 20-day low)");
BOUNDS.forEach((b, k) => {
  const f = sFit[k], c = sCheck[k];
  console.log(`${String(b).padStart(8)}          ${String(f.n).padStart(6)}  ${((f.hit / (f.n || 1)) * 100).toFixed(0).padStart(4)}%   │ ${String(c.n).padStart(6)}  ${((c.hit / (c.n || 1)) * 100).toFixed(0).padStart(4)}%`);
});
console.log(`Short table: [${BOUNDS.map((b, k) => `[${b === Infinity ? "Infinity" : b}, ${Math.round((sFit[k].hit / (sFit[k].n || 1)) * 100)}]`).join(", ")}]`);
