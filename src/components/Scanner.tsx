"use client";

import Link from "next/link";
import { useState } from "react";
import { money, num } from "@/lib/format";
import { UniversePicker, type Universe } from "./UniversePicker";
import { StrategyPanel } from "./StrategyPanel";
import { MarketSwitch, marketOf, universeFor } from "./MarketSwitch";
import { NumField } from "./NumField";
import { useRunConfig } from "./useRunConfig";
import { defaultIndexFor } from "./presets";
import { DEFAULT_STRATEGY_ID } from "@/strategies";
import { inPreCloseWindow } from "@/lib/session";
import { TradeModal, type TradeDraft } from "./TradeModal";
import { Zap } from "lucide-react";
import { PAPER_START } from "@/lib/paper-trading";

const fmtStart = new Date(`${PAPER_START}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

interface Hit {
  symbol: string;
  company: string;
  industry: string;
  date: string;
  entry: number;
  stopLoss: number;
  target: number;
  riskPct: number;
  qty: number;
  lastClose: number;
  barsAgo: number;
  status: string;
  side?: "long" | "short";
  /** Live scan: today's candle isn't finished, so this signal can still change before 15:30 */
  provisional?: boolean;
}

interface Filtered {
  symbol: string;
  industry: string;
  date: string;
  reason: string;
  detail: string;
}

interface ScanData {
  scanned: number;
  market: { date: string; close: number; sma: number; ok: boolean } | null;
  marketName?: string;
  marketSma: number;
  openPositions: number;
  replayFrom: string;
  paperCapital: boolean;
  results: Hit[];
  filtered: Filtered[];
  errors: { symbol: string; error: string }[];
  live?: boolean;
  provisionalStocks?: number;
  pricesAsOf?: string | null;
}

const REASON_LABEL: Record<string, string> = {
  liquidation: "Stop beyond the liquidation price",
  "no-capital": "Not enough capital left",
  "no-base": "No base (recent breakout)",
  "below-stock-sma": "Stock below its long-term SMA",
  market: "Market filter (market trend against the trade)",
  "flat-sma": "Flat SMA",
  "not-fresh": "Not a fresh pullback",
  choppy: "Choppy",
  "in-position": "Already in trade",
  cooldown: "Cooldown",
  "max-positions": "Position limit",
};

export function Scanner() {
  // Each stock strategy has its own default list (SMA bounce: NIFTY 50, 52-week high: NIFTY 500).
  const [universe, setUniverse] = useState<Universe>({ index: defaultIndexFor(DEFAULT_STRATEGY_ID), sectors: [] });
  const cfg = useRunConfig((id) => setUniverse({ index: defaultIndexFor(id), sectors: [] }));
  const [lastBars, setLastBars] = useState(1);
  // Pre-close mode: include today's unfinished candle. On by default between 3:00 and 3:30 PM IST.
  const [live, setLive] = useState(() => inPreCloseWindow());
  // Capital and open positions as in the paper account (trades since its go-live), not a year of untaken trades.
  const [paperCapital, setPaperCapital] = useState(true);
  const [running, setRunning] = useState(false);
  const [data, setData] = useState<ScanData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<TradeDraft | null>(null);

  async function run() {
    setRunning(true);
    setError(null);
    try {
      const res = await fetch("/api/scan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...universe, strategy: cfg.strategy.id, params: cfg.params, exec: cfg.exec, lastBars, live: live && !cfg.crypto, paperCapital }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error);
      setData(d);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setRunning(false);
    }
  }

  const qs = cfg.chartQuery();

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-[360px_minmax(0,1fr)]">
      <aside className="space-y-4">
        <div className="card space-y-4">
          <MarketSwitch value={marketOf(universe)} onChange={(m) => { setUniverse(universeFor(m)); cfg.setMarket(m === "crypto"); }} />
          <UniversePicker value={universe} onChange={setUniverse} /></div>
        <div className="card space-y-3">
          <StrategyPanel cfg={cfg} execKeys={["riskPerTrade", "capitalPerTrade", "maxCapital", "maxOpenPositions", "marketSma", "stockSma", "cooldownBars", ...(cfg.crypto ? ["direction", "leverage"] : [])]} />
          <NumField label="Signal in last N candles" value={lastBars} onChange={setLastBars} />
          <label className="flex items-start gap-2 text-xs text-slate-600 dark:text-slate-300">
            <input type="checkbox" className="mt-0.5" checked={paperCapital} onChange={(e) => setPaperCapital(e.target.checked)} />
            <span>
              <b>Capital as in the paper account.</b> Count only trades since paper trading started ({fmtStart}), so total capital,
              open positions and &ldquo;already in trade&rdquo; match the paper account. Off: replay a full year as if every past signal had been taken.
            </span>
          </label>
          {!cfg.crypto && (
          <label className="flex items-start gap-2 text-xs text-slate-600 dark:text-slate-300">
            <input type="checkbox" className="mt-0.5" checked={live} onChange={(e) => setLive(e.target.checked)} />
            <span>
              <b>Pre-close mode (buy 3:15–3:25 PM).</b> Include today&apos;s unfinished candle using the latest prices.
              Signals stay provisional until 3:30 PM. Research: 92% of 3:15 signals were still valid at the close.
            </span>
          </label>
          )}
          {cfg.crypto && <p className="text-xs text-slate-500">Crypto daily candles close at 05:30 IST (00:00 UTC). Scan after that and enter on the new signal.</p>}
          <button className="btn w-full" disabled={running} onClick={run}>{running ? "Scanning… (first run downloads data)" : "Run scan"}</button>
        </div>
      </aside>

      <section className="min-w-0 space-y-4">
        {data?.market && (
          <div className={`card flex flex-wrap items-center gap-x-4 gap-y-1 text-sm ${data.market.ok ? "border-emerald-500/40" : "border-amber-500/50"}`}>
            <span className={`font-semibold ${data.market.ok ? "text-emerald-600" : "text-amber-600"}`}>
              {data.market.ok
                ? cfg.crypto ? "● Bitcoin uptrend: longs allowed" : "● Market OK: new entries allowed"
                : cfg.crypto && cfg.exec.direction !== 1 ? "● Bitcoin downtrend: shorts only" : "● Market filter ON: no new entries"}
            </span>
            <span className="text-slate-500">
              {data.marketName ?? "NIFTY 50"} {num(data.market.close, 0)} vs SMA{data.marketSma} {num(data.market.sma, 0)} ({data.market.date})
            </span>
          </div>
        )}

        {data?.live && !cfg.crypto && (
          <div className={`card text-sm ${data.provisionalStocks ? "border-sky-500/50" : ""}`}>
            <span className="font-semibold text-sky-600">● Pre-close mode</span>
            <span className="ml-2 text-slate-500">
              Prices as of {data.pricesAsOf ?? "unknown"} IST (Yahoo, may lag a few minutes).{" "}
              {data.provisionalStocks
                ? `Today's candle is still forming. Signals marked "provisional" can change before 3:30 PM: re-run at about 3:20 and buy only if the signal is still there.`
                : "The market is closed, so every candle is final."}
            </span>
          </div>
        )}

        <div className="card min-w-0">
          <div className="mb-3 flex items-baseline justify-between">
            <h1 className="text-lg font-semibold">{cfg.strategy.name}</h1>
            {data && <span className="text-sm text-slate-500">{data.results.length} signals / {data.scanned} scanned</span>}
          </div>
          {error && <p className="mb-3 text-sm text-rose-600">{error}</p>}
          {!data && !running && <p className="text-sm text-slate-500">{cfg.crypto ? "Choose coins and run the scan." : "Choose an index or sector and run the scan."}</p>}
          {data && (
            <div className="overflow-x-auto">
              <table className="tbl">
                <thead>
                  <tr>
                    <th>Symbol</th><th>{cfg.crypto ? "Side" : "Sector"}</th><th>Signal date</th><th>Entry</th><th>Stop loss</th><th>Target</th>
                    <th>Risk %</th><th>Qty</th><th>Last close</th><th>Status</th><th />
                  </tr>
                </thead>
                <tbody>
                  {data.results.map((r) => (
                    <tr key={r.symbol + r.date}>
                      <td>
                        <Link className="font-medium text-emerald-600 hover:underline" href={`/chart/${encodeURIComponent(r.symbol)}?${qs}&focus=${r.date}`}>{r.symbol}</Link>
                        <div className="max-w-48 truncate text-xs text-slate-500">{r.company}</div>
                      </td>
                      <td className="text-xs">{cfg.crypto ? <span className={`badge ${r.side === "short" ? "badge-amber" : "badge-green"}`}>{r.side === "short" ? "Short" : "Long"}</span> : r.industry}</td>
                      <td>{r.date}{r.barsAgo > 0 && <span className="text-xs text-slate-400"> ({r.barsAgo}d ago)</span>}</td>
                      <td>{num(r.entry)}</td>
                      <td className="text-rose-600">{num(r.stopLoss)}</td>
                      <td className="text-emerald-600">{num(r.target)}</td>
                      <td>{num(r.riskPct)}%</td>
                      <td>{r.qty} <span className="text-xs text-slate-400">{money(r.qty * r.entry, cfg.crypto ? "USD" : "INR")}</span></td>
                      <td>{num(r.lastClose)}</td>
                      <td className="text-xs">
                        {r.status}
                        {r.provisional && <span className="badge badge-blue ml-1" title="Today's candle isn't finished; confirm before buying">provisional</span>}
                      </td>
                      <td>
                        {r.status === "open" && !cfg.crypto && (
                          <button
                            className="btn px-2 py-1 text-xs"
                            onClick={() => setDraft({ symbol: r.symbol, company: r.company, industry: r.industry, strategy: cfg.strategy.id, signalDate: r.date, entry: r.entry, stopLoss: r.stopLoss, target: r.target, ltp: r.lastClose })}
                          >
                            <Zap className="size-3.5" />Take
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                  {data.results.length === 0 && (
                    <tr><td colSpan={11} className="py-6 text-center text-slate-500">No tradable signals. Try a bigger index or a larger &ldquo;last N candles&rdquo; value.</td></tr>
                  )}
                </tbody>
              </table>
              {data.errors.length > 0 && (
                <p className="mt-3 text-xs text-amber-600">Data failed for {data.errors.length} symbols: {data.errors.map((e) => e.symbol).join(", ")}</p>
              )}
            </div>
          )}
        </div>

        {data && data.filtered.length > 0 && (
          <details className="card min-w-0">
            <summary className="cursor-pointer text-sm font-semibold">
              Filtered out by protection: {data.filtered.length}
              <span className="ml-2 font-normal text-slate-500">setups that matched the rules but were not taken</span>
            </summary>
            <p className="mt-2 text-xs text-slate-500">
              {data.paperCapital
                ? `Capital, open positions and "already in trade" count the trades taken since paper trading started (${data.replayFrom}), as in the paper account: ${data.openPositions} open now.`
                : `Capital, open positions and "already in trade" count a full-year replay from ${data.replayFrom}, as if every signal since then had been taken (${data.openPositions} open now), not your real trades.`}
            </p>
            <div className="mt-3 overflow-x-auto">
              <table className="tbl">
                <thead><tr><th>Symbol</th><th>Date</th><th>Filter</th><th>Why</th></tr></thead>
                <tbody>
                  {data.filtered.map((f) => (
                    <tr key={f.symbol + f.date + f.reason}>
                      <td><Link className="text-emerald-600 hover:underline" href={`/chart/${encodeURIComponent(f.symbol)}?${qs}&focus=${f.date}`}>{f.symbol}</Link></td>
                      <td>{f.date}</td>
                      <td className="text-xs">{REASON_LABEL[f.reason] ?? f.reason}</td>
                      <td className="text-xs text-slate-500">{f.detail}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        )}
      </section>
      <TradeModal draft={draft} onClose={() => setDraft(null)} onDone={() => {}} defaultCapital={cfg.exec.capitalPerTrade} defaultRisk={cfg.exec.riskPerTrade} />
    </div>
  );
}
