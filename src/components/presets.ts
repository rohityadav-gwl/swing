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

export function matchPreset(exec: Params): string | null {
  return RULE_PRESETS.find((p) => Object.entries(p.exec).every(([k, v]) => exec[k] === v))?.id ?? null;
}
