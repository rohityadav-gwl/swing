"use client";

import Link from "next/link";
import { useState } from "react";
import { ChartLine, Pencil, Plus, RefreshCw, Target, ShieldAlert, Trash2, Undo2 } from "lucide-react";
import { inr, num, pnlClass } from "@/lib/format";
import { CloseTradeModal } from "../CloseTradeModal";
import { Modal } from "../ui/Modal";
import { RiskBar } from "../ui/RiskBar";
import { Segmented } from "../ui/Segmented";
import { useToast } from "../ui/Toast";
import type { PositionView } from "./types";

export function PositionsPanel({
  positions, loading, dbEnabled, onNew, reload,
}: { positions?: PositionView[]; loading: boolean; dbEnabled: boolean; onNew: () => void; reload: () => void }) {
  const toast = useToast();
  const [tab, setTab] = useState<"open" | "closed">("open");
  const [closing, setClosing] = useState<PositionView | null>(null);
  const [editing, setEditing] = useState<PositionView | null>(null);
  const list = (positions ?? []).filter((p) => p.status === tab);
  const counts = { open: positions?.filter((p) => p.status === "open").length ?? 0, closed: positions?.filter((p) => p.status === "closed").length ?? 0 };

  async function act(p: PositionView, method: "DELETE" | "PATCH", body?: object, msg?: string) {
    const res = await fetch(`/api/positions/${p.id}`, { method, headers: { "Content-Type": "application/json" }, body: body && JSON.stringify(body) });
    const d = await res.json();
    if (!res.ok) return toast(d.error, "error");
    if (msg) toast(msg, "info");
    reload();
  }

  return (
    <div className="card min-w-0">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <h2 className="card-title">Trades</h2>
        <Segmented
          size="xs"
          options={[{ value: "open", label: `Running (${counts.open})` }, { value: "closed", label: `Closed (${counts.closed})` }]}
          value={tab}
          onChange={setTab}
        />
        <div className="ml-auto flex items-center gap-1">
          <button className="btn-ghost p-1.5" onClick={reload} title="Refresh prices"><RefreshCw className={`size-4 ${loading ? "animate-spin" : ""}`} /></button>
          <button className="btn-secondary py-1 text-xs" onClick={onNew} disabled={!dbEnabled}><Plus className="size-3.5" />Manual trade</button>
        </div>
      </div>

      {!dbEnabled && <p className="text-sm text-slate-500">The trade journal needs Postgres. Set DATABASE_URL (see README).</p>}
      {dbEnabled && !positions && <div className="h-32 animate-pulse rounded-lg bg-slate-100 dark:bg-slate-800/60" />}
      {dbEnabled && positions && list.length === 0 && (
        <div className="grid place-items-center rounded-lg border border-dashed border-slate-300 py-10 text-center text-sm text-slate-500 dark:border-slate-700">
          {tab === "open" ? <>No running trades.<br />Pick a signal on the right and press <b>Take trade</b>.</> : "No closed trades yet."}
        </div>
      )}

      {list.length > 0 && (
        <div className="-mx-4 overflow-x-auto px-4">
          <table className="tbl">
            <thead>
              <tr>
                <th>Stock</th>
                <th>Entry</th>
                <th>{tab === "open" ? "LTP" : "Exit"}</th>
                <th title="After charges (STT, stamp duty, exchange, SEBI, GST, DP). Open trades: if sold at the current price">P&amp;L (net)</th>
                {tab === "open" ? <th>SL → Target</th> : <th>Result</th>}
                <th>Days</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {list.map((p) => (
                <tr key={p.id} className={p.alert ? (p.alert.type === "stop" ? "bg-rose-50/60 dark:bg-rose-500/5" : "bg-emerald-50/60 dark:bg-emerald-500/5") : ""}>
                  <td>
                    <div className="flex items-center gap-1.5">
                      <Link className="font-semibold hover:text-emerald-600" href={`/chart/${encodeURIComponent(p.symbol)}?focus=${p.signalDate ?? p.entryDate}`}>{p.symbol}</Link>
                      {p.alert && (
                        <span className={`badge ${p.alert.type === "stop" ? "badge-red" : "badge-green"}`} title={`on ${p.alert.date}`}>
                          {p.alert.type === "stop" ? <ShieldAlert className="size-3" /> : <Target className="size-3" />}
                          {p.alert.type === "stop" ? "SL hit" : "Target hit"}
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-slate-400">{p.qty} sh · {p.entryDate}{p.strategy !== "manual" ? "" : " · manual"}</div>
                  </td>
                  <td>{num(p.entryPrice)}<div className="text-[11px] text-slate-400">{inr(p.entryPrice * p.qty)}</div></td>
                  <td>
                    {num(p.mark)}
                    {tab === "open" && p.quote && <div className={`text-[11px] ${pnlClass(p.quote.change)}`}>{p.quote.change >= 0 ? "+" : ""}{num(p.quote.changePct)}% today</div>}
                    {tab === "closed" && <div className="text-[11px] text-slate-400">{p.exitDate}</div>}
                  </td>
                  <td className={pnlClass(p.pnl)}>
                    <div className="font-semibold">{inr(p.pnl)}</div>
                    <div className="text-[11px]">{num(p.pnlPct)}% · {num(p.r, 1)}R</div>
                    <div className="text-[11px] text-slate-400" title={`Before charges ${inr(p.grossPnl)}`}>charges {inr(p.charges)}</div>
                  </td>
                  {tab === "open"
                    ? <td><RiskBar stop={p.stopLoss} entry={p.entryPrice} target={p.target} price={p.mark} /></td>
                    : <td><span className={`badge ${p.exitReason === "target" ? "badge-green" : p.exitReason === "stop" ? "badge-red" : "badge-slate"}`}>{p.exitReason}</span></td>}
                  <td>{p.daysHeld}</td>
                  <td>
                    <div className="flex items-center justify-end gap-0.5">
                      <Link className="btn-ghost p-1.5" href={`/chart/${encodeURIComponent(p.symbol)}?focus=${p.signalDate ?? p.entryDate}`} title="Chart"><ChartLine className="size-4" /></Link>
                      {tab === "open" ? (
                        <>
                          <button className="btn-ghost p-1.5" title="Edit stop loss / target" onClick={() => setEditing(p)}><Pencil className="size-4" /></button>
                          <button className={`ml-1 rounded-md px-2.5 py-1 text-xs font-semibold text-white ${p.alert?.type === "stop" ? "bg-rose-600 hover:bg-rose-500" : "bg-slate-800 hover:bg-slate-700 dark:bg-slate-700"}`} onClick={() => setClosing(p)}>Close</button>
                        </>
                      ) : (
                        <>
                          <button className="btn-ghost p-1.5" title="Reopen" onClick={() => act(p, "PATCH", { action: "reopen" }, `${p.symbol} reopened`)}><Undo2 className="size-4" /></button>
                          <button className="btn-ghost p-1.5 hover:text-rose-600" title="Delete" onClick={() => confirm(`Delete ${p.symbol} trade from the journal?`) && act(p, "DELETE", undefined, `${p.symbol} deleted`)}><Trash2 className="size-4" /></button>
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <CloseTradeModal position={closing} onClose={() => setClosing(null)} onDone={reload} />
      <EditLevels position={editing} onClose={() => setEditing(null)} onSave={(p, body) => act(p, "PATCH", { action: "update", ...body }, `${p.symbol} levels updated`)} />
    </div>
  );
}

function EditLevels({ position, onClose, onSave }: { position: PositionView | null; onClose: () => void; onSave: (p: PositionView, b: { stopLoss: number; target: number }) => void }) {
  return (
    <Modal open={!!position} onClose={onClose} title={`Edit levels: ${position?.symbol ?? ""}`} subtitle="Trail the stop loss up to lock in profit, or adjust the target">
      {position && <EditForm key={position.id} p={position} onClose={onClose} onSave={onSave} />}
    </Modal>
  );
}

function EditForm({ p, onClose, onSave }: { p: PositionView; onClose: () => void; onSave: (p: PositionView, b: { stopLoss: number; target: number }) => void }) {
  const [sl, setSl] = useState(p.stopLoss);
  const [tg, setTg] = useState(p.target);
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3">
        <div><label className="label" htmlFor="e-sl">Stop loss</label><input id="e-sl" className="input" type="number" step="0.05" value={sl} onChange={(e) => setSl(Number(e.target.value))} /></div>
        <div><label className="label" htmlFor="e-tg">Target</label><input id="e-tg" className="input" type="number" step="0.05" value={tg} onChange={(e) => setTg(Number(e.target.value))} /></div>
      </div>
      <div className="flex flex-wrap gap-1.5">
        <button className="btn-secondary py-1 text-xs" onClick={() => setSl(p.entryPrice)}>Move SL to entry (risk-free)</button>
        <button className="btn-secondary py-1 text-xs" onClick={() => setSl(Math.round(p.mark * 0.97 * 20) / 20)}>Trail SL 3% below LTP</button>
      </div>
      <div className="flex justify-end gap-2">
        <button className="btn-secondary" onClick={onClose}>Cancel</button>
        <button className="btn" disabled={!(tg > sl)} onClick={() => { onSave(p, { stopLoss: sl, target: tg }); onClose(); }}>Save</button>
      </div>
    </div>
  );
}
