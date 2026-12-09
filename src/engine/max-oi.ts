/**
 * Maximum open interest strikes (an "OI scanner"): for each F&O stock or index, the strike with the most
 * Call OI and the one with the most Put OI on the nearest expiry, and how far the price is from each.
 * OI levels are reference points (often read as resistance / support), not signals.
 */

export interface OiStrike {
  strike: number;
  /** Open interest, contracts */
  ceOi: number;
  peOi: number;
}

export interface MaxOi {
  callStrike: number | null;
  callOi: number;
  putStrike: number | null;
  putOi: number;
}

/**
 * Strikes within ±`band` of the price (default ±20%, deep strikes are ignored). Ties go to the strike nearer
 * the price.
 */
export function maxOi(strikes: OiStrike[], spot: number, band = 0.2): MaxOi {
  const out: MaxOi = { callStrike: null, callOi: 0, putStrike: null, putOi: 0 };
  const nearer = (a: number, b: number | null) => b == null || Math.abs(a - spot) < Math.abs(b - spot);
  for (const s of strikes) {
    if (spot > 0 && Math.abs(s.strike - spot) > spot * band) continue;
    if (s.ceOi > out.callOi || (s.ceOi > 0 && s.ceOi === out.callOi && nearer(s.strike, out.callStrike))) {
      out.callStrike = s.strike;
      out.callOi = s.ceOi;
    }
    if (s.peOi > out.putOi || (s.peOi > 0 && s.peOi === out.putOi && nearer(s.strike, out.putStrike))) {
      out.putStrike = s.strike;
      out.putOi = s.peOi;
    }
  }
  return out;
}

/** (price − strike) ÷ strike × 100: negative = below the strike. */
export const distancePct = (spot: number, strike: number | null) => (strike ? ((spot - strike) / strike) * 100 : null);

/** Is the price within ±`threshold`% of the max Call / max Put OI strike? */
export function nearness(row: { spot: number } & MaxOi, threshold: number) {
  const dc = distancePct(row.spot, row.callStrike);
  const dp = distancePct(row.spot, row.putStrike);
  return {
    callDist: dc,
    putDist: dp,
    nearCall: dc != null && Math.abs(dc) <= threshold,
    nearPut: dp != null && Math.abs(dp) <= threshold,
  };
}

/** Nearest expiry on or after `today` (an expiry-day contract still trades until 3:30 PM). */
export const nearestExpiry = (expiries: string[], today: string) => [...expiries].sort().find((e) => e >= today) ?? null;
