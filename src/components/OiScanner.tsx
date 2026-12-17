"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { Download, RefreshCw } from "lucide-react";
import { Stat } from "./OptionsPaper";
import { Segmented } from "./ui/Segmented";
import { useApi } from "./ui/useApi";
import { nearness } from "@/engine/max-oi";
import { chartHref } from "@/lib/chart-link";
import { num } from "@/lib/format";
import type { OiScan } from "@/lib/oi-scan";

type Data = OiScan & { error?: string };
type View = "near" | "call" | "put" | "all";

const THRESHOLDS = [0.5, 1, 1.5, 2, 3, 5];
const day = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
const pct = (n: number | null) => (n == null ? "—" : `${n > 0 ? "+" : ""}${num(n, 2)}%`);
const oi = (n: number) => n.toLocaleString("en-IN");

export function OiScanner() {
  const [refresh, setRefresh] = useState(0);
  const { data, error, loading, reload } = useApi<Data>(`/api/oi-scan${refresh ? `?refresh=1&n=${refresh}` : ""}`, { refreshMs: 5 * 60_000 });
  const [threshold, setThreshold] = useState(2);
  const [view, setView] = useState<View>("near");
  const [q, setQ] = useState("");

  const rows = useMemo(() => (data?.rows ?? []).map((r) => ({ ...r, ...nearness(r, threshold) })), [data, threshold]);
  const counts = { call: rows.filter((r) => r.nearCall).length, put: rows.filter((r) => r.nearPut).length, both: rows.filter((r) => r.nearCall && r.nearPut).length };
  const list = useMemo(() => {
    const term = q.trim().toUpperCase();
    return rows
      .filter((r) => !term || r.symbol.includes(term))
      .filter((r) => view === "all" || (view === "near" ? r.nearCall || r.nearPut : view === "call" ? r.nearCall : r.nearPut))
      .sort((a, b) => {
        const d = (r: typeof a) => Math.min(Math.abs(r.callDist ?? Infinity), Math.abs(r.putDist ?? Infinity));
        return (a.kind === "index" ? 0 : 1) - (b.kind === "index" ? 0 : 1) || d(a) - d(b);
      });
  }, [rows, q, view]);

  function download() {
    const head = ["Symbol", "Type", "Expiry", "Price", "Max Call OI strike", "Call OI", "Distance to call %", "Max Put OI strike", "Put OI", "Distance to put %"];
    const lines = list.map((r) => [r.symbol, r.kind, r.expiry, r.spot, r.callStrike, r.callOi, r.callDist?.toFixed(2), r.putStrike, r.putOi, r.putDist?.toFixed(2)].map((v) => v ?? "").join(","));
    const blob = new Blob([[head.join(","), ...lines].join("\n")], { type: "text/csv" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `max-oi-${data?.nseTime.replace(/[ :]/g, "-") ?? "scan"}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-lg font-semibold">Max OI scanner · F&amp;O stocks and indices</h1>
        <p className="text-sm text-slate-500">
          For each F&amp;O stock and index: the strike with the most Call OI and the one with the most Put OI (nearest expiry, strikes within ±20% of the price),
          and how far the price is from each. Distance = (price − strike) ÷ strike. Data from NSE&apos;s option chain, rescanned every 5 minutes. OI levels are
          reference points, not trading advice.
        </p>
      </div>

      <section className="card flex flex-wrap items-end gap-4">
        <div>
          <div className="label">Range</div>
          <Segmented size="xs" options={THRESHOLDS.map((t) => ({ value: t, label: `±${t}%` }))} value={threshold} onChange={setThreshold} />
        </div>
        <div>
          <div className="label">Show</div>
          <Segmented size="xs" value={view} onChange={setView} options={[
            { value: "near", label: `Near Call or Put OI (${counts.call + counts.put - counts.both})` },
            { value: "call", label: `Near Call OI (${counts.call})` },
            { value: "put", label: `Near Put OI (${counts.put})` },
            { value: "all", label: `All (${rows.length})` },
          ]} />
        </div>
        <input aria-label="Search symbol" className="input max-w-40" placeholder="Search symbol" value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="ml-auto flex gap-2">
          <button className="btn-secondary" onClick={() => (refresh ? reload() : setRefresh(1))} disabled={loading}>
            <RefreshCw className={`size-4 ${loading ? "animate-spin" : ""}`} />Scan now
          </button>
          <button className="btn-secondary" onClick={download} disabled={!list.length}><Download className="size-4" />CSV</button>
        </div>
      </section>

      {(error || data?.error) && <div className="card text-sm text-rose-600">{data?.error ?? error}</div>}
      {!data && !error && <div className="card h-40 animate-pulse" />}

      {data?.rows && (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Stat label="Scanned" value={String(data.rows.length)} sub={data.failed.length ? `${data.failed.length} failed: ${data.failed.slice(0, 3).join(", ")}` : `in ${data.seconds}s`} />
            <button className="text-left" onClick={() => setView("call")} title="Show only these">
              <Stat label={`Near max Call OI (±${threshold}%)`} value={String(counts.call)} cls="text-rose-600" sub="click to show only these" />
            </button>
            <button className="text-left" onClick={() => setView("put")} title="Show only these">
              <Stat label={`Near max Put OI (±${threshold}%)`} value={String(counts.put)} cls="text-emerald-600" sub="click to show only these" />
            </button>
            <Stat label="NSE data time" value={data.nseTime ? data.nseTime.slice(11) : "—"} sub={data.nseTime ? day(data.nseTime.slice(0, 10)) : undefined} />
          </div>

          <section className="card min-w-0">
            <p className="mb-2 text-xs text-slate-400">{list.length} shown · indices first, then nearest to a max OI strike</p>
            <div className="max-h-[720px] overflow-auto">
              <table className="tbl">
                <thead>
                  <tr><th>Symbol</th><th>Expiry</th><th>Price</th><th>Max Call OI strike</th><th>Call OI</th><th>Distance</th><th>Max Put OI strike</th><th>Put OI</th><th>Distance</th></tr>
                </thead>
                <tbody>
                  {list.map((r) => (
                    <tr key={r.symbol}>
                      <td><Link className="font-medium text-emerald-600 hover:underline" href={chartHref(r.symbol)}>{r.symbol}</Link>{r.kind === "index" && <span className="badge badge-slate ml-1.5">index</span>}</td>
                      <td>{day(r.expiry)}</td>
                      <td className="tabular-nums">{num(r.spot, 2)}</td>
                      <td className={r.nearCall ? "font-semibold text-rose-600" : ""}>{r.callStrike ?? "—"}</td>
                      <td className="text-slate-500 tabular-nums">{oi(r.callOi)}</td>
                      <td className={r.nearCall ? "font-semibold text-rose-600" : "text-slate-500"}>{pct(r.callDist)}</td>
                      <td className={r.nearPut ? "font-semibold text-emerald-600" : ""}>{r.putStrike ?? "—"}</td>
                      <td className="text-slate-500 tabular-nums">{oi(r.putOi)}</td>
                      <td className={r.nearPut ? "font-semibold text-emerald-600" : "text-slate-500"}>{pct(r.putDist)}</td>
                    </tr>
                  ))}
                  {!list.length && <tr><td colSpan={9} className="py-6 text-center text-slate-500">No stock within ±{threshold}% right now. Try a wider range.</td></tr>}
                </tbody>
              </table>
            </div>
            <p className="mt-2 text-xs text-slate-400">OI in contracts (lots). Highlighted: within ±{threshold}% of the strike.</p>
          </section>
        </>
      )}
    </div>
  );
}
