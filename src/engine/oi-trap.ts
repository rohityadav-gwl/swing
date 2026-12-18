import { maxOi, type OiStrike } from "./max-oi";
import { optionCharges, type OptionSide } from "./options-momentum";

/**
 * OI trap momentum on F&O stocks (the user's rules, Dec 2026), paper-traded live from NSE's option chain.
 * The main purpose is data collection: every F&O stock's option chain is saved every 15 minutes, so the rules
 * can later be studied on real intraday OI. The paper trades run on the same snapshots.
 *
 *  - Levels: yesterday's max Call OI strike and max Put OI strike (yesterday's final OI from NSE's F&O bhavcopy,
 *    nearest monthly expiry, strikes within ±20% of yesterday's close). Fixed for the whole day.
 *  - Watch: yesterday's close within ±2% of a level.
 *  - Window: from the 15th of the month until the day before this month's expiry (no new entry on expiry day).
 *  - Signal, checked on each 15-minute candle close (9:30 … 15:15):
 *      bull: yesterday's close <= Call level < price, and that strike's Call OI <= 80% of yesterday's → buy CE
 *      bear: yesterday's close >= Put level > price, and that strike's Put OI <= 80% of yesterday's  → buy PE
 *    The option: at least 1 strike OTM (above the ATM one for a CE, below for a PE), and further out until 1 lot
 *    (ask × lot) costs at most ₹11,000, but never beyond 3 strikes OTM: no trade then (user's rules, 18 Dec 2026;
 *    until then 1 OTM from 17 Dec, ATM before). 1 lot.
 *    One open trade per stock and side. After an exit, a new entry needs a fresh signal on a later day.
 *  - Exits (no target): premium at or below 50% of the entry → out; once the premium has reached +50%, a fall of
 *    35% from its highest → out (trailing; 25% until 18 Dec evening); at 3:25 PM of the 3rd trading day after the entry → out, profit or
 *    loss; on expiry day at 3:15 PM → out. (Until 18 Dec: "no momentum by day 2" instead of trailing / day 3.)
 *  - Paper fills: buy at the ask, sell at the bid (the last price ± 0.5% when NSE shows no bid / ask).
 *
 * Research (daily bhavcopies 2020–2026, close-of-day version): about break-even overall; PE side positive and
 * CE side negative in all three tests. The 15-minute version had no history to test, hence this collection.
 */

export const OI_TRAP_RULES = {
  /** Watch list: yesterday's close within this % of a level */
  watchPct: 2,
  /** Signal: OI at the level strike fell to at most this share of yesterday's */
  oiKeep: 0.8,
  /** Window starts on this day of the month */
  fromDay: 15,
  /** Only strikes within ±20% of the price count for the max OI levels (as on the scanner) */
  band: 0.2,
  /** Saved snapshots keep strikes within ±10% of the price (every level that can signal is within ±2%) */
  snapshotBand: 0.1,
  /** 15-minute candle closes on which signals are checked */
  firstSlot: "09:30",
  lastEntrySlot: "15:15",
  /** Snapshots are saved for every slot up to the close */
  lastSlot: "15:30",
  /** A slot is processed only this many minutes after it closed (a later check skips it) */
  slotGraceMin: 10,
  /** Strikes out of the money from the ATM strike, at least (0 = ATM) */
  otmSteps: 1,
  /** …and further out until 1 lot (ask × lot size) costs at most this, ₹ */
  maxLotCost: 11000,
  /** …but no further than this many strikes OTM (no trade when even that lot costs more) */
  maxOtmSteps: 3,
  stopMult: 0.5,
  /** Trailing exit: armed once the premium reaches entry × trailFrom; out when it falls to peak × trailKeep */
  trailFrom: 1.5,
  trailKeep: 0.65,
  /** Time exit: at dayCloseAt on this trading day after the entry, profit or loss */
  holdDays: 3,
  dayCloseAt: "15:25",
  /** No exit checks after this time (every exit happens by 3:25 PM) */
  lastExitAt: "15:25",
  expiryExitAt: "15:15",
  /** Paper slippage when NSE shows no bid / ask, % of the last price */
  fallbackSlippagePct: 0.5,
};
export type OiTrapRules = typeof OI_TRAP_RULES;
export type TrapDirection = "bull" | "bear";

