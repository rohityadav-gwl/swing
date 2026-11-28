import { breakout52w } from "./breakout-52w";
import { smaBounce } from "./sma-bounce";
import type { Strategy } from "./types";

/**
 * Registry of strategies shown in the app. Add new ones here.
 * Research-only candidates that did not qualify live in ./candidates (see its README).
 */
export const STRATEGIES: Strategy[] = [smaBounce, breakout52w];

export const DEFAULT_STRATEGY_ID = smaBounce.id;

export function getStrategy(id: string): Strategy {
  const s = STRATEGIES.find((x) => x.id === id);
  if (!s) throw new Error(`Unknown strategy "${id}"`);
  return s;
}

export type { Strategy };
