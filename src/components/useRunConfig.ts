"use client";

import { useState } from "react";
import { EXEC_PARAMS } from "@/engine/execution";
import { defaultsOf } from "@/engine/params";
import type { Params } from "@/engine/types";
import { DEFAULT_STRATEGY_ID, getStrategy } from "@/strategies";

/** Strategy id + its params + engine params, with defaults reset when the strategy changes. */
export function useRunConfig() {
  const [strategyId, setStrategyId] = useState(DEFAULT_STRATEGY_ID);
  const [params, setParams] = useState<Params>(() => defaultsOf(getStrategy(DEFAULT_STRATEGY_ID).params));
  const [exec, setExec] = useState<Params>(() => defaultsOf(EXEC_PARAMS));
  const strategy = getStrategy(strategyId);
  return {
    strategy,
    params,
    exec,
    setParams,
    setExec,
    setStrategy(id: string) {
      setStrategyId(id);
      setParams(defaultsOf(getStrategy(id).params));
    },
    /** Query string for the chart page: strategy=…&p.x=…&e.y=… */
    chartQuery() {
      const q = new URLSearchParams({ strategy: strategyId });
      for (const [k, v] of Object.entries(params)) q.set(`p.${k}`, String(v));
      q.set("e.marketSma", String(exec.marketSma));
      q.set("e.stockSma", String(exec.stockSma));
      return q.toString();
    },
  };
}

export type RunConfig = ReturnType<typeof useRunConfig>;
