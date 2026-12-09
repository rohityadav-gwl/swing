import type { Params } from "@/engine/types";

/** One-click rule profiles (engine params only — strategy setup stays as configured). */
/** Your ₹5L account plan (docs/plan-5-lakh.md). Kept in one place so presets and docs agree. */
const MY_PLAN: Params = { riskPerTrade: 5000, capitalPerTrade: 100000, maxCapital: 500000, chargesPct: 0.25 };

export const RULE_PRESETS: { id: string; label: string; hint: string; exec: Params }[] = [
  {
    id: "yours",
    label: "Your rules",
    hint: "₹5L capital · ₹5,000 risk per trade (max ₹1L per position) · NIFTY above its 50-SMA. Backtest NIFTY 200, 2017–26: ₹9.3L profit, 18.7% a year, worst fall ₹0.79L, 1 losing year",
    exec: { ...MY_PLAN, marketSma: 50, stockSma: 0, cooldownBars: 0 },
  },
  { id: "sma200", label: "+ 200-SMA", hint: "Your rules plus: the stock must be above its 200-SMA. Backtest: ₹7.2L, worst fall ₹1.01L, 3 losing years", exec: { ...MY_PLAN, marketSma: 50, stockSma: 200, cooldownBars: 0 } },
  { id: "strict", label: "Strict", hint: "Your rules plus the 200-SMA filter and a 10-bar cooldown after a stop loss", exec: { ...MY_PLAN, marketSma: 50, stockSma: 200, cooldownBars: 10 } },
  { id: "raw", label: "No filters", hint: "Your sizing, but every signal taken with no market or trend filter", exec: { ...MY_PLAN, marketSma: 0, stockSma: 0, cooldownBars: 0 } },
];

/**
 * Each stock strategy runs as its own account: its own ₹5L ("Your rules" sizing) and its own stock list.
 * Lists from the universe test (Dec 2026, 2017–22 and 2023–26 checked separately, ₹5L each):
 *  - SMA bounce: NIFTY 50. Bigger lists added risk, not profit; on NIFTY 500 one small-cap gap cost ₹75k in a single trade.
 *  - 52-week high: NIFTY 500. On NIFTY 50 it made 2.8% a year in 2023–26; NIFTY 500 beat it in both periods.
 */
export const STOCK_PLANS: { strategy: string; index: string; label: string }[] = [
  { strategy: "sma-bounce", index: "NIFTY50", label: "SMA bounce" },
  { strategy: "breakout-52w", index: "NIFTY500", label: "52-week high" },
];

/** The stock list a strategy runs on by default (NIFTY 50 for anything without its own plan). */
export const defaultIndexFor = (strategyId: string) => STOCK_PLANS.find((p) => p.strategy === strategyId)?.index ?? "NIFTY50";

/** Capital of one strategy's account (every stock plan uses "Your rules": ₹5L). */
export const STRATEGY_CAPITAL = MY_PLAN.maxCapital;
export const MAX_PER_POSITION = MY_PLAN.capitalPerTrade;

/**
 * Your $1,000 crypto plan (scripts/research-crypto.ts): daily 20-day breakout, LONG and SHORT — longs only while
 * BTC is above its 50-SMA, shorts only while below — book half at 1:2 and trail the rest on the 20-EMA.
 * Every key the crypto engine uses is set, so switching from stocks never leaves stock settings behind.
 * Backtest numbers: BTC + ETH + gold, 2018 → 2026-11, $1,000 account.
 */
const CRYPTO_PLAN: Params = {
  capitalPerTrade: 500, maxCapital: 1000, maxOpenPositions: 0, chargesPct: 0.11, maintenanceMarginPct: 0.5, qtyStep: 0.0001,
  marketSma: 50, stockSma: 0, cooldownBars: 0, direction: 0, bookPct: 50, lockR: 0, trailEma: 20, trailAtr: 0,
};

export const CRYPTO_PRESETS: typeof RULE_PRESETS = [
  {
    id: "crypto-yours",
    label: "Your crypto rules",
    hint: "$1,000 · $50 risk per trade · 5× · long when BTC is above its 50-SMA, short when below · half at 1:2, rest trails the 20-EMA. Backtest 2018–26: 163 trades, 43% win, +$2,362, worst fall $552, only 2024 lost (−$93)",
    exec: { ...CRYPTO_PLAN, riskPerTrade: 50, leverage: 5 },
  },
  {
    id: "crypto-safer",
    label: "Safer start",
    hint: "Same rules at $25 risk per trade. Backtest: +$1,177, worst fall $282",
    exec: { ...CRYPTO_PLAN, riskPerTrade: 25, leverage: 5 },
  },
  {
    id: "crypto-10x",
    label: "$50 at 10×",
    hint: "10× skips setups whose stop is beyond the ~9.5% liquidation point, which leaves the cleaner ones. Backtest: 118 trades, 48% win, +$2,911, worst fall $450",
    exec: { ...CRYPTO_PLAN, riskPerTrade: 50, leverage: 10 },
  },
  {
    id: "crypto-long",
    label: "Long only",
    hint: "$50 at 10×, longs only (highest win rate). Backtest: 85 trades, 51% win, +$2,544, worst fall $497, but 2018 and 2022 lost $156 and $433",
    exec: { ...CRYPTO_PLAN, riskPerTrade: 50, leverage: 10, direction: 1 },
  },
];

/** The research strategy for crypto (its defaults are the researched settings). */
export const CRYPTO_STRATEGY = { id: "donchian-20", params: {} } as const;

export const presetsFor = (crypto: boolean) => (crypto ? CRYPTO_PRESETS : RULE_PRESETS);

export function matchPreset(exec: Params, presets = RULE_PRESETS): string | null {
  return presets.find((p) => Object.entries(p.exec).every(([k, v]) => exec[k] === v))?.id ?? null;
}
