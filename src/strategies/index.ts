import { breakout52w } from "./breakout-52w";
import { donchian20 } from "./donchian";
import { smaBounce } from "./sma-bounce";
import type { Strategy } from "./types";

/**
 * Registry of strategies shown in the app. Add new ones here.
 * Research-only candidates that did not qualify live in ./candidates (see its README).
 */
export const STRATEGIES: Strategy[] = [smaBounce, breakout52w];

/** Strategies offered for crypto (research: the SMA50 bounce loses money on crypto, so it is not listed). */
export const CRYPTO_STRATEGIES: Strategy[] = [donchian20];

const ALL = [...STRATEGIES, ...CRYPTO_STRATEGIES];

export const strategiesFor = (crypto: boolean) => (crypto ? CRYPTO_STRATEGIES : STRATEGIES);

export const DEFAULT_STRATEGY_ID = smaBounce.id;

export function getStrategy(id: string): Strategy {
  const s = ALL.find((x) => x.id === id);
  if (!s) throw new Error(`Unknown strategy "${id}"`);
  return s;
}

export type { Strategy };
