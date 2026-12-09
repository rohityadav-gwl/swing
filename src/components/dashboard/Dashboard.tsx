"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { EXEC_PARAMS } from "@/engine/execution";
import { defaultsOf } from "@/engine/params";
import { getIndex } from "@/lib/indices";
import { inPreCloseWindow } from "@/lib/session";
import type { Quote } from "@/lib/quotes";
import { num } from "@/lib/format";
import { Bitcoin } from "lucide-react";
import { EquityChart } from "../EquityChart";
import { CRYPTO_PRESETS, CRYPTO_STRATEGY, MAX_PER_POSITION, matchPreset, RULE_PRESETS, STOCK_PLANS, STRATEGY_CAPITAL } from "../presets";
import { strategyCapital } from "@/lib/strategy-capital";
import { CRYPTO_UNIVERSE } from "../MarketSwitch";
import { TradeModal, type TradeDraft } from "../TradeModal";
import type { Universe } from "../UniversePicker";
import { useApi } from "../ui/useApi";
import { KpiRow } from "./KpiRow";
import { MarketStrip } from "./MarketStrip";
import { PositionsPanel } from "./PositionsPanel";
import { SignalsPanel } from "./SignalsPanel";
import { WatchlistPanel } from "./WatchlistPanel";
import type { MarketData, PositionView, ScanData } from "./types";

const REFRESH = 60_000;
/** Running trades refresh less often; use the refresh button on the Trades card for an instant update. */
const TRADES_REFRESH = 30 * 60_000;

const stockExec = (presetId: string) => ({ ...defaultsOf(EXEC_PARAMS), ...RULE_PRESETS.find((p) => p.id === presetId)!.exec });

export function Dashboard() {
  // 3:00–3:30 PM IST: scan today's unfinished candle (pre-close entries) and refresh every minute.
  const [live, setLive] = useState(() => inPreCloseWindow());
  useEffect(() => {
    const id = setInterval(() => setLive(inPreCloseWindow()), 30_000);
    return () => clearInterval(id);
  }, []);
  const [draft, setDraft] = useState<TradeDraft | null>(null);
  // Each stock strategy runs on its own list; the user can change a card's list for the session.
  const [universes, setUniverses] = useState<Record<string, Universe>>(() =>
    Object.fromEntries(STOCK_PLANS.map((p) => [p.strategy, { index: p.index, sectors: [] }])),
  );
  const [breadth, setBreadth] = useState<{ data?: ScanData["breadth"]; index: string }>({ index: STOCK_PLANS[0].index });
  const onBreadth = useCallback((data: ScanData["breadth"] | undefined, index: string) => setBreadth({ data, index }), []);

  const market = useApi<MarketData>("/api/market", { refreshMs: REFRESH });
  const pos = useApi<{ dbEnabled: boolean; positions: PositionView[] }>("/api/positions", { refreshMs: TRADES_REFRESH });

  const positions = pos.data?.positions;
  const openPositions = useMemo(() => positions?.filter((p) => p.status === "open") ?? [], [positions]);
  const openSymbols = new Set(openPositions.map((p) => p.symbol));
  const realized = useMemo(() => {
    const closed = (positions ?? []).filter((p) => p.status === "closed" && p.exitDate).sort((a, b) => a.exitDate!.localeCompare(b.exitDate!));
    const out: { date: string; value: number }[] = [];
    for (const p of closed) {
      const value = (out.at(-1)?.value ?? 0) + p.pnl;
      if (out.at(-1)?.date === p.exitDate) out[out.length - 1].value = value;
      else out.push({ date: p.exitDate!, value });
    }
    return out;
  }, [positions]);
  const defaults = stockExec("yours");

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Dashboard</h1>
          <p className="text-sm text-slate-500">Market health, today&apos;s signals and your running trades. Each strategy has its own ₹5L and its own stock list. Market refreshes every minute, running trades every 30 minutes (or press ↻ on the Trades card).</p>
        </div>
      </div>

      <MarketStrip market={market.data} breadth={breadth.data} indexName={getIndex(breadth.index)?.name ?? breadth.index} />
      <KpiRow positions={positions} />

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1fr)_380px]">
        <div className="min-w-0 space-y-5">
          <PositionsPanel
            positions={positions}
            loading={pos.loading}
            dbEnabled={pos.data?.dbEnabled ?? true}
            reload={pos.reload}
            onNew={() => setDraft({ symbol: "", entry: 0, stopLoss: 0, target: 0 })}
          />
          {realized.length > 1 && (
            <div className="card">
              <h2 className="card-title mb-2">Realized P&amp;L (closed trades)</h2>
              <EquityChart data={realized} height={200} />
            </div>
          )}
        </div>
        <div className="min-w-0 space-y-5">
          {STOCK_PLANS.map((plan, i) => (
            <PlanSignals
              key={plan.strategy}
              plan={plan}
              universe={universes[plan.strategy]}
              setUniverse={(u) => setUniverses((all) => ({ ...all, [plan.strategy]: u }))}
              live={live}
              openPositions={openPositions}
              positionsLoaded={!!positions}
              openSymbols={openSymbols}
              onBreadth={i === 0 ? onBreadth : undefined}
              onTake={setDraft}
            />
          ))}
          <WatchlistPanel universe={universes[STOCK_PLANS[0].strategy]} sources={STOCK_PLANS.map((p) => ({ strategy: p.strategy, label: p.label, universe: universes[p.strategy] }))} />
        </div>
      </div>

      <CryptoSection />

      <TradeModal
        draft={draft}
        onClose={() => setDraft(null)}
        onDone={pos.reload}
        defaultCapital={defaults.capitalPerTrade}
        defaultRisk={defaults.riskPerTrade}
      />
    </div>
  );
}

