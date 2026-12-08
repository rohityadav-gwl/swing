/**
 * NIFTY options premium momentum (the user's rules, Dec 2026), paper-traded live from NSE's option chain:
 *  - 9:20 AM, per side (CE, PE): the option whose premium is within ₹50–75 and closest to ₹62.50,
 *    on the nearest expiry after today (so it still trades at the next trading day's 9:25 AM exit;
 *    a contract expiring today, including one moved earlier by a holiday, is skipped).
 *  - BUY stop-limit when the premium reaches base × 1.5 (limit 2% above the trigger), valid for the day.
 *  - Stop loss 50% below the actual fill. Otherwise exit at 9:25 AM on the next trading day.
 *  - One entry per side per day, no re-entry. CE and PE are independent. No profit target.
 *
 * Pure functions on price snapshots (one per minute) so the rules are unit-tested apart from NSE and the database.
 */

export type OptionSide = "CE" | "PE";

export const OPTION_RULES = {
  /** Reference prices are taken at the first check from this time */
  selectAt: "09:20",
  /** …up to this time (a late check must not pick a reference from a different market) */
  selectUntil: "09:30",
  minPremium: 50,
  maxPremium: 75,
  idealPremium: 62.5,
  /** Entry trigger = base × this */
  entryMult: 1.5,
  /** Stop-limit entry: limit = trigger × (1 + this). The user's rule is "limit ≥ trigger"; 2% is the assumption */
  limitPct: 0.02,
  /** Stop loss = fill × this */
  stopMult: 0.5,
  /** Time exit on the next trading day */
  exitAt: "09:25",
  /** Entry orders are DAY orders: no fill by this time = no trade */
  dayEnd: "15:30",
  /** Paper quantity: one NIFTY lot */
  qty: 65,
  /** Slippage on each side, % of the price: paper buys at market + this %, sells at market − this % */
  slippagePct: 0.5,
  tick: 0.05,
};
export type OptionRules = typeof OPTION_RULES;

/** Prices are kept to paise so float noise (91.80000001) never decides a comparison. */
const paise = (p: number) => Math.round(p * 100 + 1e-6) / 100;
const roundUpTick = (p: number, tick: number) => paise(Math.ceil(p / tick - 1e-9) * tick);
const roundTick = (p: number, tick: number) => paise(Math.round(p / tick) * tick);

/** Nearest expiry strictly after `today` (YYYY-MM-DD). */
export function pickExpiry(expiries: string[], today: string): string | null {
  return [...expiries].sort().find((e) => e > today) ?? null;
}

export interface StrikeQuote {
  strike: number;
  price: number;
}

/** Reference option: premium in range, closest to the ideal; ties go to the cheaper one. */
export function pickReference(quotes: StrikeQuote[], rules: OptionRules = OPTION_RULES): { strike: number; base: number } | null {
  let best: { strike: number; base: number } | null = null;
  for (const q of quotes) {
    if (!(q.price >= rules.minPremium && q.price <= rules.maxPremium)) continue;
    const d = Math.abs(q.price - rules.idealPremium);
    const bd = best ? Math.abs(best.base - rules.idealPremium) : Infinity;
    if (d < bd - 1e-9 || (best && Math.abs(d - bd) <= 1e-9 && q.price < best.base)) best = { strike: q.strike, base: q.price };
  }
  return best;
}

export function entryLevels(base: number, rules: OptionRules = OPTION_RULES): { trigger: number; limit: number } {
  const trigger = roundUpTick(base * rules.entryMult, rules.tick);
  return { trigger, limit: roundTick(trigger * (1 + rules.limitPct), rules.tick) };
}

export const stopFor = (fill: number, rules: OptionRules = OPTION_RULES) => roundTick(fill * rules.stopMult, rules.tick);

/**
 * One check of a waiting stop-limit BUY. It triggers once the price reaches the trigger; from then on it is a
 * limit order that fills at the market price whenever that is at or below the limit (a jump past the limit waits).
 */
export function entryStep(
  triggered: boolean, price: number, levels: { trigger: number; limit: number }, rules: OptionRules = OPTION_RULES,
): { triggered: boolean; fill: number | null } {
  const t = triggered || price >= levels.trigger;
  return { triggered: t, fill: t && price <= levels.limit ? paise(price * (1 + rules.slippagePct / 100)) : null };
}

/** One trade from NSE's intraday price history: IST time "HH:MM:SS", ascending. */
export interface Tick {
  time: string;
  price: number;
}

