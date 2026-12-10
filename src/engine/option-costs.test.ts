import { describe, expect, it } from "vitest";
import {
  BROKERAGE_CHOICES, DEFAULT_COSTS, SLIPPAGE_CHOICES, momentumMarket, parseCosts, rawBuy, rawSell, repriceMomentum, repriceSpread, spreadMarket,
} from "./option-costs";
import { entryLevels, exitFill, OPTION_RATES, paperPnl, replayEntry } from "./options-momentum";
import { closeFills, openFills, spreadPnl } from "./options-spread";

describe("cost settings", () => {
  it("defaults to ₹20 per order, 0.5% momentum and 0.5 point spread slippage", () => {
    expect(DEFAULT_COSTS).toEqual({ brokeragePerOrder: 20, momentumSlippagePct: 0.5, spreadSlippagePts: 0.5 });
    expect(BROKERAGE_CHOICES).toEqual([0, 5, 10, 20]);
    expect(SLIPPAGE_CHOICES).toEqual([0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1]);
  });

  it("accepts only the listed choices", () => {
    expect(parseCosts({ brokeragePerOrder: 0, momentumSlippagePct: 0.3, spreadSlippagePts: "1" }))
      .toEqual({ brokeragePerOrder: 0, momentumSlippagePct: 0.3, spreadSlippagePts: 1 });
    expect(parseCosts({ brokeragePerOrder: 7, momentumSlippagePct: 0.30000000000000004, spreadSlippagePts: 2 }))
      .toEqual({ brokeragePerOrder: 20, momentumSlippagePct: 0.3, spreadSlippagePts: 0.5 });
    expect(parseCosts(null)).toEqual(DEFAULT_COSTS);
  });
});

describe("momentum: recompute from the traded prices", () => {
  it("recovers the traded price from a stored fill exactly", () => {
    for (let p = 50; p <= 200; p += 0.05) {
      const price = Math.round(p * 100) / 100;
      const { fill } = replayEntry([{ time: "09:30:00", price }], { trigger: price, limit: price + 10 }, "09:20:00");
      expect(rawBuy(fill!)).toBe(price);
      expect(Math.abs(rawSell(exitFill(price)) - price)).toBeLessThan(0.0101); // at most a paisa (the closed row keeps the exact price in lastPrice)
    }
  });

  const stored = (buyAt: number, sellAt: number) => {
    const fill = replayEntry([{ time: "10:00:00", price: buyAt }], { trigger: buyAt, limit: buyAt * 1.02 }, "09:20:00").fill!;
    const exitPrice = exitFill(sellAt);
    return { status: "closed", qty: 65, fill, exitPrice, lastPrice: sellAt, pnl: paperPnl(65, fill, exitPrice) };
  };

  it("leaves a trade unchanged at the default costs", () => {
    const r = stored(94.25, 120.4);
    const p = repriceMomentum(r, DEFAULT_COSTS);
    expect(p.fill).toBe(r.fill);
    expect(p.exitPrice).toBe(r.exitPrice);
    expect(p.pnl).toBeCloseTo(r.pnl, 6);
    expect(p.marketFill).toBe(94.25);
    expect(p.marketExit).toBe(120.4);
  });

  it("applies the chosen slippage and brokerage to an old trade", () => {
    const p = repriceMomentum(stored(94.25, 120.4), { brokeragePerOrder: 0, momentumSlippagePct: 0.1, spreadSlippagePts: 0.5 });
    expect(p.fill).toBe(94.34); // 94.25 × 1.001
    expect(p.exitPrice).toBe(120.28); // 120.40 × 0.999
    const gross = (120.28 - 94.34) * 65;
    expect(p.pnl).toBeGreaterThan(stored(94.25, 120.4).pnl);
    expect(p.pnl).toBeLessThan(gross);
    // No brokerage: only government charges (STT, exchange, GST on it, stamp, SEBI), well under the ₹40 + GST of brokerage alone.
    expect(gross - p.pnl!).toBeGreaterThan(10);
    expect(gross - p.pnl!).toBeLessThan(20);
  });

  it("uses the stored exit fill when lastPrice does not match it", () => {
    const r = { ...stored(94.25, 120.4), lastPrice: 130 };
    expect(momentumMarket(r).exit).toBe(120.4);
  });

  it("keeps rows without a buy or exit as they are", () => {
    const open = repriceMomentum({ status: "filled", qty: 65, fill: 94.72, exitPrice: null, lastPrice: 100, pnl: null }, DEFAULT_COSTS);
    expect(open).toMatchObject({ fill: 94.72, exitPrice: null, pnl: null });
    const none = repriceMomentum({ status: "no-fill", qty: 65, fill: null, exitPrice: null, lastPrice: null, pnl: null }, DEFAULT_COSTS);
    expect(none).toMatchObject({ fill: null, pnl: null, marketFill: null });
    expect(entryLevels(60).trigger).toBe(90); // sanity: the rules module is the one the fills came from
  });
});

describe("spread: recompute from the traded prices", () => {
  const stored = () => {
    const o = openFills(110.35, 22.6);
    const c = closeFills(95.1, 18.05);
    return { status: "closed", qty: 65, sellEntry: o.sell, buyEntry: o.buy, sellExit: c.sellLeg, buyExit: c.buyLeg, pnl: spreadPnl(65, o.sell, c.sellLeg, o.buy, c.buyLeg).net };
  };

  it("recovers the traded prices", () => {
    expect(spreadMarket(stored())).toEqual({ sellEntry: 110.35, buyEntry: 22.6, sellExit: 95.1, buyExit: 18.05 });
  });

  it("leaves a trade unchanged at the default costs", () => {
    const r = stored();
    const p = repriceSpread(r, DEFAULT_COSTS);
    expect(p).toMatchObject({ sellEntry: r.sellEntry, buyEntry: r.buyEntry, sellExit: r.sellExit, buyExit: r.buyExit });
    expect(p.pnl).toBeCloseTo(r.pnl, 6);
  });

  it("applies the chosen points slippage and brokerage", () => {
    const p = repriceSpread(stored(), { brokeragePerOrder: 5, momentumSlippagePct: 0.5, spreadSlippagePts: 1 });
    expect(p).toMatchObject({ sellEntry: 109.35, buyEntry: 23.6, sellExit: 96.1, buyExit: 17.05 });
    // Gross falls by 0.5 more point on each of the 4 orders × 65; brokerage 4 × ₹5 instead of 4 × ₹20.
    const r = stored();
    const grossDiff = spreadPnl(65, 109.35, 96.1, 23.6, 17.05).gross - spreadPnl(65, r.sellEntry, r.sellExit, r.buyEntry, r.buyExit).gross;
    expect(grossDiff).toBeCloseTo(-130, 6);
    expect(p.pnl).toBeCloseTo(spreadPnl(65, 109.35, 96.1, 23.6, 17.05, { ...OPTION_RATES, brokeragePerOrder: 5 }).net, 6);
  });

  it("leaves open and skipped rows' P&L alone", () => {
    const open = repriceSpread({ ...stored(), status: "open", sellExit: null, buyExit: null, pnl: null }, { ...DEFAULT_COSTS, spreadSlippagePts: 0.1 });
    expect(open).toMatchObject({ sellEntry: 110.25, buyEntry: 22.7, sellExit: null, pnl: null });
    const skipped = repriceSpread({ status: "skipped", qty: 65, sellEntry: null, buyEntry: null, sellExit: null, buyExit: null, pnl: null }, DEFAULT_COSTS);
    expect(skipped.pnl).toBeNull();
  });
});
