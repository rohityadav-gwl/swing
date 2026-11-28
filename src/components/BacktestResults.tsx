"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { yearlyStats, type Summary, type Trade } from "@/engine/execution";
import { money, num, pnlClass, type Currency } from "@/lib/format";
import { EquityChart } from "./EquityChart";
import { TradeSteps } from "./TradeSteps";
import { ChevronRight } from "lucide-react";
import { Fragment } from "react";
import { BenchmarkPanel } from "./BenchmarkPanel";
import { ConcurrencyCard, useMaxOpenByYear } from "./ConcurrencyCard";
import type { BenchmarkResult } from "@/engine/benchmark";

export interface BacktestData {
  runId?: number | null;
  scanned: number;
  summary: Summary;
  bySymbol: { symbol: string; trades: number; wins: number; pnl: number }[];
  trades: (Trade & { industry?: string })[];
  filterCounts?: Record<string, number>;
  benchmark?: BenchmarkResult | null;
  errors?: { symbol: string; error: string }[];
  /** Account currency: INR for NSE stocks, USD for crypto */
  currency?: Currency;
}

const FILTER_LABEL: Record<string, string> = {
  liquidation: "Stop beyond the liquidation price",
  "no-capital": "Not enough capital left",
  "no-base": "No base (recent breakout)",
  "below-stock-sma": "Stock below its long-term SMA",
  market: "Market filter (market trend against the trade)",
  "flat-sma": "Flat SMA",
  "not-fresh": "Not a fresh pullback",
  choppy: "Choppy",
  "in-position": "Already in a trade",
  cooldown: "Cooldown after SL",
  "max-positions": "Position limit full",
};

function Stat({ label, value, cls = "", sub, title }: { label: string; value: string; cls?: string; sub?: string; title?: string }) {
  return (
    <div className="rounded-lg bg-slate-50 p-3 dark:bg-slate-800/50" title={title}>
      <div className="text-xs text-slate-500">{label}</div>
      <div className={`text-lg font-semibold tabular-nums ${cls}`}>{value}</div>
      {sub && <div className="text-xs text-slate-500">{sub}</div>}
    </div>
  );
}

/**
 * CAGR on the capital the backtest needed (fixed ₹ per trade, profits not reinvested).
 * Uses the benchmark's figure when available (same dates as the run); otherwise first entry → last exit.
 */
function cagrOf(data: BacktestData): { pct: number; years: number } | null {
  const s = data.summary;
  if (data.benchmark) return { pct: data.benchmark.strategy.cagrPct, years: data.benchmark.years };
  if (!data.trades.length || !s.capitalRequired) return null;
  const first = data.trades.reduce((m, t) => (t.entryDate < m ? t.entryDate : m), data.trades[0].entryDate);
  const last = data.trades.reduce((m, t) => (t.exitDate > m ? t.exitDate : m), data.trades[0].exitDate);
  const years = (Date.parse(last) - Date.parse(first)) / (365.25 * 86_400_000);
  const r = s.totalPnl / s.capitalRequired;
  if (years <= 0 || r <= -1) return null;
  return { pct: (Math.pow(1 + r, 1 / years) - 1) * 100, years };
}

const REASON: Record<string, string> = {
  target: "🎯 Target", stop: "🛑 SL", "gap-stop": "🛑 Gap SL", "gap-target": "🎯 Gap target", trail: "📈 Target + trailed", time: "⏱ Time", open: "• Open", liquidated: "💥 Liquidated",
};

