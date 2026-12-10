import { EXEC_PARAMS } from "@/engine/execution";
import { defaultsOf } from "@/engine/params";
import { CRYPTO_PRESETS, CRYPTO_STRATEGY, RULE_PRESETS, STOCK_PLANS } from "@/components/presets";

/**
 * The strategy setups the daily job alerts on and the paper accounts trade: the Dashboard's settings, in one place
 * so alerts and paper trades can never drift apart.
 */

export type Market = "stock" | "crypto";

export interface Plan {
  market: Market;
  index: string;
  strategy: string;
  params: Record<string, number>;
  exec: Record<string, number>;
}

/** Stocks: one plan per strategy ("Your rules" sizing, its own ₹5L and stock list), as on the Dashboard. */
export const stockPlans = (): Plan[] =>
  STOCK_PLANS.map((sp) => ({
    market: "stock",
    index: sp.index,
    strategy: sp.strategy,
    params: {},
    exec: { ...defaultsOf(EXEC_PARAMS), ...RULE_PRESETS.find((p) => p.id === "yours")!.exec },
  }));

/** Crypto: the Dashboard's crypto section ("Your crypto rules"). */
export const cryptoPlan = (): Plan => ({
  market: "crypto",
  index: "CRYPTO",
  strategy: CRYPTO_STRATEGY.id,
  params: { ...CRYPTO_STRATEGY.params },
  exec: { ...defaultsOf(EXEC_PARAMS), ...CRYPTO_PRESETS[0].exec },
});
