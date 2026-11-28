"use client";

import { useRouter } from "next/navigation";
import { use, useEffect, useMemo, useState } from "react";
import type { Candle } from "@/lib/types";
import type { Blocked, Overlay } from "@/engine/types";
import type { Trade } from "@/engine/execution";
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
  const [data, setData] = useState<{
    strategy: { name: string }; market: string; direction: number; candles: Candle[]; overlays: Overlay[];
    trades: Trade[]; repeats: { date: string; reason: string }[]; wrongSide: number; blocked: Blocked[];
  } | null>(null);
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

  const crypto = symbol.endsWith("USDT");
  const trades = useMemo(
    () => (data?.trades ?? []).map((t) => ({ ...t, side: t.side ?? ("long" as const), label: t.side === "short" ? "Short" : "Buy" })),
    [data],
  );
  // Filtered setups: small grey dots. Repeat signals while already in a trade are not drawn (counted in the legend).
  const skipped = useMemo(() => (data?.blocked ?? []).map((b) => ({ date: b.date, label: BLOCK_LABEL[b.reason] ?? "filtered" })), [data]);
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
        <a className="text-xs text-slate-500 hover:text-emerald-600" target="_blank" rel="noreferrer" href={`https://www.tradingview.com/chart/?symbol=${crypto ? "BYBIT" : "NSE"}:${encodeURIComponent(symbol)}${crypto ? ".P" : ""}`}>Open in TradingView ↗</a>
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
          <span className="font-medium">{focus ? "Selected" : "Latest"} trade {levels.entryDate} ({levels.side === "short" ? "short" : "long"}):</span>{" "}
          Entry {num(levels.entry)} · SL <span className="text-rose-600">{num(levels.stopLoss)}</span> · Target{" "}
          <span className="text-emerald-600">{num(levels.target)}</span> · Risk {num(Math.abs(levels.entry - levels.stopLoss) / levels.entry * 100)}%
        </div>
      )}
      {data && (
        <div className="card space-y-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
          <p className="font-semibold text-slate-700 dark:text-slate-200">How to read this chart</p>
          <p>
            <span className="font-semibold text-emerald-600">▲ Buy</span>
            {data.direction !== 1 && <> / <span className="font-semibold text-rose-600">▼ Short</span></>} = a trade you would actually have
            taken ({trades.length} in view). Squares mark its exits: <b>Target</b> = closed at the 1:2 target, <b>½ target</b> = half closed there,
            <b> Exit (EMA)</b> = the rest closed when a candle crossed back over the 20-day EMA, <b>Exit (BE)</b> = the rest came back to the entry
            price, <b className="text-rose-600">SL</b> = stop loss.
          </p>
          <p>
            Only <b>one trade per {crypto ? "coin" : "stock"} at a time</b>. In a strong move the entry rule is true on many days in a row
            {data.repeats.length > 0 ? <> (<b>{data.repeats.length}</b> repeat signal days here)</> : null}; those repeats are ignored while a trade is
            open, so they are not drawn.
          </p>
          {skipped.length > 0 && (
            <p>
              Grey dots = setups <b>not taken</b> because of a filter: <b>trend</b> = {data.market === "BTC" ? "Bitcoin" : "NIFTY 50"} was on the wrong
              side of its 50-day average{crypto ? " (longs need it above, shorts below)" : ""}; <b>liq</b> = the stop was beyond the liquidation price
              for your leverage.
            </p>
          )}
          {crypto && data.wrongSide > 0 && <p>{data.wrongSide} {data.direction === 1 ? "short" : "long"} signals hidden because you trade {data.direction === 1 ? "long only" : "short only"}.</p>}
        </div>
      )}
    </div>
  );
}

const BLOCK_LABEL: Record<string, string> = { market: "trend", liquidation: "liq", "below-stock-sma": "stock SMA", choppy: "choppy", "no-base": "no base" };
