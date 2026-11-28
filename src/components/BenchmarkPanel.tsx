"use client";

import { useEffect, useRef } from "react";
import { ColorType, createChart, LineSeries, LineStyle } from "lightweight-charts";
import { Scale, TrendingDown, TrendingUp } from "lucide-react";
import type { BenchmarkResult } from "@/engine/benchmark";
import { money, num, type Currency } from "@/lib/format";
import { downsample } from "./ui/downsample";

const signed = (n: number, d = 1) => `${n >= 0 ? "+" : ""}${num(n, d)}%`;

/** Strategy vs NIFTY 50 buy-and-hold on the same capital and dates. */
export function BenchmarkPanel({ b, strategyName, currency = "INR" }: { b: BenchmarkResult; strategyName: string; currency?: Currency }) {
  const inr = (v: number) => money(v, currency);
  const idxName = b.name ?? "NIFTY 50";
  const beat = b.alphaPct >= 0;
  const rows: { label: string; s: string; i: string; better: "s" | "i" | null; hint?: string }[] = [
    { label: "Total return", s: signed(b.strategy.returnPct), i: signed(b.index.returnPct), better: b.strategy.returnPct >= b.index.returnPct ? "s" : "i" },
    { label: "Per year (CAGR)", s: signed(b.strategy.cagrPct), i: signed(b.index.cagrPct), better: b.strategy.cagrPct >= b.index.cagrPct ? "s" : "i", hint: "The strategy uses fixed ₹ per trade and doesn't reinvest profits" },
    { label: "Max drawdown", s: `−${num(b.strategy.maxDrawdownPct)}%`, i: `−${num(b.index.maxDrawdownPct)}%`, better: b.strategy.maxDrawdownPct <= b.index.maxDrawdownPct ? "s" : "i" },
    { label: "Return ÷ drawdown", s: ratio(b.strategy.returnPct, b.strategy.maxDrawdownPct), i: ratio(b.index.returnPct, b.index.maxDrawdownPct), better: rr(b.strategy) >= rr(b.index) ? "s" : "i", hint: "Return earned per unit of pain. Higher is better" },
    { label: "Capital invested (avg)", s: `${num(b.utilizationPct, 0)}%`, i: "100%", better: null, hint: "Idle cash in the strategy could earn interest or sit in a liquid fund" },
  ];
  const yWins = b.yearly.filter((y) => y.strategyPct > y.indexPct).length;

  return (
    <div className="card space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="card-title"><Scale className="size-4 text-emerald-600" />vs {idxName} {idxName.includes("hold") ? "" : "buy & hold"}</h3>
        <span className={`badge ${beat ? "badge-green" : "badge-amber"}`}>
          {beat ? <TrendingUp className="size-3" /> : <TrendingDown className="size-3" />}
          {beat ? "Beat" : "Lagged"} the index by {num(Math.abs(b.alphaPct), 1)} pts
        </span>
        <span className="badge badge-slate">Ahead in {yWins} of {b.yearly.length} calendar years</span>
        <span className="ml-auto text-xs text-slate-500">
          Same {inr(b.capital)} · {b.from} → {b.to} ({num(b.years, 1)} yrs) · {idxName} {num(b.startLevel, 0)} → {num(b.endLevel, 0)}
        </span>
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <CompareChart curve={b.curve} strategyName={strategyName} idxName={idxName} />
        <table className="tbl self-start">
          <thead>
            <tr><th /><th className="text-right">Strategy</th><th className="text-right">{idxName}</th></tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.label}>
                <td className="text-xs text-slate-500" title={r.hint}>{r.label}{r.hint && <span className="ml-1 cursor-help text-slate-400">ⓘ</span>}</td>
                <td className={`text-right ${r.better === "s" ? "font-semibold text-emerald-600" : ""}`}>{r.s}</td>
                <td className={`text-right ${r.better === "i" ? "font-semibold text-emerald-600" : ""}`}>{r.i}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <p className="text-xs text-slate-500">
        Both sides start with the same {inr(b.capital)}: the strategy&apos;s peak capital in use (or the position limit × capital per trade).
        {idxName === "NIFTY 50" ? "The NIFTY line is the price index, so it leaves out dividends (about 1.2% a year). " : ""} The strategy line counts profit when each trade closes.
      </p>
    </div>
  );
}

const rr = (s: { returnPct: number; maxDrawdownPct: number }) => (s.maxDrawdownPct > 0 ? s.returnPct / s.maxDrawdownPct : 0);
const ratio = (r: number, dd: number) => (dd > 0 ? num(r / dd, 2) : "∞");

function CompareChart({ curve, strategyName, idxName = "NIFTY 50" }: { curve: BenchmarkResult["curve"]; strategyName: string; idxName?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!ref.current) return;
    const dark = window.matchMedia("(prefers-color-scheme: dark)").matches;
    const chart = createChart(ref.current, {
      height: 280,
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: "transparent" }, textColor: dark ? "#94a3b8" : "#475569" },
      grid: { vertLines: { visible: false }, horzLines: { color: dark ? "#1e293b" : "#f1f5f9" } },
      rightPriceScale: { borderVisible: false },
      timeScale: { borderVisible: false },
      localization: { priceFormatter: (v: number) => `${v.toFixed(0)}%` },
    });
    // Forward-fill the strategy (it only changes on exit dates), then thin both lines to the same dates.
    let last = 0;
    const filled = curve.map((c) => ({ date: c.date, index: c.index, strategy: (last = c.strategy ?? last) }));
    const pts = downsample(filled);
    const idx = chart.addSeries(LineSeries, { color: "#0ea5e9", lineWidth: 2, title: idxName, priceLineVisible: false });
    idx.setData(pts.map((c) => ({ time: c.date, value: c.index })));
    const st = chart.addSeries(LineSeries, { color: "#10b981", lineWidth: 2, title: "Strategy", priceLineVisible: false });
    st.setData(pts.map((c) => ({ time: c.date, value: c.strategy })));
    st.createPriceLine({ price: 0, color: "#94a3b8", lineWidth: 1, lineStyle: LineStyle.Dotted, axisLabelVisible: false });
    chart.timeScale().fitContent();
    return () => chart.remove();
  }, [curve, idxName]);
  return (
    <div>
      <div className="mb-1 flex gap-4 text-xs">
        <span className="flex items-center gap-1.5"><span className="h-0.5 w-4 rounded bg-emerald-500" />{strategyName}</span>
        <span className="flex items-center gap-1.5"><span className="h-0.5 w-4 rounded bg-sky-500" />{idxName}</span>
      </div>
      <div ref={ref} style={{ height: 280 }} />
    </div>
  );
}
