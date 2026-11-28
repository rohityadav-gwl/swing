"use client";

import { use, useEffect, useState } from "react";
import { EXEC_PARAMS, type ExecParams } from "@/engine/execution";
import type { Params } from "@/engine/types";
import { STRATEGIES } from "@/strategies";
import { BacktestResults, type BacktestData } from "./BacktestResults";

interface Run {
  label: string;
  strategy: string;
  params: { params: Params; exec: ExecParams };
  summary: BacktestData["summary"] & { bySymbol: BacktestData["bySymbol"]; filterCounts?: Record<string, number>; benchmark?: BacktestData["benchmark"]; scanned: number };
  trades: BacktestData["trades"];
}

export function HistoryRun({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const [run, setRun] = useState<Run | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    fetch(`/api/backtest/runs/${id}`).then((r) => r.json()).then((d) => (d.error ? setError(d.error) : setRun(d)));
  }, [id]);
  if (error) return <p className="text-rose-600">{error}</p>;
  if (!run) return <div className="card h-40 animate-pulse" />;

  const strategy = STRATEGIES.find((s) => s.id === run.strategy);
  const p = run.params.params ?? {};
  const e = run.params.exec ?? ({} as ExecParams);
  const fmt = (defs: { key: string; label: string }[], v: Record<string, number>) =>
    defs.filter((d) => v[d.key] != null).map((d) => `${d.label}: ${v[d.key]}`).join(" · ");
  const q = new URLSearchParams({ strategy: run.strategy });
  Object.entries(p).forEach(([k, v]) => q.set(`p.${k}`, String(v)));
  if (e.marketSma != null) q.set("e.marketSma", String(e.marketSma));
  q.set("e.stockSma", String(e.stockSma ?? 0)); // runs saved before this filter existed had it off

  return (
    <div className="space-y-4">
      <div className="card space-y-1">
        <h1 className="text-lg font-semibold">Run #{id}: {run.label}</h1>
        {strategy && <p className="text-xs text-slate-500">{fmt(strategy.params, p)}</p>}
        <p className="text-xs text-slate-500">{fmt(EXEC_PARAMS, e as unknown as Record<string, number>)} · {run.summary.scanned} {(run.summary as { currency?: string }).currency === "USD" ? "coins" : "stocks"}</p>
      </div>
      <BacktestResults
        data={{ scanned: run.summary.scanned, summary: run.summary, bySymbol: run.summary.bySymbol, filterCounts: run.summary.filterCounts, benchmark: run.summary.benchmark, trades: run.trades, currency: (run.summary as { currency?: "INR" | "USD" }).currency }}
        capitalPerTrade={e.capitalPerTrade ?? 100000}
        riskPerTrade={e.riskPerTrade ?? 0 /* runs saved before risk sizing used fixed capital */}
        chartQuery={q.toString()}
        strategyName={strategy?.name}
      />
    </div>
  );
}
