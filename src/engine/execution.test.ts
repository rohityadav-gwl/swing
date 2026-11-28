import { describe, expect, it } from "vitest";
import { positionQty, applyLeverageFilter, applyMarketFilter, applyStockTrendFilter, candidatesFor, EXEC_PARAMS, LEGACY_EXEC, marketOkDates, runPortfolio, summarize, type ExecParams } from "./execution";
import { defaultsOf } from "./params";
import type { Candle, Signal } from "./types";

const day = (i: number) => new Date(Date.UTC(2024, 0, 1 + i)).toISOString().slice(0, 10);
const flat = (n: number, px = 100): Candle[] =>
  Array.from({ length: n }, (_, i) => ({ date: day(i), open: px, high: px, low: px, close: px, volume: 1 }));
const sig = (i: number, entry = 100, sl = 95, rr = 2): Signal => ({
  index: i, date: day(i), entry, stopLoss: sl, target: entry + rr * (entry - sl), riskPct: ((entry - sl) / entry) * 100,
});
const E = { ...{ ...defaultsOf(EXEC_PARAMS), ...LEGACY_EXEC }, marketSma: 0, stockSma: 0, chargesPct: 0 } as unknown as ExecParams;
const signalsAt = (n: number, ...idx: number[]) => {
  const arr: (Signal | null)[] = new Array(n).fill(null);
  idx.forEach((i) => (arr[i] = sig(i)));
  return arr;
};

