"use client";

import Link from "next/link";
import { CheckCircle2, ChartLine, RefreshCw, ScanSearch, Zap } from "lucide-react";
import { money, num } from "@/lib/format";
import { getIndex } from "@/lib/indices";
import type { Quote } from "@/lib/quotes";
import type { StrategyCapital } from "@/lib/strategy-capital";
import { presetsFor } from "../presets";
import { UniversePicker, type Universe } from "../UniversePicker";
import { Segmented } from "../ui/Segmented";
import type { ScanData, ScanHit } from "./types";

export function SignalsPanel({
  universe, setUniverse, lastBars, setLastBars, presetId, setPresetId, scan, loading, error, reload, quotes, openSymbols, onTake, crypto = false, title, capital,
}: {
  /** Card title, e.g. the strategy name (default "Signals") */
  title?: string;
  /** This strategy's own account: money free for new trades */
  capital?: StrategyCapital;
  /** Crypto mode: $ amounts, long/short labels, crypto presets, no journal button */
  crypto?: boolean;
  universe: Universe;
  setUniverse: (u: Universe) => void;
  lastBars: number;
  setLastBars: (n: number) => void;
  presetId: string;
  setPresetId: (id: string) => void;
  scan?: ScanData;
  loading: boolean;
  error?: string;
  reload: () => void;
  quotes: Record<string, Quote>;
  openSymbols: Set<string>;
  onTake?: (h: ScanHit) => void;
}) {
  const presets = presetsFor(crypto);
  const actionable = scan?.results.filter((r) => r.status === "open") ?? [];
  const done = scan?.results.filter((r) => r.status !== "open") ?? [];
  return (
    <div className="card min-w-0 space-y-3">
      <div className="flex items-center gap-2">
        <h2 className="card-title"><ScanSearch className="size-4 text-emerald-600" />{crypto ? "Crypto signals" : title ? `Signals · ${title}` : "Signals"}</h2>
        {scan && <span className="badge badge-slate">{actionable.length} active</span>}
        <button className="btn-ghost ml-auto p-1.5" onClick={reload} title="Rescan"><RefreshCw className={`size-4 ${loading ? "animate-spin" : ""}`} /></button>
      </div>

      {capital && (
        <div className={`rounded-lg px-3 py-2 text-xs ${capital.free < 10000 ? "bg-amber-50 text-amber-800 dark:bg-amber-500/10 dark:text-amber-300" : "bg-slate-50 text-slate-600 dark:bg-slate-800/60 dark:text-slate-300"}`}>
          <b>{money(capital.free, "INR")}</b> free of {money(capital.total, "INR")} in this strategy ({capital.open} open)
          {capital.free < 10000 ? ": account full, no new buys until a trade closes." : `: room for ${capital.room} more full-size trade${capital.room === 1 ? "" : "s"}.`}
        </div>
      )}
      <UniversePicker value={universe} onChange={setUniverse} compact />
      <div className="flex flex-wrap items-center gap-2">
        <Segmented size="xs" options={[{ value: 1, label: "Today" }, { value: 3, label: "3 days" }, { value: 5, label: "1 week" }, { value: 10, label: "2 weeks" }]} value={lastBars} onChange={setLastBars} />
        <select aria-label="Rule preset" className="input w-auto py-1 text-xs" value={presetId} onChange={(e) => setPresetId(e.target.value)} title={presets.find((p) => p.id === presetId)?.hint}>
          {presets.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
        </select>
      </div>

      {scan?.market && !scan.market.ok && !(crypto && presets.find((p) => p.id === presetId)?.exec.direction !== 1) && (
        <div className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:bg-amber-500/10 dark:text-amber-300">
          {crypto ? `Bitcoin is below its ${scan.marketSma}-SMA, so the trend filter blocks new longs. Pick a long & short preset to see short setups.` : `NIFTY is below its ${scan.marketSma}-SMA, so the market filter blocks new entries. That's why there are no signals.`}
        </div>
      )}
      {error && <p className="text-sm text-rose-600">{error}</p>}

      <div className="space-y-2">
        {!scan && Array.from({ length: 3 }, (_, i) => <div key={i} className="h-20 animate-pulse rounded-lg bg-slate-100 dark:bg-slate-800/60" />)}
        {scan && actionable.length === 0 && (
          <div className="rounded-lg border border-dashed border-slate-300 py-6 text-center text-sm text-slate-500 dark:border-slate-700">
            {crypto ? <>No active signals on the selected coins.<br />Signals are rare (about 20 a year across BTC, ETH and gold). See the crypto watchlist for coins close to one.</> : <>No active signals in {getIndex(universe.index)?.name}.<br />Try a longer window or a bigger index.</>}
          </div>
        )}
        {actionable.map((h) => <SignalCard key={h.symbol + h.date} h={h} q={quotes[h.symbol]} taken={openSymbols.has(h.symbol)} onTake={onTake && (() => onTake(h))} crypto={crypto} />)}
      </div>

      {done.length > 0 && (
        <details className="text-sm">
          <summary className="cursor-pointer text-xs text-slate-500">{done.length} recent signal(s) already finished (target or SL hit)</summary>
          <ul className="mt-2 space-y-1 text-xs">
            {done.map((h) => (
              <li key={h.symbol + h.date} className="flex justify-between">
                <span><Link className="text-emerald-600 hover:underline" href={`/chart/${encodeURIComponent(h.symbol)}?focus=${h.date}`}>{h.symbol}</Link> <span className="text-slate-400">{h.date}</span></span>
                <span className={`badge ${h.status === "target hit" ? "badge-green" : "badge-red"}`}>{h.status}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
      {scan && scan.filtered.length > 0 && (
        <Link href="/scanner" className="block text-xs text-slate-500 hover:text-emerald-600">{scan.filtered.length} setups filtered by your rules: see the Scanner →</Link>
      )}
    </div>
  );
}

function SignalCard({ h, q, taken, onTake, crypto }: { h: ScanHit; q?: Quote; taken: boolean; onTake?: () => void; crypto: boolean }) {
  const ltp = q?.price ?? h.lastClose;
  const short = h.side === "short";
  const drift = ((ltp - h.entry) / h.entry) * 100 * (short ? -1 : 1);
  return (
    <div className={`animate-in rounded-lg border p-3 transition-colors ${crypto ? (short ? "border-rose-200 border-l-4 border-l-rose-500 bg-rose-50/60 dark:border-rose-900/60 dark:bg-rose-500/5" : "border-emerald-200 border-l-4 border-l-emerald-500 bg-emerald-50/60 dark:border-emerald-900/60 dark:bg-emerald-500/5") : "border-slate-200 hover:border-emerald-500/60 dark:border-slate-800"}`}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <Link className="font-semibold hover:text-emerald-600 hover:underline" href={`/chart/${encodeURIComponent(h.symbol)}?focus=${h.date}`}>{crypto ? h.company.split(" (")[0] : h.symbol}</Link>
            {crypto && <span className={`badge text-white ${short ? "bg-rose-600" : "bg-emerald-600"}`}>{short ? "▼ Short" : "▲ Long"}</span>}
            <span className={`badge ${h.barsAgo === 0 ? "badge-blue" : "badge-slate"}`}>{h.barsAgo === 0 ? "New" : `${h.barsAgo}d ago`}</span>
            {h.provisional && <span className="badge badge-amber" title="Today's candle isn't finished. Confirm the signal at about 3:20 PM before buying">Provisional</span>}
          </div>
          <div className="truncate text-[11px] text-slate-400">{crypto ? h.symbol : h.industry}</div>
        </div>
        <div className="text-right">
          <div className="text-sm font-semibold tabular-nums">{num(ltp)}</div>
          <div className={`text-[11px] tabular-nums ${drift >= 0 ? "text-emerald-600" : "text-rose-600"}`}>{drift >= 0 ? "+" : ""}{num(drift)}% {crypto ? "in your favour" : "vs entry"}</div>
        </div>
      </div>
      <div className="mt-2 grid grid-cols-3 gap-1 text-center text-[11px]">
        <div className="rounded bg-slate-50 py-1 dark:bg-slate-800/60"><div className="text-slate-400">Entry</div><div className="font-medium tabular-nums">{num(h.entry)}</div></div>
        <div className="rounded bg-rose-50 py-1 dark:bg-rose-500/10"><div className="text-rose-500">SL {short ? "+" : "−"}{num(h.riskPct, 1)}%</div><div className="font-medium tabular-nums">{num(h.stopLoss)}</div></div>
        <div className="rounded bg-emerald-50 py-1 dark:bg-emerald-500/10"><div className="text-emerald-600">Target</div><div className="font-medium tabular-nums">{num(h.target)}</div></div>
      </div>
      <div className="mt-2 flex items-center gap-2">
        <span className="text-[11px] text-slate-400">{crypto ? `${h.qty} coins` : `${h.qty} sh`} ≈ {money(h.qty * h.entry, crypto ? "USD" : "INR")}</span>
        <Link className="btn-ghost ml-auto p-1" href={`/chart/${encodeURIComponent(h.symbol)}?focus=${h.date}`} title="Chart"><ChartLine className="size-4" /></Link>
        {taken
          ? <span className="badge badge-green"><CheckCircle2 className="size-3" />In journal</span>
          : onTake && <button className="btn px-2.5 py-1 text-xs" onClick={onTake}><Zap className="size-3.5" />Take trade</button>}
      </div>
    </div>
  );
}