/** Last traded price at or before `time` ("HH:MM:SS"), or null if nothing traded by then. */
export function priceAt(ticks: Tick[], time: string): number | null {
  let p: number | null = null;
  for (const t of ticks) {
    if (t.time > time) break;
    p = t.price;
  }
  return p;
}

/**
 * Replays a stop-limit BUY over the day's trades after `after` (the 9:20 pick), up to the end of the day.
 * Replaying from the pick every time gives the same answer however late or often the app checks.
 */
export function replayEntry(
  ticks: Tick[], levels: { trigger: number; limit: number }, after: string,
  opts: { triggered?: boolean; until?: string } = {}, rules: OptionRules = OPTION_RULES,
): { triggered: boolean; fill: number | null; fillTime: string | null; last: number | null } {
  let triggered = opts.triggered ?? false;
  let last: number | null = null;
  const until = opts.until ?? `${rules.dayEnd}:00`;
  for (const t of ticks) {
    if (t.time <= after) continue;
    if (t.time >= until) break;
    last = t.price;
    const s = entryStep(triggered, t.price, levels, rules);
    triggered = s.triggered;
    if (s.fill != null) return { triggered, fill: s.fill, fillTime: t.time, last };
  }
  return { triggered, fill: null, fillTime: null, last };
}

/** First trade after `after` (and before `before`) at or below the stop: where the SL-M sells. */
export function firstStop(ticks: Tick[], stop: number, after: string, before = "24:00:00"): Tick | null {
  return ticks.find((t) => t.time > after && t.time < before && t.price <= stop) ?? null;
}

/**
 * The 9:20 reference when the check ran later: the 9:20 prices of the strikes that could have been in range
 * (current premium within ⅕×–5× of ₹62.50, nearest first), looked up in NSE's intraday history.
 */
export async function pickReferenceAt(
  current: StrikeQuote[], priceThen: (strike: number) => Promise<number | null>, rules: OptionRules = OPTION_RULES, maxLookups = 40,
): Promise<{ strike: number; base: number } | null> {
  const ideal = rules.idealPremium;
  const candidates = current
    .filter((q) => q.price >= ideal / 5 && q.price <= ideal * 5)
    .sort((a, b) => Math.abs(Math.log(a.price / ideal)) - Math.abs(Math.log(b.price / ideal)))
    .slice(0, maxLookups);
  const then: StrikeQuote[] = [];
  for (let i = 0; i < candidates.length; i += 8) {
    const batch = candidates.slice(i, i + 8);
    const prices = await Promise.all(batch.map((q) => priceThen(q.strike).catch(() => null)));
    batch.forEach((q, k) => prices[k] != null && then.push({ strike: q.strike, price: prices[k]! }));
  }
  return pickReference(then, rules);
}

/** Paper sell price for a market exit (SL-M or the 9:25 exit): market − slippage. */
export const exitFill = (price: number, rules: OptionRules = OPTION_RULES) => paise(price * (1 - rules.slippagePct / 100));

/** Net P&L of a closed paper trade after charges. */
export const paperPnl = (qty: number, fill: number, exit: number) => (exit - fill) * qty - optionCharges(qty, fill, exit);

/**
 * Charges for buying and selling `qty` units of an index option.
 * NSE options, 2026: STT 0.1% on the sell premium, exchange 0.03503%, SEBI ₹10/crore, stamp 0.003% on the buy,
 * GST 18% on brokerage + exchange + SEBI. Brokerage ₹20 per order (edit if your plan differs).
 */
export const OPTION_RATES = { brokeragePerOrder: 20, sttSellPct: 0.1, exchangePct: 0.03503, sebiPerCrore: 10, stampBuyPct: 0.003, gstPct: 18 };

export function optionChargesDetail(qty: number, buy: number, sell: number, r = OPTION_RATES) {
  const bv = qty * buy, sv = qty * sell;
  const brokerage = 2 * r.brokeragePerOrder;
  const exchange = ((bv + sv) * r.exchangePct) / 100;
  const sebi = ((bv + sv) * r.sebiPerCrore) / 1e7;
  const stt = (sv * r.sttSellPct) / 100;
  const stamp = (bv * r.stampBuyPct) / 100;
  const gst = ((brokerage + exchange + sebi) * r.gstPct) / 100;
  return { brokerage, stt, exchange, sebi, stamp, gst, total: brokerage + exchange + sebi + stt + stamp + gst };
}

export const optionCharges = (qty: number, buy: number, sell: number, r = OPTION_RATES) => optionChargesDetail(qty, buy, sell, r).total;
