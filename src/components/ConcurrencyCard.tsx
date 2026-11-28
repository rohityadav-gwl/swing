"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef } from "react";
import { ColorType, createChart, LineSeries, LineType } from "lightweight-charts";
import { concurrency } from "@/engine/concurrency";
import type { Trade } from "@/engine/execution";
import { money, num, pnlClass, type Currency } from "@/lib/format";

function StepChart({ data, height = 200 }: { data: { date: string; value: number }[]; height?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!ref.current || !data.length) return;
    const dark = window.matchMedia("(prefers-color-scheme: dark)").matches;
    const chart = createChart(ref.current, {
      height,
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: "transparent" }, textColor: dark ? "#94a3b8" : "#475569" },
      grid: { vertLines: { visible: false }, horzLines: { color: dark ? "#1e293b" : "#f1f5f9" } },
      rightPriceScale: { borderVisible: false },
      timeScale: { borderVisible: false },
      localization: { priceFormatter: (v: number) => String(Math.round(v)) },
    });
    const s = chart.addSeries(LineSeries, { color: "#3b82f6", lineWidth: 2, lineType: LineType.WithSteps, priceLineVisible: false });
    s.setData(data.map((d) => ({ time: d.date, value: d.value })));
    chart.timeScale().fitContent();
    return () => chart.remove();
  }, [data, height]);
  return <div ref={ref} style={{ height }} />;
}

/** Open positions over time: peak (when + which trades), average, 90th percentile, and a step chart. */
export function ConcurrencyCard({ trades, chartQuery = "", currency = "INR" }: { trades: Trade[]; chartQuery?: string; currency?: Currency }) {
  const inr = (v: number) => money(v, currency);
  const c = useMemo(() => concurrency(trades), [trades]);
  if (!c.peak) return null;
  const tile = (label: string, value: string, sub?: string) => (
    <div className="rounded-lg bg-slate-50 p-3 dark:bg-slate-800/50">
      <div className="text-xs text-slate-500">{label}</div>
      <div className="text-lg font-semibold tabular-nums">{value}</div>
      {sub && <div className="text-xs text-slate-500">{sub}</div>}
    </div>
  );
  return (
    <div className="card min-w-0 space-y-3">
      <div>
        <h3 className="text-sm font-semibold">Open trades at the same time</h3>
        <p className="text-xs text-slate-500">
          A trade counts as open from its entry day until its exit day. Capital = actual value (entry × quantity) of the trades open at that time.
        </p>
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {tile("Maximum trades at once", String(c.peak.count), `first reached ${c.peak.date}`)}
        {tile("Most capital in use", inr(c.peakCapital?.value ?? 0), c.peakCapital ? `on ${c.peakCapital.date}` : undefined)}
        {tile("Average open", `${num(c.avgOpen, 1)} trades`, `${inr(c.avgCapital)} on average`)}
        {tile("90% of the time", `≤ ${c.p90} trades`, `≤ ${inr(c.p90Capital)} in use`)}
      </div>
      <StepChart data={c.series} />
      <details>
        <summary className="cursor-pointer text-xs font-medium text-slate-600 dark:text-slate-300">
          The {c.peak.trades.length} trades open on {c.peak.date}
        </summary>
        <div className="mt-2 max-h-80 overflow-auto">
          <table className="tbl">
            <thead><tr><th>Symbol</th><th>Entry date</th><th>Exit date</th><th>Days</th><th>Result</th><th>P&amp;L</th></tr></thead>
            <tbody>
              {c.peak.trades.map((t) => (
                <tr key={t.symbol + t.entryDate}>
                  <td><Link className="font-medium text-emerald-600 hover:underline" href={`/chart/${encodeURIComponent(t.symbol)}?${chartQuery}&focus=${t.entryDate}`}>{t.symbol}</Link></td>
                  <td>{t.entryDate}</td>
                  <td>{t.exitDate}</td>
                  <td>{t.bars}</td>
                  <td className="text-xs">{t.reason}</td>
                  <td className={pnlClass(t.pnl)}>{inr(t.pnl)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}

/** Max open per year, for the year-by-year table. */
export function useMaxOpenByYear(trades: Trade[]) {
  return useMemo(() => concurrency(trades).maxByYear, [trades]);
}
