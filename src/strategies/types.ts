import type { Candle, Evaluation, ParamDef, Params } from "@/engine/types";

/** A stock that has NOT triggered yet but is close to this strategy's entry (watchlist). */
export interface WatchItem {
  /** Distance to the trigger, in the strategy's own unit (smaller = closer) */
  distance: number;
  distanceLabel: string;
  /** Estimated chance (%) of a signal within the next 7 trading days, from historical calibration */
  chance: number;
  /** Price level to watch (e.g. the SMA, or the 52-week high) */
  level: number;
  /** Plain-English trigger condition */
  trigger: string;
  /** Which side the setup is for (default long) */
  side?: "long" | "short";
}

/**
 * A strategy plugin. It only decides WHERE to enter and the stop/target;
 * execution, position sizing, market filter, cooldown and portfolio limits are handled by the engine.
 *
 * To add a strategy: create a file in src/strategies/, implement this interface, register it in index.ts.
 */
export interface Strategy {
  /** Stable id stored with saved backtests — never rename */
  id: string;
  name: string;
  /** One-paragraph plain-English rules, may use the current params */
  describe(p: Params): string;
  params: ParamDef[];
  /** Bars of history needed before the first tradable bar */
  warmupBars(p: Params): number;
  /** Pure function over daily candles (oldest first) */
  evaluate(candles: Candle[], p: Params): Evaluation;
  /**
   * Optional watchlist support: is the LAST candle close to an entry (but not a signal yet)?
   * Return null when the setup structure is not in place.
   */
  watch?(candles: Candle[], p: Params, side?: "long" | "short"): WatchItem | null;
}
