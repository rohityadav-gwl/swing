"use client";

import Link from "next/link";
import { useState } from "react";
import { Eye, RefreshCw } from "lucide-react";
import { num } from "@/lib/format";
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
}

interface WatchData {
  horizonDays: number;
  scanned: number;
  market: { ok: boolean } | null;
  marketSma: number;
  strategies: { id: string; name: string; items: WatchRow[] }[];
}

const chanceBadge = (c: number) => (c >= 50 ? "badge-green" : c >= 25 ? "badge-blue" : "badge-slate");

/** Stocks close to an entry for each strategy, with a calibrated chance of a signal in the next 7 trading days. */
export function WatchlistPanel({ universe }: { universe: Universe }) {
  const api = useApi<WatchData>("/api/watchlist", { body: { ...universe, limit: 15 } });
  const data = api.data;
  const [picked, setPicked] = useState<string | null>(null);
  const tab = picked ?? data?.strategies[0]?.id ?? null;
  const current = data?.strategies.find((s) => s.id === tab);

  return (
    <div className="card min-w-0 space-y-3">
      <div className="flex items-center gap-2">
        <h2 className="card-title"><Eye className="size-4 text-sky-600" />Watchlist: next {data?.horizonDays ?? 7} days</h2>
        <button className="btn-ghost ml-auto p-1.5" onClick={api.reload} title="Refresh"><RefreshCw className={`size-4 ${api.loading ? "animate-spin" : ""}`} /></button>
      </div>
      <p className="text-xs text-slate-500">
        Not triggered yet, but close to an entry in {getIndex(universe.index)?.name ?? universe.index}. &ldquo;Chance&rdquo; = how often stocks this
        close went on to give a signal within {data?.horizonDays ?? 7} trading days (2017–2026 backtest). It is not a buy signal.
      </p>

      {data && data.strategies.length > 1 && (
        <Segmented size="xs" options={data.strategies.map((s) => ({ value: s.id, label: s.name }))} value={tab} onChange={setPicked} />
      )}
      {data?.market && !data.market.ok && (
        <div className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:bg-amber-500/10 dark:text-amber-300">
          NIFTY is below its {data.marketSma}-SMA, so the market filter would block these entries until it recovers.
        </div>
      )}
      {api.error && <p className="text-sm text-rose-600">{api.error}</p>}

      <div className="space-y-2">
        {!data && Array.from({ length: 3 }, (_, i) => <div key={i} className="h-16 animate-pulse rounded-lg bg-slate-100 dark:bg-slate-800/60" />)}
        {current && current.items.length === 0 && (
          <div className="rounded-lg border border-dashed border-slate-300 py-6 text-center text-sm text-slate-500 dark:border-slate-700">No stocks close to an entry right now.</div>
        )}
        {current?.items.map((r) => (
          <div key={r.symbol} className="rounded-lg border border-slate-200 p-2.5 dark:border-slate-800">
            <div className="flex items-center gap-2">
              <Link className="font-medium text-emerald-600 hover:underline" href={`/chart/${encodeURIComponent(r.symbol)}?strategy=${current.id}`}>{r.symbol}</Link>
              <span className="truncate text-xs text-slate-500">{r.industry}</span>
              <span className={`badge ml-auto ${chanceBadge(r.chance)}`} title={`Historical chance of a signal within ${data?.horizonDays ?? 7} trading days`}>{r.chance}% chance</span>
            </div>
            <div className="mt-1 text-xs text-slate-600 dark:text-slate-300">
              ₹{num(r.close)} · {r.distanceLabel}
            </div>
            <div className="mt-0.5 text-xs text-slate-500">Trigger: {r.trigger}</div>
          </div>
        ))}
      </div>
    </div>
  );
}
