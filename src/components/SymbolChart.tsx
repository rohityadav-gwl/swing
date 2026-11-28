"use client";

import { useRouter } from "next/navigation";
import { use, useEffect, useMemo, useState } from "react";
import type { Candle } from "@/lib/types";
import type { Blocked, Overlay, Signal } from "@/engine/types";
import { num } from "@/lib/format";
import { PriceChart } from "./PriceChart";

export function SymbolChart({
  params, searchParams,
}: { params: Promise<{ symbol: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { symbol: raw } = use(params);
  const sp = use(searchParams);
  const router = useRouter();
  const symbol = decodeURIComponent(raw);
  const focus = typeof sp.focus === "string" ? sp.focus : null;
  const [days, setDays] = useState(() =>
    focus ? Math.max(365, Math.ceil((Date.now() - new Date(focus).getTime()) / 86400000) + 120) : 365,
  );
  const [data, setData] = useState<{ strategy: { name: string }; candles: Candle[]; overlays: Overlay[]; signals: Signal[]; blocked: Blocked[] } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const query = useMemo(() => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(sp)) if (typeof v === "string" && k !== "focus") q.set(k, v);
    q.set("days", String(days));
    return q.toString();
  }, [sp, days]);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/candles/${encodeURIComponent(symbol)}?${query}`)
      .then((r) => r.json())
      .then((d) => {
        if (cancelled) return;
        if (d.error) setError(d.error);
        else setData(d);
      });
    return () => { cancelled = true; };
  }, [symbol, query]);

  const trades = useMemo(() => (data?.signals ?? []).map((s) => ({ ...s, entryDate: s.date, label: "Buy" })), [data]);
  const skipped = useMemo(() => (data?.blocked ?? []).map((b) => ({ date: b.date, label: b.reason === "market" ? "mkt" : "skip" })), [data]);
  const levels = useMemo(() => {
    if (!trades.length) return null;
    return (focus && trades.find((t) => t.entryDate === focus)) || trades[trades.length - 1];
  }, [trades, focus]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={() => (window.history.length > 1 ? router.back() : router.push("/"))}
          className="text-sm font-medium text-emerald-600 hover:underline"
        >
          ← Back
        </button>
        <h1 className="text-xl font-semibold">{symbol}</h1>
        {data && <span className="text-sm text-slate-500">{data.strategy.name}</span>}
        <a className="text-xs text-slate-500 hover:text-emerald-600" target="_blank" rel="noreferrer" href={`https://www.tradingview.com/chart/?symbol=NSE:${encodeURIComponent(symbol)}`}>Open in TradingView ↗</a>
        <div className="ml-auto flex gap-1">
          {[180, 365, 730, 1825].map((d) => (
            <button key={d} onClick={() => setDays(d)} className={`chip ${days === d ? "border-emerald-600 bg-emerald-600 text-white" : "border-slate-300 dark:border-slate-700"}`}>
              {d < 365 ? `${d / 30}M` : `${d / 365}Y`}
            </button>
          ))}
        </div>
      </div>
      {error && <p className="text-sm text-rose-600">{error}</p>}
      <div className="card">
        {data ? <PriceChart candles={data.candles} overlays={data.overlays} trades={trades} skipped={skipped} levels={levels} /> : <div className="h-[480px] animate-pulse" />}
      </div>
      {levels && (
        <div className="card text-sm">
          <span className="font-medium">{focus ? "Selected" : "Latest"} signal {levels.entryDate}:</span>{" "}
          Entry {num(levels.entry)} · SL <span className="text-rose-600">{num(levels.stopLoss)}</span> · Target{" "}
          <span className="text-emerald-600">{num(levels.target)}</span> · Risk {num(levels.riskPct)}% ·{" "}
          {trades.length} signals in view
          {skipped.length > 0 && <span className="text-slate-500"> · {skipped.length} setups filtered (grey dots)</span>}
        </div>
      )}
    </div>
  );
}