export function BacktestResults({ data, capitalPerTrade, riskPerTrade = 0, chartQuery = "", strategyName = "Strategy" }: { data: BacktestData; capitalPerTrade: number; riskPerTrade?: number; chartQuery?: string; strategyName?: string }) {
  const inr = (v: number, d?: number) => money(v, data.currency ?? "INR", d); // account currency (name kept for brevity)
  const usd = data.currency === "USD";
  // Prices: US digit grouping for crypto; quantities: crypto trades fractions, so round to the 0.0001 step.
  const px = (n: number) => (usd ? n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: n < 10 ? 4 : 2 }) : num(n));
  const qty = (n: number) => (usd ? n.toLocaleString("en-US", { maximumFractionDigits: 4 }) : String(n));
  const s = data.summary;
  const [tab, setTab] = useState<"trades" | "symbols">("trades");
  const [sort, setSort] = useState<"date" | "pnl">("date");
  const [expanded, setExpanded] = useState<string | null>(null);
  const hasRunners = data.trades.some((t) => (t.legs?.length ?? 0) > 1);
  const trades = useMemo(
    () => (sort === "date" ? [...data.trades].reverse() : [...data.trades].sort((a, b) => b.pnl - a.pnl)),
    [data.trades, sort],
  );

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6">
        <Stat label="Total P&L" value={inr(s.totalPnl)} cls={pnlClass(s.totalPnl)} />
        <Stat label="Trades" value={`${s.trades}`} />
        <Stat label="Win rate" value={`${num(s.winRate, 1)}%`} sub={`${s.wins} wins / ${s.losses} losses`} />
        <Stat label="Avg R / trade" value={num(s.avgR)} cls={pnlClass(s.avgR)} />
        <Stat label="Profit factor" value={s.profitFactor == null ? "∞" : num(s.profitFactor)} />
        <Stat label="Max drawdown" value={inr(s.maxDrawdown)} cls="text-rose-600" />
        <Stat label="Avg holding (days)" value={num(s.avgBars, 1)} />
        <Stat label="Best / Worst" value={`${inr(s.bestTrade)} / ${inr(s.worstTrade)}`} />
        <Stat label="Max open at once" value={`${s.maxConcurrent}`} />
        <Stat label="Capital needed" value={inr(s.capitalRequired)} />
        <Stat label="Return on capital" value={`${num(s.returnOnCapital)}%`} cls={pnlClass(s.returnOnCapital)} sub="total, whole period" />
        {(() => {
          const c = cagrOf(data);
          return c ? (
            <Stat
              label="CAGR (per year)"
              value={`${num(c.pct, 1)}%`}
              cls={pnlClass(c.pct)}
              sub={`over ${num(c.years, 1)} years`}
              title="Compound annual growth rate of the capital needed. Fixed ₹ per trade, profits not reinvested"
            />
          ) : null;
        })()}
      </div>
      <p className="text-xs text-slate-500">
        {riskPerTrade > 0
          ? `Each trade risks about ${inr(riskPerTrade)}: quantity = ${inr(riskPerTrade)} ÷ (entry − stop loss), with no position worth more than ${inr(capitalPerTrade)}. `
          : `Every trade uses ${inr(capitalPerTrade)}. `}
        Capital needed = the most money (entry × quantity) tied up in open trades at the same time.
        {s.trades - s.closedTrades > 0 && ` ${s.trades - s.closedTrades} trade(s) still open, valued at the last close.`}
      </p>
      {data.filterCounts && Object.keys(data.filterCounts).length > 0 && (
        <p className="text-xs text-slate-500">
          Signals not taken:{" "}
          {Object.entries(data.filterCounts).map(([k, v]) => `${FILTER_LABEL[k] ?? k}: ${v}`).join(" · ")}
        </p>
      )}

      {data.benchmark && <BenchmarkPanel b={data.benchmark} strategyName={strategyName} currency={data.currency} />}

      <YearTable data={data} capitalPerTrade={capitalPerTrade} />

      <ConcurrencyCard trades={data.trades} chartQuery={chartQuery} currency={data.currency} />

      <div className="card">
        <h3 className="mb-2 text-sm font-semibold">Cumulative P&amp;L (by exit date)</h3>
        <EquityChart data={s.equity} />
      </div>

      <div className="card min-w-0">
        <div className="mb-3 flex items-center gap-2">
          <button className={`chip ${tab === "trades" ? "border-emerald-600 bg-emerald-600 text-white" : "border-slate-300 dark:border-slate-700"}`} onClick={() => setTab("trades")}>Trades ({data.trades.length})</button>
          <button className={`chip ${tab === "symbols" ? "border-emerald-600 bg-emerald-600 text-white" : "border-slate-300 dark:border-slate-700"}`} onClick={() => setTab("symbols")}>By symbol ({data.bySymbol.length})</button>
          {tab === "trades" && (
            <select className="input ml-auto max-w-44" value={sort} onChange={(e) => setSort(e.target.value as "date" | "pnl")}>
              <option value="date">Newest first</option>
              <option value="pnl">Best P&amp;L first</option>
            </select>
          )}
        </div>
        {tab === "trades" && hasRunners && (
          <div className="mb-3 rounded-lg bg-sky-50 px-3 py-2 text-xs leading-relaxed text-sky-900 dark:bg-sky-500/10 dark:text-sky-200">
            <b>How &ldquo;Target + trailed&rdquo; works:</b> when price reaches the 1:2 target, <b>half</b> the position is closed there and the stop
            for the other half moves to your <b>entry price</b> (it can no longer lose). The other half stays open until the first daily candle that
            closes <b>below the 20-day EMA</b> (for a short: <b>above</b> it), and is closed at that close. &ldquo;Avg exit&rdquo; is the average of both
            exits. <b>Click any trade</b> to see each step with dates and prices.
          </div>
        )}
        <div className="max-h-[600px] overflow-auto">
          {tab === "trades" ? (
            <table className="tbl">
              <thead>
                <tr><th>Symbol</th><th>Entry date</th><th>Entry</th><th>SL</th><th>Target</th><th>Qty</th><th>Exit date</th><th title="Average price of all exits (part at target + the rest)">{hasRunners ? "Avg exit" : "Exit"}</th><th>Result</th><th>Days</th><th>P&amp;L</th><th>R</th></tr>
              </thead>
              <tbody>
                {trades.map((t) => {
                  const key = t.symbol + t.entryDate;
                  const open = expanded === key;
                  return (
                  <Fragment key={key}>
                  <tr className="cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/40" onClick={() => setExpanded(open ? null : key)} title="Click to see every step of this trade">
                    <td className="whitespace-nowrap">
                      <ChevronRight className={`mr-1 inline size-3.5 text-slate-400 transition-transform ${open ? "rotate-90" : ""}`} />
                      <Link className="font-medium text-emerald-600 hover:underline" onClick={(e) => e.stopPropagation()} href={`/chart/${encodeURIComponent(t.symbol)}?${chartQuery}&focus=${t.entryDate}`}>{t.symbol}</Link>
                      {t.side === "short" && <span className="badge badge-red ml-1">Short</span>}
                    </td>
                    <td>{t.entryDate}</td>
                    <td>{px(t.entry)}</td>
                    <td>{px(t.stopLoss)}</td>
                    <td>{px(t.target)}</td>
                    <td>{qty(t.qty)}</td>
                    <td>{t.exitDate}</td>
                    <td>{px(t.exit)}</td>
                    <td className="text-xs">{REASON[t.reason]}</td>
                    <td>{t.bars}</td>
                    <td className={pnlClass(t.pnl)}>{inr(t.pnl)}</td>
                    <td className={pnlClass(t.r)}>{num(t.r)}</td>
                  </tr>
                  {open && (
                    <tr>
                      <td colSpan={12} className="bg-slate-50 px-6 py-3 whitespace-normal dark:bg-slate-900/60">
                        <div className="sticky left-6 max-w-3xl"><TradeSteps t={t} px={px} qty={qty} money={(v) => inr(v)} /></div>
                      </td>
                    </tr>
                  )}
                  </Fragment>
                  );
                })}
              </tbody>
            </table>
          ) : (
            <table className="tbl">
              <thead><tr><th>Symbol</th><th>Trades</th><th>Win rate</th><th>P&amp;L</th></tr></thead>
              <tbody>
                {data.bySymbol.map((r) => (
                  <tr key={r.symbol}>
                    <td><Link className="font-medium text-emerald-600 hover:underline" href={`/chart/${encodeURIComponent(r.symbol)}?${chartQuery}`}>{r.symbol}</Link></td>
                    <td>{r.trades}</td>
                    <td>{num((r.wins / r.trades) * 100, 1)}%</td>
                    <td className={pnlClass(r.pnl)}>{inr(r.pnl)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
        {data.errors && data.errors.length > 0 && (
          <p className="mt-3 text-xs text-amber-600">Data failed for: {data.errors.map((e) => e.symbol).join(", ")}</p>
        )}
      </div>
    </div>
  );
}

function YearTable({ data, capitalPerTrade }: { data: BacktestData; capitalPerTrade: number }) {
  const inr = (v: number, d?: number) => money(v, data.currency ?? "INR", d);
  // Older saved runs have no `yearly`; derive it from their trades.
  const rows = useMemo(() => data.summary.yearly ?? yearlyStats(data.trades), [data]);
  const maxOpen = useMaxOpenByYear(data.trades);
  if (!rows.length) return null;
  const capital = data.benchmark?.capital ?? (data.summary.capitalRequired || capitalPerTrade);
  const total = rows.reduce((a, r) => a + r.pnl, 0);
  const nifty = new Map(data.benchmark?.yearly.map((y) => [y.year, y.indexPct]) ?? []);
  const hasNifty = nifty.size > 0;
  const benchName = (data.benchmark?.name ?? "NIFTY 50").replace(" (buy & hold)", "");
  const pct = (v: number) => `${v >= 0 ? "+" : ""}${num(v, 1)}%`;
  return (
    <div className="card min-w-0">
      <h3 className="mb-1 text-sm font-semibold">Year by year</h3>
      <p className="mb-3 text-xs text-slate-500">
        Grouped by exit date (when profit or loss is booked). Return % = year P&amp;L ÷ capital ({inr(capital)}).
        {hasNifty && ` ${benchName} = its change that calendar year (first and last years are partial).`}
      </p>
      <div className="overflow-x-auto">
        <table className="tbl">
          <thead>
            <tr><th>Year</th><th>Trades</th><th title="Most trades open at the same time during the year">Max open</th><th>Target / SL</th><th>Win %</th><th>P&amp;L</th><th>Return %</th>{hasNifty && <><th>{benchName}</th><th>vs {benchName}</th></>}<th>Avg / trade</th><th>Avg R</th><th>Profit factor</th><th>Max DD in year</th></tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.year}>
                <td className="font-medium">{r.year}</td>
                <td>{r.trades}</td>
                <td>{maxOpen.get(r.year) ?? "–"}</td>
                <td className="text-xs">{r.targets} / {r.stops}</td>
                <td>{num(r.winRate, 1)}</td>
                <td className={pnlClass(r.pnl)}>{inr(r.pnl)}</td>
                <td className={pnlClass(r.pnl)}>{num((r.pnl / capital) * 100, 1)}%</td>
                {hasNifty && (() => {
                  const n = nifty.get(Number(r.year));
                  if (n == null) return <><td /><td /></>;
                  const diff = (r.pnl / capital) * 100 - n;
                  return (
                    <>
                      <td className={pnlClass(n)}>{pct(n)}</td>
                      <td><span className={`badge ${diff >= 0 ? "badge-green" : "badge-red"}`}>{pct(diff)}</span></td>
                    </>
                  );
                })()}
                <td className={pnlClass(r.avgPnl)}>{inr(r.avgPnl)}</td>
                <td className={pnlClass(r.avgR)}>{num(r.avgR)}</td>
                <td>{r.profitFactor == null ? "∞" : num(r.profitFactor)}</td>
                <td className="text-rose-600">{inr(r.maxDrawdown)}</td>
              </tr>
            ))}
            <tr className="font-semibold">
              <td>Total</td>
              <td>{rows.reduce((a, r) => a + r.trades, 0)}</td>
              <td>{data.summary.maxConcurrent}</td>
              <td />
              <td>{num(data.summary.winRate, 1)}</td>
              <td className={pnlClass(total)}>{inr(total)}</td>
              <td className={pnlClass(total)}>{num((total / capital) * 100, 1)}%</td>
              {hasNifty && data.benchmark && (
                <>
                  <td className={pnlClass(data.benchmark.index.returnPct)}>{pct(data.benchmark.index.returnPct)}</td>
                  <td><span className={`badge ${data.benchmark.alphaPct >= 0 ? "badge-green" : "badge-red"}`}>{pct(data.benchmark.alphaPct)}</span></td>
                </>
              )}
              <td colSpan={4} />
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}
