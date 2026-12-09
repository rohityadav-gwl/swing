"use client";

import { useState } from "react";
import { EXEC_PARAMS } from "@/engine/execution";
import { defaultsOf } from "@/engine/params";
import type { Params } from "@/engine/types";
import { DEFAULT_STRATEGY_ID, getStrategy } from "@/strategies";
import { CRYPTO_PRESETS, CRYPTO_STRATEGY } from "./presets";

/**
 * Strategy id + its params + engine params, with defaults reset when the strategy changes.
 * `onStrategy` is told about a stock strategy picked by the user (e.g. to switch to that strategy's stock list).
 */
export function useRunConfig(onStrategy?: (id: string) => void) {
  const [strategyId, setStrategyId] = useState(DEFAULT_STRATEGY_ID);
  const [params, setParams] = useState<Params>(() => defaultsOf(getStrategy(DEFAULT_STRATEGY_ID).params));
  const [exec, setExec] = useState<Params>(() => defaultsOf(EXEC_PARAMS));
  const [crypto, setCrypto] = useState(false);
  const strategy = getStrategy(strategyId);
  return {
    strategy,
    params,
    exec,
    /** True when the universe is crypto: $ labels, crypto presets */
    crypto,
    setParams,
    setExec,
    setStrategy(id: string) {
      setStrategyId(id);
      setParams(defaultsOf(getStrategy(id).params));
      if (!crypto) onStrategy?.(id);
    },
    /** Switch between the stock and crypto setups when the universe changes market (no-op otherwise). */
    setMarket(isCrypto: boolean) {
      if (isCrypto === crypto) return;
      setCrypto(isCrypto);
      const base = defaultsOf(EXEC_PARAMS);
      if (isCrypto) {
        setStrategyId(CRYPTO_STRATEGY.id);
        setParams({ ...defaultsOf(getStrategy(CRYPTO_STRATEGY.id).params), ...CRYPTO_STRATEGY.params });
        setExec({ ...base, ...CRYPTO_PRESETS[0].exec });
      } else {
        setStrategyId(DEFAULT_STRATEGY_ID);
        setParams(defaultsOf(getStrategy(DEFAULT_STRATEGY_ID).params));
        setExec(base);
      }
    },
    /** Query string for the chart page: strategy=…&p.x=…&e.y=… */
    chartQuery() {
      const q = new URLSearchParams({ strategy: strategyId });
      for (const [k, v] of Object.entries(params)) q.set(`p.${k}`, String(v));
      for (const [k, v] of Object.entries(exec)) q.set(`e.${k}`, String(v)); // same exits, sides and filters as the backtest
      return q.toString();
    },
  };
}

export type RunConfig = ReturnType<typeof useRunConfig>;