const paise = (p: number) => Math.round(p * 100 + 1e-6) / 100;
export const hhmm = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
const minutesOf = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

/** All 15-minute candle closes of the day: 09:30, 09:45 … 15:30. */
export const SLOTS: string[] = (() => {
  const out: string[] = [];
  for (let m = minutesOf(OI_TRAP_RULES.firstSlot); m <= minutesOf(OI_TRAP_RULES.lastSlot); m += 15) out.push(hhmm(m));
  return out;
})();

/** The latest candle close at or before `minutes` that is still within the grace period, else null. */
export function currentSlot(minutes: number, rules: OiTrapRules = OI_TRAP_RULES): string | null {
  let s: string | null = null;
  for (const slot of SLOTS) if (minutesOf(slot) <= minutes) s = slot;
  return s && minutes - minutesOf(s) <= rules.slotGraceMin ? s : null;
}

/** Signals are looked for from the 15th until the day before this month's expiry. */
export function inWindow(today: string, expiry: string | null, rules: OiTrapRules = OI_TRAP_RULES): boolean {
  if (!expiry) return false;
  return Number(today.slice(8, 10)) >= rules.fromDay && expiry.slice(0, 7) === today.slice(0, 7) && today < expiry;
}

export interface TrapLevel {
  strike: number;
  /** Yesterday's final OI at the strike (contracts) */
  oi: number;
}
export interface TrapBase {
  prevClose: number;
  call: TrapLevel | null;
  put: TrapLevel | null;
  /** Yesterday's close within ±watchPct of the level */
  watchCall: boolean;
  watchPut: boolean;
}

/** The day's fixed levels from yesterday's chain and close. */
export function trapBase(prev: OiStrike[], prevClose: number, rules: OiTrapRules = OI_TRAP_RULES): TrapBase {
  const m = maxOi(prev, prevClose, rules.band);
  const near = (k: number | null) => k != null && (Math.abs(prevClose - k) / k) * 100 <= rules.watchPct;
  return {
    prevClose,
    call: m.callStrike != null ? { strike: m.callStrike, oi: m.callOi } : null,
    put: m.putStrike != null ? { strike: m.putStrike, oi: m.putOi } : null,
    watchCall: near(m.callStrike),
    watchPut: near(m.putStrike),
  };
}

/** Is there a signal on this candle close? `oiNow` = OI at the level strike now (Call for bull, Put for bear). */
export function isSignal(dir: TrapDirection, base: TrapBase, price: number, oiNow: number | null, rules: OiTrapRules = OI_TRAP_RULES): boolean {
  const lvl = dir === "bull" ? base.call : base.put;
  if (!lvl || !(dir === "bull" ? base.watchCall : base.watchPut) || oiNow == null || lvl.oi <= 0) return false;
  const crossed = dir === "bull" ? base.prevClose <= lvl.strike && price > lvl.strike : base.prevClose >= lvl.strike && price < lvl.strike;
  return crossed && oiNow <= lvl.oi * rules.oiKeep;
}

export const sideOf = (dir: TrapDirection): OptionSide => (dir === "bull" ? "CE" : "PE");

/** ATM strike: the listed strike nearest the price (ties to the lower one). */
export function atmStrike(strikes: number[], price: number): number | null {
  let best: number | null = null;
  for (const k of strikes) {
    if (best == null || Math.abs(k - price) < Math.abs(best - price) - 1e-9 || (Math.abs(Math.abs(k - price) - Math.abs(best - price)) <= 1e-9 && k < best)) best = k;
  }
  return best;
}

/** The strike to buy: `steps` listed strikes out of the money from the ATM one (above for a CE, below for a PE). */
export function entryStrike(strikes: number[], price: number, side: OptionSide, steps: number = OI_TRAP_RULES.otmSteps): number | null {
  const atm = atmStrike(strikes, price);
  if (atm == null) return null;
  const sorted = [...new Set(strikes)].sort((a, b) => a - b);
  return sorted[sorted.indexOf(atm) + (side === "CE" ? steps : -steps)] ?? null;
}

