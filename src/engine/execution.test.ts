import { describe, expect, it } from "vitest";
import { positionQty, applyMarketFilter, applyStockTrendFilter, candidatesFor, EXEC_PARAMS, LEGACY_EXEC, marketOkDates, runPortfolio, summarize, type ExecParams } from "./execution";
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

  it("summarize", () => {
    const c = flat(10);
    c[3] = { ...c[3], high: 111 };
    const s = summarize(candidatesFor("X", c, signalsAt(10, 1), E, day(0), day(99)).map((x) => x.trade));
    expect(s).toMatchObject({ wins: 1, winRate: 100, maxConcurrent: 1, capitalRequired: 100000 });
    expect(s.yearly).toEqual([expect.objectContaining({ year: "2024", trades: 1, wins: 1, targets: 1, stops: 0 })]);
  });
});
