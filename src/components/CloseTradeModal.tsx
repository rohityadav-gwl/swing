"use client";

import { useState } from "react";
import { inr, num, pnlClass } from "@/lib/format";
import { deliveryCharges } from "@/lib/charges";
import { Modal } from "./ui/Modal";
import { useToast } from "./ui/Toast";

export interface ClosablePosition {
  id: number;
  symbol: string;
  entryPrice: number;
  qty: number;
  stopLoss: number;
  initialStopLoss: number | null;
  target: number;
  mark: number;
  alert: { type: "stop" | "target"; date: string; price: number } | null;
}

const today = () => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);

export function CloseTradeModal({ position, onClose, onDone }: { position: ClosablePosition | null; onClose: () => void; onDone: () => void }) {
  return (
    <Modal open={!!position} onClose={onClose} title={position ? `Close trade: ${position.symbol}` : ""} subtitle={position && `${position.qty} shares @ ${num(position.entryPrice)}`}>
      {position && <CloseForm key={position.id} p={position} onClose={onClose} onDone={onDone} />}
    </Modal>
  );
}

function CloseForm({ p, onClose, onDone }: { p: ClosablePosition; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [price, setPrice] = useState(p.alert?.price ?? p.mark);
  const [date, setDate] = useState(p.alert?.date ?? today());
  const [saving, setSaving] = useState(false);
  const reason = price <= p.stopLoss ? "stop" : price >= p.target ? "target" : "manual";
  const charges = price > 0 ? deliveryCharges(p.qty, p.entryPrice, price).total : 0;
  const pnl = (price - p.entryPrice) * p.qty - charges; // net of charges
  const initialRisk = (p.entryPrice - (p.initialStopLoss ?? p.stopLoss)) * p.qty;
  const r = initialRisk > 0 ? pnl / initialRisk : 0;

  async function save() {
    setSaving(true);
    const res = await fetch(`/api/positions/${p.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "close", exitPrice: price, exitDate: date, exitReason: reason }),
    });
    const d = await res.json();
    setSaving(false);
    if (!res.ok) return toast(d.error, "error");
    toast(`${p.symbol} closed at ${num(price)}. P&L ${inr(pnl)}`, pnl >= 0 ? "success" : "info");
    onDone();
    onClose();
  }

  const quick: [string, number][] = [["Live price", p.mark], ["Stop loss", p.stopLoss], ["Target", p.target]];
  return (
    <div className="space-y-4">
      {p.alert && (
        <div className={`rounded-lg px-3 py-2 text-sm ${p.alert.type === "stop" ? "badge-red" : "badge-green"}`}>
          {p.alert.type === "stop" ? "Stop loss" : "Target"} was hit on {p.alert.date} (≈ {num(p.alert.price)}). Pre-filled below.
        </div>
      )}
      <div className="flex flex-wrap gap-1.5">
        {quick.map(([label, v]) => (
          <button key={label} className={`btn-secondary py-1 text-xs ${Math.abs(price - v) < 0.01 ? "border-emerald-500 text-emerald-700" : ""}`} onClick={() => setPrice(v)}>
            {label} · {num(v)}
          </button>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="label" htmlFor="c-px">Exit price</label>
          <input id="c-px" className="input" type="number" step="0.05" value={price} onChange={(e) => setPrice(Number(e.target.value))} />
        </div>
        <div>
          <label className="label" htmlFor="c-dt">Exit date</label>
          <input id="c-dt" className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </div>
      </div>
      <div className="flex items-center justify-between rounded-xl bg-slate-50 p-3 dark:bg-slate-800/50">
        <span className="text-sm text-slate-500">Result <span className="badge badge-slate ml-1">{reason}</span></span>
        <span className={`text-lg font-semibold tabular-nums ${pnlClass(pnl)}`}>{inr(pnl)} <span className="text-sm">({num(r)}R)</span></span>
        <span className="text-xs text-slate-500">after ≈ {inr(charges)} charges (STT, stamp duty, exchange, GST, DP)</span>
      </div>
      <div className="flex justify-end gap-2">
        <button className="btn-secondary" onClick={onClose}>Cancel</button>
        <button className={pnl >= 0 ? "btn" : "btn-danger"} disabled={!(price > 0) || saving} onClick={save}>{saving ? "Closing…" : "Close trade"}</button>
      </div>
    </div>
  );
}
