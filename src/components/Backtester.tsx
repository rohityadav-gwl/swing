"use client";

import Link from "next/link";
import { useState } from "react";
import { UniversePicker, type Universe } from "./UniversePicker";
import { StrategyPanel } from "./StrategyPanel";
import { MarketSwitch, marketOf, universeFor } from "./MarketSwitch";
import { BacktestResults, type BacktestData } from "./BacktestResults";
import { useRunConfig } from "./useRunConfig";
import { defaultIndexFor } from "./presets";
import { DEFAULT_STRATEGY_ID } from "@/strategies";
import { FlaskConical } from "lucide-react";
import { DateRangePicker, presetRange, type DateRange } from "./ui/DateRangePicker";


export function Backtester() {
  // Each stock strategy has its own default list (SMA bounce: NIFTY 50, 52-week high: NIFTY 500).
  const [universe, setUniverse] = useState<Universe>({ index: defaultIndexFor(DEFAULT_STRATEGY_ID), sectors: [] });
  const cfg = useRunConfig((id) => setUniverse({ index: defaultIndexFor(id), sectors: [] }));
  const [range, setRange] = useState<DateRange>(() => presetRange("3Y"));
  const { from, to } = range;
  const [running, setRunning] = useState(false);
  const [data, setData] = useState<BacktestData | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function run() {
    setRunning(true);
    setError(null);
    try {
      const res = await fetch("/api/backtest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...universe, strategy: cfg.strategy.id, params: cfg.params, exec: cfg.exec, from, to }),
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

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-[360px_minmax(0,1fr)]">
      <aside className="space-y-4">
        <div className="card space-y-4">
          <MarketSwitch value={marketOf(universe)} onChange={(m) => { setUniverse(universeFor(m)); cfg.setMarket(m === "crypto"); }} />
          <UniversePicker value={universe} onChange={setUniverse} /></div>
        <div className="card space-y-3">
          <DateRangePicker value={range} onChange={setRange} />
          <StrategyPanel cfg={cfg} />
          <button className="btn w-full" disabled={running} onClick={run}>{running ? "Running… (first run downloads data)" : "Run backtest"}</button>
        </div>
      </aside>

      <section className="min-w-0 space-y-4">
        <div className="card">
          <h1 className="text-lg font-semibold">Backtest: {cfg.strategy.name}</h1>
          <p className="text-sm text-slate-500">
            Entry at the signal candle&apos;s close. If the stop and the target are both hit on the same day, the stop is assumed first.
            A gap past either level exits at the open. One open position per {cfg.crypto ? "coin" : "stock"} at a time.{cfg.crypto && " Funding fees are charged from real exchange history; results are in US dollars."}
          </p>
          {error && <p className="mt-2 text-sm text-rose-600">{error}</p>}
          {data?.runId && <p className="mt-2 text-xs text-slate-500">Saved as <Link className="text-emerald-600" href={`/history/${data.runId}`}>run #{data.runId}</Link></p>}
        </div>
        {!data && (
          <div className="card grid place-items-center gap-2 py-16 text-center">
            <FlaskConical className={`size-10 text-emerald-600 ${running ? "animate-pulse" : ""}`} />
            <p className="font-medium">{running ? "Running the backtest…" : cfg.crypto ? "Pick coins, a period and a rule preset, then press Run backtest" : "Pick a universe, a period and a rule preset, then press Run backtest"}</p>
            <p className="max-w-md text-sm text-slate-500">
              {running ? "The first run of a large index downloads price history, which can take up to a minute. Later runs are instant." : "Results include profit and loss, win rate, drawdown, an equity curve, every trade, and how many signals each protection rule filtered out."}
            </p>
          </div>
        )}
        {data && <BacktestResults data={data} capitalPerTrade={cfg.exec.capitalPerTrade} riskPerTrade={cfg.exec.riskPerTrade} chartQuery={cfg.chartQuery()} strategyName={cfg.strategy.name} />}
      </section>
    </div>
  );
}