describe("execution", () => {
  it("target hit → +2R with equal capital per trade", () => {
    const c = flat(10);
    c[3] = { ...c[3], high: 111 };
    const [t] = candidatesFor("X", c, signalsAt(10, 1), E, day(0), day(99)).map((x) => x.trade);
    expect(t.reason).toBe("target");
    expect(t.r).toBeCloseTo(2);
    expect(t.qty).toBe(1000);
  });

  it("stop wins when stop and target are inside one bar", () => {
    const c = flat(10);
    c[2] = { ...c[2], high: 200, low: 50 };
    const [t] = candidatesFor("X", c, signalsAt(10, 1), E, day(0), day(99)).map((x) => x.trade);
    expect(t.reason).toBe("stop");
    expect(t.r).toBeCloseTo(-1);
  });

  it("gap below the stop exits at the open", () => {
    const c = flat(10);
    c[2] = { ...c[2], open: 90, low: 90, high: 90, close: 90 };
    const [t] = candidatesFor("X", c, signalsAt(10, 1), E, day(0), day(99)).map((x) => x.trade);
    expect(t.reason).toBe("gap-stop");
    expect(t.exit).toBe(90);
  });

  it("one position per symbol; cooldown after a stop", () => {
    const c = flat(30);
    c[3] = { ...c[3], low: 90 }; // trade from bar 1 stops on bar 3
    const cands = candidatesFor("X", c, signalsAt(30, 1, 2, 5, 20), E, day(0), day(99));
    const plain = runPortfolio(cands, E);
    // bar 2: bar-1 trade still open; bar 20: bar-5 trade never exits (flat prices)
    expect(plain.skipped.map((s) => [s.date, s.reason])).toEqual([[day(2), "in-position"], [day(20), "in-position"]]);
    const cd = runPortfolio(cands, { ...E, cooldownBars: 5 }); // stop on bar 3 → blocked through bar 8
    expect(cd.skipped.map((s) => [s.date, s.reason])).toEqual([[day(2), "in-position"], [day(5), "cooldown"]]);
    expect(cd.trades.map((t) => t.entryDate)).toEqual([day(1), day(20)]);
  });

  it("max open positions across symbols", () => {
    const c = flat(10);
    const all = ["A", "B", "C"].flatMap((s) => candidatesFor(s, c, signalsAt(10, 1), E, day(0), day(99)));
    const res = runPortfolio(all, { ...E, maxOpenPositions: 2 });
    expect(res.trades).toHaveLength(2);
    expect(res.skipped[0].reason).toBe("max-positions");
  });

  it("total capital limit skips signals that would exceed the account", () => {
    const c = flat(10); // price 100, no exits → positions stay open
    const all = ["A", "B", "C"].flatMap((s) => candidatesFor(s, c, signalsAt(10, 1), E, day(0), day(99))); // ₹1L each
    const res = runPortfolio(all, { ...E, maxCapital: 250000 });
    expect(res.trades).toHaveLength(2);
    expect(res.skipped).toEqual([expect.objectContaining({ reason: "no-capital" })]);
  });

  it("market filter blocks signals on days the index is below its SMA", () => {
    const idx = Array.from({ length: 10 }, (_, i) => ({ ...flat(1)[0], date: day(i), close: i < 6 ? 100 + i : 50 }));
    const ok = marketOkDates(idx, 3); // closes drop below SMA from bar 6
    const ev = applyMarketFilter({ signals: signalsAt(10, 4, 7), blocked: [], overlays: [] }, ok, 3);
    expect(ev.signals.filter(Boolean).map((s) => s!.index)).toEqual([4]);
    expect(ev.blocked[0]).toMatchObject({ index: 7, reason: "market" });
  });

  it("stock trend filter ignores signals below the stock's own SMA (and without enough history)", () => {
    // closes rise to bar 5, then fall hard: bar 8 is below its 3-SMA
    const c = Array.from({ length: 10 }, (_, i) => ({ ...flat(1)[0], date: day(i), close: i <= 5 ? 100 + i : 80 }));
    const ev = applyStockTrendFilter({ signals: signalsAt(10, 1, 4, 8), blocked: [], overlays: [] }, c, 3);
    expect(ev.signals.filter(Boolean).map((s) => s!.index)).toEqual([4]);
    expect(ev.blocked.map((b) => [b.index, b.reason])).toEqual([[1, "below-stock-sma"], [8, "below-stock-sma"]]);
    expect(ev.blocked[0].detail).toMatch(/history/);
    expect(applyStockTrendFilter({ signals: signalsAt(10, 8), blocked: [], overlays: [] }, c, 0).signals[8]).not.toBeNull();
  });

  describe("exit after target", () => {
    // entry 100, SL 95 → risk 5, target 110. qty = 1000.
    const run = (bars: Partial<Candle>[], e: Partial<ExecParams>) => {
      const c = flat(2 + bars.length);
      bars.forEach((b, k) => (c[2 + k] = { ...c[2 + k], ...b }));
      return candidatesFor("X", c, signalsAt(c.length, 1), { ...E, ...e }, day(0), day(99))[0].trade;
    };

    it("defaults sell everything at the target (unchanged behaviour)", () => {
      const t = run([{ high: 111 }, { high: 150, close: 150 }], {});
      expect(t).toMatchObject({ reason: "target", exit: 110 });
    });

    it("book 50% at target, rest trails N ATR under the highest high", () => {
      // 16 quiet bars (range 2 → ATR ≈ 2), signal on bar 15: entry 100, SL 95, target 110
      const c: Candle[] = Array.from({ length: 16 }, (_, i) => ({ date: day(i), open: 100, high: 101, low: 99, close: 100, volume: 1 }));
      c.push({ date: day(16), open: 100, high: 111, low: 99, close: 108, volume: 1 }); // target hit → half booked at 110
      c.push({ date: day(17), open: 120, high: 130, low: 119, close: 128, volume: 1 }); // runs to 130; trail ≈ 130 − 3 × ATR
      c.push({ date: day(18), open: 125, high: 126, low: 110, close: 112, volume: 1 }); // falls through the trail
      const sig: (Signal | null)[] = new Array(c.length).fill(null);
      sig[15] = { ...signalsAt(16, 15)[15]! };
      const t = candidatesFor("X", c, sig, { ...E, bookPct: 50, trailAtr: 3 }, day(0), day(99))[0].trade;
      expect(t.reason).toBe("trail");
      expect(t.exitDate).toBe(day(18));
      expect(t.exit).toBeGreaterThan(110); // half at 110, half trailed out above 110
      expect(t.exit).toBeLessThan(120);
    });

    it("runner never gives back more than the locked stop", () => {
      // target hit, then a collapse: runner exits at entry + lockR × risk (or the gap open below it)
      const t = run([{ high: 111, close: 109 }, { open: 104, high: 104, low: 90, close: 92 }], { bookPct: 50, lockR: 1 });
      expect(t.reason).toBe("trail");
      // half at 110, half at the gap open 104 (below the 105 lock)
      expect(t.exit).toBeCloseTo((110 + 104) / 2);
    });

    it("close below EMA exits the runner at that close", () => {
      const t = run([{ high: 111, close: 109 }, { high: 109, low: 106, close: 107 }, { high: 107, low: 101, close: 102 }], { bookPct: 50, trailEma: 2 });
      expect(t.reason).toBe("trail");
      expect(t.bars).toBeGreaterThanOrEqual(1);
    });

    it("a trade that never reaches the target is unaffected", () => {
      const base = run([{ low: 90 }], {});
      const withRunner = run([{ low: 90 }], { bookPct: 50, trailAtr: 3 });
      expect(withRunner).toEqual(base);
    });
  });

  it("risk sizing: qty = risk ÷ (entry − stop), capped by capital per trade", () => {
    const P = { riskPerTrade: 5000, capitalPerTrade: 200000 };
    expect(positionQty(500, 475, P)).toBe(200); // ₹25/share → 200 shares (₹1L)
    expect(positionQty(500, 495, P)).toBe(400); // ₹5/share wants 1000 shares (₹5L) → capped at ₹2L
    expect(positionQty(500, 475, { ...P, riskPerTrade: 0 })).toBe(400); // fixed capital mode
    expect(positionQty(500, 500, P)).toBe(0);
  });

  it("risk sizing makes every full stop-out cost about the same", () => {
    const c = flat(10);
    c[2] = { ...c[2], low: 50 }; // stop hit at 95 (risk ₹5/share)
    const [t] = candidatesFor("X", c, signalsAt(10, 1), { ...E, riskPerTrade: 5000, capitalPerTrade: 1e9 }, day(0), day(99)).map((x) => x.trade);
    expect(t.qty).toBe(1000);
    expect(t.pnl).toBeCloseTo(-5000);
  });

  it("capital needed = peak value of open positions", () => {
    const mk = (entryDate: string, exitDate: string, entry: number, qty: number) =>
      ({ symbol: entryDate, entryDate, exitDate, entry, qty, stopLoss: 0, target: 0, exit: entry, reason: "target", bars: 1, pnl: 0, pnlPct: 0, r: 0 }) as const;
    const s = summarize([mk("2024-01-01", "2024-01-05", 100, 500), mk("2024-01-03", "2024-01-09", 200, 1000), mk("2024-01-06", "2024-01-08", 50, 100)]);
    expect(s.maxConcurrent).toBe(2);
    expect(s.capitalRequired).toBe(250000); // 50k + 200k on 3–5 Jan
  });

  describe("shorts, leverage, funding", () => {
    const shortSig = (i: number, entry = 100, sl = 105, rr = 2): Signal => ({
      side: "short", index: i, date: day(i), entry, stopLoss: sl, target: entry - rr * (sl - entry), riskPct: ((sl - entry) / entry) * 100,
    });
    const at = (n: number, ...sigs: Signal[]) => { const a: (Signal | null)[] = new Array(n).fill(null); sigs.forEach((x) => (a[x.index] = x)); return a; };
    const SE = { ...E, direction: 0 };

    it("short hits its target below → +2R", () => {
      const c = flat(10);
      c[3] = { ...c[3], low: 89 };
      const [t] = candidatesFor("X", c, at(10, shortSig(1)), SE, day(0), day(99)).map((x) => x.trade);
      expect(t).toMatchObject({ side: "short", reason: "target", exit: 90 });
      expect(t.r).toBeCloseTo(2);
      expect(t.pnl).toBeCloseTo(10 * t.qty);
    });

    it("short: half at target, the rest trails until a close ABOVE the EMA (mirror of the long rule), legs recorded", () => {
      // Price falls 100 → 70 and stays low, then bounces to 95 on day 14.
      const pxAt = (i: number) => (i <= 1 ? 100 : i < 14 ? Math.max(70, 100 - 5 * (i - 1)) : 95);
      const c = flat(20).map((x, i) => {
        const o = pxAt(Math.max(0, i - 1)), px = pxAt(i); // open at the previous close
        return { ...x, open: o, high: Math.max(o, px), low: Math.min(o, px), close: px };
      });
      const T = { ...SE, bookPct: 50, lockR: 0, trailEma: 3, qtyStep: 0.0001 };
      const t = candidatesFor("X", c, at(20, shortSig(1)), T, day(0), day(99))[0].trade;
      expect(t.reason).toBe("trail");
      expect(t.legs).toHaveLength(2);
      expect(t.legs![0]).toMatchObject({ why: "target", price: 90, date: day(3), newStop: 100 });
      // The runner is NOT closed on the target day (the old bug); it exits when the close crosses back above the EMA.
      expect(t.legs![1]).toMatchObject({ why: "trail-ema", price: 95, date: day(14) });
      expect(t.legs![1].ema).toBeLessThan(95);
    });

    it("long legs: half at target, rest exits on a close below the EMA", () => {
      const pxAt = (i: number) => (i <= 1 ? 100 : i < 14 ? Math.min(130, 100 + 5 * (i - 1)) : 105);
      const c = flat(20).map((x, i) => {
        const o = pxAt(Math.max(0, i - 1)), px = pxAt(i);
        return { ...x, open: o, high: Math.max(o, px), low: Math.min(o, px), close: px };
      });
      const t = candidatesFor("X", c, signalsAt(20, 1), { ...E, bookPct: 50, lockR: 0, trailEma: 3 }, day(0), day(99))[0].trade;
      expect(t.legs!.map((l) => [l.why, l.price, l.date])).toEqual([["target", 110, day(3)], ["trail-ema", 105, day(14)]]);
    });

    it("short stopped above → −1R; gap up through the stop exits at the open", () => {
      const c = flat(10);
      c[2] = { ...c[2], high: 106 };
      expect(candidatesFor("X", c, at(10, shortSig(1)), SE, day(0), day(99))[0].trade).toMatchObject({ reason: "stop", exit: 105 });
      const g = flat(10);
      g[2] = { ...g[2], open: 110, high: 110, low: 110, close: 110 };
      const t = candidatesFor("X", g, at(10, shortSig(1)), SE, day(0), day(99))[0].trade;
      expect(t).toMatchObject({ reason: "gap-stop", exit: 110 });
      expect(t.r).toBeCloseTo(-2);
    });

    it("direction filters sides (stocks default: long only)", () => {
      const c = flat(10);
      expect(candidatesFor("X", c, at(10, shortSig(1)), E, day(0), day(99))).toHaveLength(0);
      expect(candidatesFor("X", c, at(10, sig(1)), { ...E, direction: -1 }, day(0), day(99))).toHaveLength(0);
    });

    it("market filter: longs need the market up, shorts need it down", () => {
      const up = new Set([day(1), day(2)]);
      const ev = applyMarketFilter({ signals: at(10, sig(1), shortSig(2)), blocked: [], overlays: [] }, up, 50, "BTC");
      expect(ev.signals.filter(Boolean).map((x) => x!.index)).toEqual([1]); // short on an up day is blocked
      const ev2 = applyMarketFilter({ signals: at(10, sig(3), shortSig(1)), blocked: [], overlays: [] }, new Set([day(1)]), 50, "BTC");
      expect(ev2.blocked.map((b) => b.detail)).toEqual(["BTC above its 50-SMA", "BTC below its 50-SMA"]); // short day 1, long day 3
    });

    it("fractional quantity and leverage: margin = value ÷ leverage", () => {
      expect(positionQty(60000, 57000, { riskPerTrade: 10, capitalPerTrade: 500, leverage: 10, qtyStep: 0.0001 })).toBeCloseTo(0.0033);
      // 1% stop wants 0.0166 BTC (~$1,000) but max margin $50 × 10 = $500 of BTC → capped
      expect(positionQty(60000, 59400, { riskPerTrade: 10, capitalPerTrade: 50, leverage: 10, qtyStep: 0.0001 })).toBeCloseTo(0.0083);
    });

    it("stop beyond liquidation is skipped; a gap through liquidation closes at the liquidation price", () => {
      const L = { ...SE, leverage: 10, maintenanceMarginPct: 0.5, qtyStep: 0.0001 };
      const wide = { ...sig(1, 100, 88), riskPct: 12 };
      const ev = applyLeverageFilter({ signals: at(10, wide), blocked: [], overlays: [] }, L);
      expect(ev.blocked[0].reason).toBe("liquidation");
      const c = flat(10);
      c[2] = { ...c[2], open: 80, high: 80, low: 80, close: 80 }; // gap far below a 95 stop and the 90.5 liquidation price
      const t = candidatesFor("X", c, at(10, sig(1)), L, day(0), day(99))[0].trade;
      expect(t.reason).toBe("liquidated");
      expect(t.exit).toBeCloseTo(90.5);
    });

    it("funding: longs pay positive rates, shorts receive them", () => {
      const c = flat(10);
      c[3] = { ...c[3], high: 111 };
      const f = new Map([[day(2), 0.001], [day(3), 0.001]]);
      const long = candidatesFor("X", c, at(10, sig(1)), { ...SE, qtyStep: 1 }, day(0), day(99), f)[0].trade;
      expect(long.funding).toBeCloseTo(0.002 * 100 * long.qty);
      c[3] = { ...c[3], high: 100, low: 89 };
      const short = candidatesFor("X", c, at(10, shortSig(1)), SE, day(0), day(99), f)[0].trade;
      expect(short.funding).toBeCloseTo(-0.002 * 100 * short.qty);
    });
  });

  it("summarize", () => {
    const c = flat(10);
    c[3] = { ...c[3], high: 111 };
    const s = summarize(candidatesFor("X", c, signalsAt(10, 1), E, day(0), day(99)).map((x) => x.trade));
    expect(s).toMatchObject({ wins: 1, winRate: 100, maxConcurrent: 1, capitalRequired: 100000 });
    expect(s.yearly).toEqual([expect.objectContaining({ year: "2024", trades: 1, wins: 1, targets: 1, stops: 0 })]);
  });
});
