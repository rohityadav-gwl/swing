import { describe, expect, it } from "vitest";
import { candidatesFor, type ExecParams, type Trade } from "@/engine/execution";
import type { Candle } from "@/engine/types";
import {
  accountSummary, diffPaper, fromTrade, legPnl, openView, PAPER_ACCOUNTS, PAPER_START,
  type PaperTradeInput, type StoredPaper,
} from "./paper-trading";

const sma = PAPER_ACCOUNTS.find((a) => a.id === "sma-bounce")!;
const crypto = PAPER_ACCOUNTS.find((a) => a.id === "crypto")!;

const trade = (over: Partial<Trade> = {}): Trade => ({
  symbol: "AAA", entryDate: "2026-12-09", entry: 100, stopLoss: 95, target: 110, qty: 100,
  exitDate: "2026-12-10", exit: 102, reason: "open", bars: 1, pnl: 150, pnlPct: 1.5, r: 0.3,
  legs: [{ date: "2026-12-10", price: 102, qty: 100, why: "open" }],
  ...over,
});

const stored = (t: PaperTradeInput, id = 1, over: Partial<StoredPaper> = {}): StoredPaper => ({ ...t, id, missingSince: null, updatedAt: new Date(0), ...over });

describe("accounts", () => {
  it("one account per strategy with the Dashboard's money", () => {
    expect(PAPER_ACCOUNTS.map((a) => [a.id, a.plan.index, a.capital, a.currency])).toEqual([
      ["sma-bounce", "NIFTY50", 500000, "INR"],
      ["breakout-52w", "NIFTY500", 500000, "INR"],
      ["crypto", "CRYPTO", 1000, "USD"],
    ]);
    expect(sma.plan.exec).toMatchObject({ riskPerTrade: 5000, capitalPerTrade: 100000, maxCapital: 500000, marketSma: 50, chargesPct: 0.25 });
    expect(crypto.plan.exec).toMatchObject({ riskPerTrade: 50, leverage: 5, direction: 0, bookPct: 50, trailEma: 20 });
  });
});

describe("fromTrade", () => {
  it("open trade: no exit, marked at the last close", () =>
    expect(fromTrade(sma, trade(), "Aaa Ltd")).toMatchObject({ account: "sma-bounce", status: "open", exitDate: null, exitPrice: null, lastPrice: 102, lastDate: "2026-12-10", company: "Aaa Ltd", side: "long" }));
  it("closed trade keeps the engine's exit and reason", () =>
    expect(fromTrade(sma, trade({ reason: "stop", exit: 95, legs: [{ date: "2026-12-10", price: 95, qty: 100, why: "stop" }] }), "")).toMatchObject({ status: "closed", exitDate: "2026-12-10", exitPrice: 95, exitReason: "stop" }));
});

describe("diffPaper", () => {
  const open = fromTrade(sma, trade(), "");
  const loaded = new Set(["AAA", "BBB"]);

  it("new trades are inserts (paper buys)", () => {
    const d = diffPaper([], [open], loaded);
    expect(d.inserts).toEqual([open]);
    expect(d.updates).toEqual([]);
  });

  it("an unchanged trade is left alone", () => expect(diffPaper([stored(open)], [open], loaded)).toEqual({ inserts: [], updates: [], missing: [] }));

  it("a new price is an update with no sale", () => {
    const next = fromTrade(sma, trade({ exitDate: "2026-12-11", exit: 103, pnl: 250, legs: [{ date: "2026-12-11", price: 103, qty: 100, why: "open" }] }), "");
    const d = diffPaper([stored(open)], [next], loaded);
    expect(d.updates).toHaveLength(1);
    expect(d.updates[0].sold).toEqual([]);
  });

  it("the exit is a sale (paper sell)", () => {
    const next = fromTrade(sma, trade({ reason: "target", exit: 110, pnl: 950, legs: [{ date: "2026-12-11", price: 110, qty: 100, why: "target" }] }), "");
    const d = diffPaper([stored(open)], [next], loaded);
    expect(d.updates[0].sold).toEqual([{ date: "2026-12-11", price: 110, qty: 100, why: "target" }]);
  });

  it("only sales new since the stored row are reported", () => {
    const half = fromTrade(crypto, trade({ legs: [{ date: "2026-12-10", price: 110, qty: 50, why: "target", newStop: 100 }, { date: "2026-12-10", price: 111, qty: 50, why: "open" }] }), "");
    const done = fromTrade(crypto, trade({ reason: "trail", legs: [{ date: "2026-12-10", price: 110, qty: 50, why: "target", newStop: 100 }, { date: "2026-12-12", price: 105, qty: 50, why: "trail-ema" }] }), "");
    expect(diffPaper([stored(half)], [done], loaded).updates[0].sold.map((l) => l.why)).toEqual(["trail-ema"]);
  });

  it("a stored trade the replay dropped is reported once, never removed", () => {
    expect(diffPaper([stored(open)], [], loaded).missing).toHaveLength(1);
    expect(diffPaper([stored(open, 1, { missingSince: "2026-12-11" })], [], loaded).missing).toHaveLength(0);
  });

  it("a symbol that failed to load is not reported missing", () => expect(diffPaper([stored(open)], [], new Set()).missing).toEqual([]));

  it("a trade that comes back is updated (clears missingSince)", () =>
    expect(diffPaper([stored(open, 1, { missingSince: "2026-12-11" })], [open], loaded).updates).toHaveLength(1));
});

