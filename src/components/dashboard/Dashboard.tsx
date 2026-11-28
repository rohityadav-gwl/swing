"use client";

import { useEffect, useMemo, useState } from "react";
import { EXEC_PARAMS } from "@/engine/execution";
import { defaultsOf } from "@/engine/params";
import { getIndex } from "@/lib/indices";
import { inPreCloseWindow } from "@/lib/session";
import type { Quote } from "@/lib/quotes";
import { DEFAULT_STRATEGY_ID } from "@/strategies";
import { num } from "@/lib/format";
import { Bitcoin } from "lucide-react";
import { EquityChart } from "../EquityChart";
import { CRYPTO_PRESETS, CRYPTO_STRATEGY, matchPreset, RULE_PRESETS } from "../presets";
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

export function Dashboard() {
  const [universe, setUniverse] = useState<Universe>({ index: "NIFTY50", sectors: [] });
  const [lastBars, setLastBars] = useState(3);
  // 3:00–3:30 PM IST: scan today's unfinished candle (pre-close entries) and refresh every minute.
  const [live, setLive] = useState(() => inPreCloseWindow());
  useEffect(() => {
    const id = setInterval(() => setLive(inPreCloseWindow()), 30_000);
    return () => clearInterval(id);
  }, []);
  const [presetId, setPresetId] = useState(() => matchPreset(defaultsOf(EXEC_PARAMS)) ?? "yours");
  const [draft, setDraft] = useState<TradeDraft | null>(null);

  const market = useApi<MarketData>("/api/market", { refreshMs: REFRESH });
  const pos = useApi<{ dbEnabled: boolean; positions: PositionView[] }>("/api/positions", { refreshMs: TRADES_REFRESH });
  const scanBody = useMemo(
    () => ({ ...universe, lastBars, live, strategy: DEFAULT_STRATEGY_ID, exec: { ...defaultsOf(EXEC_PARAMS), ...RULE_PRESETS.find((p) => p.id === presetId)!.exec } }),
    [universe, lastBars, presetId, live],
  );
  const scan = useApi<ScanData>("/api/scan", { body: scanBody, refreshMs: live ? REFRESH : undefined });
  const active = scan.data?.results.filter((r) => r.status === "open") ?? [];
  const quoteUrl = active.length ? `/api/quotes?symbols=${active.map((r) => encodeURIComponent(r.symbol)).join(",")}` : null;
  const quotes = useApi<{ quotes: Record<string, Quote> }>(quoteUrl, { refreshMs: REFRESH });

  const positions = pos.data?.positions;
  const openSymbols = new Set(positions?.filter((p) => p.status === "open").map((p) => p.symbol));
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

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Dashboard</h1>
          <p className="text-sm text-slate-500">Market health, today&apos;s signals and your running trades. Market refreshes every minute, running trades every 30 minutes (or press ↻ on the Trades card).</p>
        </div>
      </div>

      <MarketStrip market={market.data} breadth={scan.data?.breadth} indexName={getIndex(universe.index)?.name ?? universe.index} />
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
          <SignalsPanel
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
              setDraft({
                symbol: h.symbol, company: h.company, industry: h.industry, strategy: DEFAULT_STRATEGY_ID, signalDate: h.date,
                entry: h.entry, stopLoss: h.stopLoss, target: h.target, ltp: quotes.data?.quotes[h.symbol]?.price ?? null,
              })
            }
          />
          <WatchlistPanel universe={universe} />
        </div>
      </div>

      <CryptoSection />

      <TradeModal
        draft={draft}
        onClose={() => setDraft(null)}
        onDone={pos.reload}
        defaultCapital={scanBody.exec.capitalPerTrade}
        defaultRisk={scanBody.exec.riskPerTrade}
      />
    </div>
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
