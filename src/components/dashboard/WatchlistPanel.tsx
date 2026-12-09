"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { Eye, RefreshCw } from "lucide-react";
import { money, num } from "@/lib/format";
import { getIndex } from "@/lib/indices";
import type { Universe } from "../UniversePicker";
import { Segmented } from "../ui/Segmented";
import { useApi } from "../ui/useApi";

interface WatchRow {
  symbol: string;
  company: string;
  industry: string;
  close: number;
  date: string;
  distanceLabel: string;
  chance: number;
  level: number;
  trigger: string;
  side?: "long" | "short";
  /** False when the Bitcoin trend currently blocks this side */
  allowed?: boolean;
}

interface WatchData {
  horizonDays: number;
  scanned: number;
  market: { ok: boolean } | null;
  marketSma: number;
  marketName?: string;
  side?: "long" | "short";
  currency?: "INR" | "USD";
  strategies: { id: string; name: string; items: WatchRow[] }[];
}

const chanceBadge = (c: number) => (c >= 50 ? "badge-green" : c >= 25 ? "badge-blue" : "badge-slate");

/**
 * Stocks close to an entry for each strategy, with a calibrated chance of a signal in the next 7 trading days.
 * `sources`: one tab per stock strategy, each on its own stock list. Otherwise every strategy on `universe`.
 */
export function WatchlistPanel({ universe: base, sources }: { universe: Universe; sources?: { strategy: string; label: string; universe: Universe }[] }) {
  const [picked, setPicked] = useState<string | null>(null);
  const source = sources?.find((s) => s.strategy === picked) ?? sources?.[0];
  const universe = source?.universe ?? base;
  const crypto = universe.index === "CRYPTO";
  const body = useMemo(() => ({ ...universe, limit: 15, ...(source ? { strategy: source.strategy } : {}) }), [universe, source]);
  const api = useApi<WatchData>("/api/watchlist", { body });
  const data = api.data;
  const tab = source?.strategy ?? picked ?? data?.strategies[0]?.id ?? null;
  const current = data?.strategies.find((s) => s.id === tab);
  const tabs = sources ? sources.map((s) => ({ value: s.strategy, label: s.label })) : (data?.strategies ?? []).map((s) => ({ value: s.id, label: s.name }));

  return (
    <div className="card min-w-0 space-y-3">
      <div className="flex items-center gap-2">
        <h2 className="card-title"><Eye className="size-4 text-sky-600" />{crypto ? "Crypto watchlist" : "Watchlist"}: next {data?.horizonDays ?? 7} days</h2>
        <button className="btn-ghost ml-auto p-1.5" onClick={api.reload} title="Refresh"><RefreshCw className={`size-4 ${api.loading ? "animate-spin" : ""}`} /></button>
      </div>
      <p className="text-xs text-slate-500">
        {crypto
          ? <>Coins not triggered yet, sorted by how close they are to a signal. &ldquo;Chance&rdquo; = how often coins this close gave the signal within {data?.horizonDays ?? 7} days (14 coins, 2018–2026). It is not a buy signal.</>
          : <>Not triggered yet, but close to an entry in {getIndex(universe.index)?.name ?? universe.index}. &ldquo;Chance&rdquo; = how often stocks this
        close went on to give a signal within {data?.horizonDays ?? 7} trading days (2017–2026 backtest). It is not a buy signal.</>}
      </p>

      {tabs.length > 1 && <Segmented size="xs" options={tabs} value={tab} onChange={setPicked} />}
      {crypto && data && (
        <div className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600 dark:bg-slate-800/60 dark:text-slate-300">
          <span className="font-semibold text-emerald-600">▲ Long</span> = close to breaking <b>above</b> its 20-day high.{" "}
          <span className="font-semibold text-rose-600">▼ Short</span> = close to breaking <b>below</b> its 20-day low.{" "}
          {data.side === "short"
            ? `Bitcoin is below its ${data.marketSma}-SMA, so right now only shorts can be taken; longs are paused.`
            : `Bitcoin is above its ${data.marketSma}-SMA, so right now only longs can be taken; shorts are paused.`}
        </div>
      )}
      {!crypto && data?.market && !data.market.ok && (
        <div className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:bg-amber-500/10 dark:text-amber-300">
          {data.marketName === "BTC" ? "Bitcoin" : "NIFTY"} is below its {data.marketSma}-SMA, so the trend filter would block these {crypto ? "longs" : "entries"} until it recovers.
        </div>
      )}
      {api.error && <p className="text-sm text-rose-600">{api.error}</p>}

      <div className="max-h-[560px] space-y-2 overflow-y-auto pr-1">
        {!data && Array.from({ length: 3 }, (_, i) => <div key={i} className="h-16 animate-pulse rounded-lg bg-slate-100 dark:bg-slate-800/60" />)}
        {current && current.items.length === 0 && (
          <div className="rounded-lg border border-dashed border-slate-300 py-6 text-center text-sm text-slate-500 dark:border-slate-700">{crypto ? "No coin is close to a breakout or breakdown right now." : "No stocks close to an entry right now."}</div>
        )}
        {current?.items.map((r) => (
          <div
            key={r.symbol + (r.side ?? "")}
            className={`rounded-lg border p-2.5 ${
              r.side === "short"
                ? "border-rose-200 border-l-4 border-l-rose-500 bg-rose-50/60 dark:border-rose-900/60 dark:bg-rose-500/5"
                : crypto
                  ? "border-emerald-200 border-l-4 border-l-emerald-500 bg-emerald-50/60 dark:border-emerald-900/60 dark:bg-emerald-500/5"
                  : "border-slate-200 dark:border-slate-800"
            } ${r.allowed === false ? "opacity-55" : ""}`}
          >
            <div className="flex items-center gap-2">
              <Link className={`font-medium hover:underline ${r.side === "short" ? "text-rose-700 dark:text-rose-400" : "text-emerald-700 dark:text-emerald-400"}`} href={`/chart/${encodeURIComponent(r.symbol)}?strategy=${current.id}`}>{r.symbol}</Link>
              <span className="truncate text-xs text-slate-500">{crypto ? r.company.split(" (")[0] : r.industry}</span>
              {r.side === "short" && <span className="badge bg-rose-600 text-white">▼ Short</span>}
              {crypto && r.side === "long" && <span className="badge bg-emerald-600 text-white">▲ Long</span>}
              {r.allowed === false && <span className="badge badge-slate" title="The Bitcoin trend filter blocks this side right now">paused</span>}
              <span className={`badge ml-auto ${chanceBadge(r.chance)}`} title={`Historical chance of a signal within ${data?.horizonDays ?? 7} trading days`}>{r.chance}% chance</span>
            </div>
            <div className="mt-1 text-xs text-slate-600 dark:text-slate-300">
              {crypto ? money(r.close, "USD", 2) : `₹${num(r.close)}`} · {r.distanceLabel}
            </div>
            <div className="mt-0.5 text-xs text-slate-500">Trigger: {r.trigger}</div>
          </div>
        ))}
      </div>
    </div>
  );
}