/**
 * The strike to buy: from `rules.otmSteps` strikes out of the money outwards, the first whose lot (fill × lot)
 * costs at most `rules.maxLotCost`, up to `rules.maxOtmSteps` strikes out (else null: no trade). `fills` maps each listed strike to its paper buy price (null: no price).
 */
export function pickStrike(
  fills: Map<number, number | null>, price: number, side: OptionSide, lot: number, rules: OiTrapRules = OI_TRAP_RULES,
): { strike: number; fill: number; steps: number } | null {
  const sorted = [...fills.keys()].sort((a, b) => a - b);
  const atm = atmStrike(sorted, price);
  if (atm == null || lot <= 0) return null;
  const i = sorted.indexOf(atm), dir = side === "CE" ? 1 : -1;
  for (let steps = rules.otmSteps; steps <= rules.maxOtmSteps; steps++) {
    const strike = sorted[i + dir * steps];
    if (strike == null) return null;
    const fill = fills.get(strike);
    if (fill != null && fill * lot <= rules.maxLotCost) return { strike, fill, steps };
  }
  return null;
}

export interface Quote {
  ltp: number;
  bid: number;
  ask: number;
}
/** Paper buy: at the ask, or the last price + slippage when there is no ask. Null when nothing trades. */
export function buyFill(q: Quote | null, rules: OiTrapRules = OI_TRAP_RULES): number | null {
  if (!q) return null;
  if (q.ask > 0) return paise(q.ask);
  return q.ltp > 0 ? paise(q.ltp * (1 + rules.fallbackSlippagePct / 100)) : null;
}
/** Paper sell: at the bid, or the last price − slippage when there is no bid. */
export function sellFill(q: Quote, rules: OiTrapRules = OI_TRAP_RULES): number {
  if (q.bid > 0) return paise(q.bid);
  return paise(Math.max(0, q.ltp * (1 - rules.fallbackSlippagePct / 100)));
}

/** "no-momentum" only on trades closed before 18 Dec 2026 (the old day-2 rule). */
export type TrapExit = "stop" | "trail" | "time" | "expiry" | "no-momentum";

/**
 * Should an open trade close at this check? `price` is the option's last price now, `peak` the highest last price
 * seen since the entry (this check included), `daysHeld` the number of trading days since the entry day
 * (entry day = 0). A trade past its 3rd day (a missed check) goes at once.
 */
export function exitReason(
  t: { entry: number; expiry: string; peak: number },
  now: { date: string; time: string; price: number; daysHeld: number },
  rules: OiTrapRules = OI_TRAP_RULES,
): TrapExit | null {
  if (now.price > 0 && now.price <= t.entry * rules.stopMult) return "stop";
  if (now.price > 0 && t.peak >= t.entry * rules.trailFrom && now.price <= t.peak * rules.trailKeep) return "trail";
  if (now.date >= t.expiry && now.time >= rules.expiryExitAt) return "expiry";
  if (now.daysHeld > rules.holdDays || (now.daysHeld === rules.holdDays && now.time >= rules.dayCloseAt)) return "time";
  return null;
}

/** Net P&L of a closed paper trade after charges, ₹. */
export const trapPnl = (qty: number, entry: number, exit: number) => (exit - entry) * qty - optionCharges(qty, entry, exit);

/**
 * Snapshot days that can leave the database: saved to file storage (`archived`), older than the last `keep` days
 * with snapshots, and older than every open trade's signal day (its "no momentum by day 2" count reads them).
 */
export function prunableDays(days: string[], archived: (day: string) => boolean, keep: number, firstOpenSignal: string | null): string[] {
  const sorted = [...new Set(days)].sort();
  const keepFrom = sorted.length > keep ? sorted[sorted.length - keep] : "";
  return sorted.filter((d) => archived(d) && d < keepFrom && (firstOpenSignal == null || d < firstOpenSignal));
}