/** Signals of one stock strategy on its own list, with that strategy's free money (its own ₹5L account). */
function PlanSignals({
  plan, universe, setUniverse, live, openPositions, positionsLoaded, openSymbols, onBreadth, onTake,
}: {
  plan: (typeof STOCK_PLANS)[number];
  universe: Universe;
  setUniverse: (u: Universe) => void;
  live: boolean;
  openPositions: PositionView[];
  positionsLoaded: boolean;
  openSymbols: Set<string>;
  onBreadth?: (b: ScanData["breadth"] | undefined, index: string) => void;
  onTake: (d: TradeDraft) => void;
}) {
  const [lastBars, setLastBars] = useState(3);
  const [presetId, setPresetId] = useState(() => matchPreset(defaultsOf(EXEC_PARAMS)) ?? "yours");
  // maxCapital 0: show every signal. The replay's imaginary ₹5L would otherwise hide real signals whenever its own
  // imaginary trades fill it; the free-money line above the list (from your journal) is the real limit.
  const body = useMemo(
    () => ({ ...universe, lastBars, live, strategy: plan.strategy, exec: { ...stockExec(presetId), maxCapital: 0 } }),
    [universe, lastBars, presetId, live, plan.strategy],
  );
  const scan = useApi<ScanData>("/api/scan", { body, refreshMs: live ? REFRESH : undefined });
  const active = scan.data?.results.filter((r) => r.status === "open") ?? [];
  const quoteUrl = active.length ? `/api/quotes?symbols=${active.map((r) => encodeURIComponent(r.symbol)).join(",")}` : null;
  const quotes = useApi<{ quotes: Record<string, Quote> }>(quoteUrl, { refreshMs: REFRESH });
  const breadth = scan.data?.breadth;
  useEffect(() => onBreadth?.(breadth, universe.index), [onBreadth, breadth, universe.index]);
  const capital = positionsLoaded ? strategyCapital(openPositions, plan.strategy, STRATEGY_CAPITAL, MAX_PER_POSITION) : undefined;

  return (
    <SignalsPanel
      title={plan.label}
      capital={capital}
      universe={universe}
      setUniverse={setUniverse}
      lastBars={lastBars}
      setLastBars={setLastBars}
      presetId={presetId}
      setPresetId={setPresetId}
      scan={scan.data}
      loading={scan.loading}
      error={scan.error}
      reload={scan.reload}
      quotes={quotes.data?.quotes ?? {}}
      openSymbols={openSymbols}
      onTake={(h) =>
        onTake({
          symbol: h.symbol, company: h.company, industry: h.industry, strategy: plan.strategy, signalDate: h.date,
          entry: h.entry, stopLoss: h.stopLoss, target: h.target, ltp: quotes.data?.quotes[h.symbol]?.price ?? null,
        })
      }
    />
  );
}

/** Crypto signals + watchlist (BTC · ETH · gold), independent of the stock universe above. */
function CryptoSection() {
  const [universe, setUniverse] = useState<Universe>(CRYPTO_UNIVERSE);
  const [lastBars, setLastBars] = useState(3);
  const [presetId, setPresetId] = useState(CRYPTO_PRESETS[0].id);
  const body = useMemo(
    () => ({
      ...universe, lastBars, live: false, strategy: CRYPTO_STRATEGY.id, params: CRYPTO_STRATEGY.params,
      exec: { ...defaultsOf(EXEC_PARAMS), ...CRYPTO_PRESETS.find((p) => p.id === presetId)!.exec },
    }),
    [universe, lastBars, presetId],
  );
  const scan = useApi<ScanData>("/api/scan", { body, refreshMs: 10 * 60_000 });
  const m = scan.data?.market;
  const preset = CRYPTO_PRESETS.find((p) => p.id === presetId)!;

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-slate-200 pt-5 dark:border-slate-800">
        <h2 className="flex items-center gap-2 text-lg font-semibold tracking-tight"><Bitcoin className="size-5 text-amber-500" />Crypto</h2>
        <span className="badge badge-green" title="Best strategy from the crypto research: highest and steadiest win rate across all candle sizes and strategies tested">
          Strategy: 20-day breakout · daily candles
        </span>
        <span className="text-sm text-slate-500">
          {preset.label}: ${preset.exec.riskPerTrade} risk per trade · {preset.exec.leverage}× · {preset.exec.direction === 1 ? "long only" : "long & short"} · results in $ · daily candles close 05:30 IST
        </span>
        {m && (
          <span className={`badge ml-auto ${m.ok ? "badge-green" : "badge-red"}`} title="Longs only while Bitcoin closes above its 50-day SMA, shorts only while below">
            Bitcoin ${num(m.close, 0)} {m.ok ? "above" : "below"} SMA{scan.data?.marketSma} ${num(m.sma, 0)}: {m.ok ? "longs allowed" : preset.exec.direction === 1 ? "no new longs" : "shorts allowed"}
          </span>
        )}
      </div>
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <SignalsPanel
          crypto
          universe={universe}
          setUniverse={setUniverse}
          lastBars={lastBars}
          setLastBars={setLastBars}
          presetId={presetId}
          setPresetId={setPresetId}
          scan={scan.data}
          loading={scan.loading}
          error={scan.error}
          reload={scan.reload}
          quotes={{}}
          openSymbols={new Set()}
        />
        <WatchlistPanel universe={universe} />
      </div>
    </section>
  );
}
