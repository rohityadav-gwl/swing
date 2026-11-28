"use client";

import { ArrowDownRight, ArrowUpRight, ShieldAlert, ShieldCheck } from "lucide-react";
import { num } from "@/lib/format";
import { Sparkline } from "../ui/Sparkline";
import type { MarketData, ScanData } from "./types";

export function MarketStrip({ market, breadth, indexName }: { market?: MarketData; breadth?: ScanData["breadth"]; indexName: string }) {
  const n = market?.nifty;
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      {/* Regime */}
      <div className={`card relative overflow-hidden ${n ? (n.above50 ? "border-emerald-500/40" : "border-amber-500/50") : ""}`}>
        {!n ? <Skeleton /> : (
          <>
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate-500">Market regime</span>
              {n.above50 ? <span className="badge badge-green"><ShieldCheck className="size-3" />Entries allowed</span> : <span className="badge badge-amber"><ShieldAlert className="size-3" />Stay out</span>}
            </div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="text-2xl font-semibold tabular-nums">{num(n.close, 0)}</span>
              <span className="text-[11px] text-slate-400">NIFTY 50 · 6 months</span>
            </div>
            <Sparkline values={n.spark.map((s) => s.value)} width={200} height={34} fluid className="mt-1" />
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              <span className={n.above50 ? "badge badge-green" : "badge badge-red"}>{n.above50 ? "▲" : "▼"} SMA50 {num(n.sma50 ?? 0, 0)}</span>
              <span className={n.above200 ? "badge badge-green" : "badge badge-red"}>{n.above200 ? "▲" : "▼"} SMA200 {num(n.sma200 ?? 0, 0)}</span>
            </div>
          </>
        )}
      </div>

      {/* Indices */}
      {(market?.indices ?? [null, null]).slice(0, 2).map((i, k) => (
        <div key={i?.symbol ?? k} className="card">
          {!i?.quote ? <Skeleton /> : (
            <>
              <div className="text-xs font-medium text-slate-500">{i.name}</div>
              <div className="mt-2 text-2xl font-semibold tabular-nums">{num(i.quote.price, 0)}</div>
              <div className={`mt-1 flex items-center gap-1 text-sm tabular-nums ${i.quote.change >= 0 ? "text-emerald-600" : "text-rose-600"}`}>
                {i.quote.change >= 0 ? <ArrowUpRight className="size-4" /> : <ArrowDownRight className="size-4" />}
                {num(i.quote.change, 1)} ({num(i.quote.changePct)}%)
              </div>
            </>
          )}
        </div>
      ))}

      {/* Breadth */}
      <div className="card">
        {!breadth ? <Skeleton /> : (
          <>
            <div className="text-xs font-medium text-slate-500">Breadth · {indexName}</div>
            <div className="mt-2 space-y-2">
              <Bar label="Above SMA50" pct={breadth.above50} />
              <Bar label="Above SMA200" pct={breadth.above200} />
              <Bar label="Up last session" pct={breadth.advancers} />
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function Bar({ label, pct }: { label: string; pct: number }) {
  const color = pct >= 60 ? "bg-emerald-500" : pct >= 40 ? "bg-amber-500" : "bg-rose-500";
  return (
    <div>
      <div className="flex justify-between text-[11px] text-slate-500"><span>{label}</span><span className="tabular-nums">{num(pct, 0)}%</span></div>
      <div className="mt-0.5 h-1.5 rounded-full bg-slate-100 dark:bg-slate-800"><div className={`h-1.5 rounded-full ${color}`} style={{ width: `${pct}%` }} /></div>
    </div>
  );
}

export function Skeleton({ h = "h-20" }: { h?: string }) {
  return <div className={`${h} animate-pulse rounded-lg bg-slate-100 dark:bg-slate-800/60`} />;
}