describe("account math", () => {
  it("cash, equity and return for one closed and one open trade", () => {
    const closed = fromTrade(sma, trade({ symbol: "BBB", reason: "stop", exitDate: "2026-12-10", exit: 95, pnl: -5000, legs: [{ date: "2026-12-10", price: 95, qty: 1000, why: "stop" }], qty: 1000 }), "");
    const open = fromTrade(sma, trade({ exitDate: "2026-12-11", pnl: 150 }), "");
    const s = accountSummary(sma, [closed, open]);
    expect(s.realised).toBeCloseTo(-5000);
    expect(s.unrealised).toBeCloseTo(150);
    expect(s.locked).toBeCloseTo(10000); // 100 × ₹100 still held
    expect(s.cash).toBeCloseTo(500000 - 5000 - 10000);
    expect(s.equity).toBeCloseTo(500000 - 5000 + 150);
    expect(s.returnPct).toBeCloseTo((-4850 / 500000) * 100);
    expect(s).toMatchObject({ open: 1, closed: 1, wins: 0, winRate: 0 });
    expect(s.curve).toEqual([{ date: PAPER_START, value: 0 }, { date: "2026-12-10", value: -5000 }, { date: "2026-12-11", value: -4850 }]);
  });

  it("empty account: all cash", () =>
    expect(accountSummary(sma, [])).toMatchObject({ cash: 500000, equity: 500000, netPnl: 0, returnPct: 0, curve: [{ date: PAPER_START, value: 0 }] }));

  it("leveraged crypto locks only margin; a booked half is realised", () => {
    const t = fromTrade(crypto, trade({ qty: 1, entry: 1000, stopLoss: 950, target: 1100, pnl: 70, legs: [{ date: "2026-12-10", price: 1100, qty: 0.5, why: "target", newStop: 1000 }, { date: "2026-12-11", price: 1030, qty: 0.5, why: "open" }] }), "");
    const v = openView(crypto, t);
    expect(v.qty).toBeCloseTo(0.5);
    expect(v.locked).toBeCloseTo(100); // $500 held ÷ 5×
    expect(v.realised).toBeCloseTo(legPnl(t, { price: 1100, qty: 0.5 }, 0.11));
    expect(v.realised + v.unrealised).toBeCloseTo(70);
  });

  it("legPnl matches the engine's charges for a half-booked trade (long and short)", () => {
    const candles: Candle[] = [100, 100, 100].map((c, i) => ({ date: `2026-12-0${i + 1}`, open: c, high: c, low: c, close: c, volume: 1 }));
    candles.push({ date: "2026-12-04", open: 101, high: 111, low: 101, close: 108, volume: 1 });
    candles.push({ date: "2026-12-05", open: 104, high: 104, low: 99, close: 99, volume: 1 });
    const p = { ...crypto.plan.exec, leverage: 1, trailEma: 0, lockR: 0, bookPct: 50, qtyStep: 1 } as unknown as ExecParams;
    const [c] = candidatesFor("X", candles, [null, null, { index: 2, date: "2026-12-03", entry: 100, stopLoss: 95, target: 110, riskPct: 5 }, null, null], p, "2026-12-01", "2026-12-31");
    const t = fromTrade(crypto, c.trade, "");
    expect(t.status).toBe("closed");
    expect(t.legs.reduce((a, l) => a + legPnl(t, l, p.chargesPct), 0)).toBeCloseTo(t.pnl, 6);

    const mirror = candles.map((x) => ({ ...x, open: 200 - x.open, high: 200 - x.low, low: 200 - x.high, close: 200 - x.close }));
    const [s] = candidatesFor("X", mirror, [null, null, { side: "short", index: 2, date: "2026-12-03", entry: 100, stopLoss: 105, target: 90, riskPct: 5 }, null, null], { ...p, direction: 0 }, "2026-12-01", "2026-12-31");
    const st = fromTrade(crypto, s.trade, "");
    expect(st.side).toBe("short");
    expect(st.legs.reduce((a, l) => a + legPnl(st, l, p.chargesPct), 0)).toBeCloseTo(st.pnl, 6);
  });
});
