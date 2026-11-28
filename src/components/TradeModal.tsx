"use client";

import { Zap } from "lucide-react";
import { useState } from "react";
import { inr, num } from "@/lib/format";
import { Modal } from "./ui/Modal";
import { useToast } from "./ui/Toast";
import { positionQty } from "@/engine/execution";
import { deliveryCharges } from "@/lib/charges";

export interface TradeDraft {
  symbol: string;
  company?: string;
  industry?: string;
  strategy?: string;
  signalDate?: string | null;
  entry: number;
  stopLoss: number;
  target: number;
  /** Optional live price, offered as a one-click entry */
  ltp?: number | null;
}

const today = () => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);

/** Open a trade in the journal. Quantity follows the backtest sizing (same capital, or same ₹ risk); everything is editable. */
export function TradeModal({ draft, onClose, onDone, defaultCapital = 100000, defaultRisk = 0 }: { draft: TradeDraft | null; onClose: () => void; onDone: () => void; defaultCapital?: number; defaultRisk?: number }) {
  return (
    <Modal open={!!draft} onClose={onClose} title={draft?.symbol ? `Take trade: ${draft.symbol}` : "New manual trade"} subtitle={draft?.company} width="max-w-xl">
      {draft && <TradeForm key={draft.symbol + draft.signalDate} draft={draft} onClose={onClose} onDone={onDone} defaultCapital={defaultCapital} defaultRisk={defaultRisk} />}
    </Modal>
  );
}

function TradeForm({ draft, onClose, onDone, defaultCapital, defaultRisk }: { draft: TradeDraft; onClose: () => void; onDone: () => void; defaultCapital: number; defaultRisk: number }) {
  const toast = useToast();
  const manual = !draft.symbol;
  const [symbol, setSymbol] = useState(draft.symbol);
  const [entry, setEntry] = useState(round(draft.entry));
  const [stopLoss, setStopLoss] = useState(round(draft.stopLoss));
  const [target, setTarget] = useState(round(draft.target));
  const [capital, setCapital] = useState(defaultCapital);
  const [riskBudget, setRiskBudget] = useState(defaultRisk);
  const [qtyOverride, setQtyOverride] = useState<number | null>(null);
  const [entryDate, setEntryDate] = useState(today());
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);

  const qty = qtyOverride ?? (entry > 0 ? positionQty(entry, stopLoss, { riskPerTrade: riskBudget, capitalPerTrade: capital }) : 0);
  const risk = entry - stopLoss;
  const rr = risk > 0 ? (target - entry) / risk : 0;
  const valid = symbol && entry > 0 && qty > 0 && stopLoss < entry && target > entry;

  /** Keep the same risk-reward (default 1:2) when moving the entry price. */
  const rr0 = draft.entry - draft.stopLoss > 0 ? (draft.target - draft.entry) / (draft.entry - draft.stopLoss) : 2;
  const setEntryKeepRR = (e: number) => {
    setEntry(round(e));
    if (e > stopLoss) setTarget(round(e + rr0 * (e - stopLoss)));
  };

  async function save() {
    setSaving(true);
    const res = await fetch("/api/positions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        symbol, company: draft.company ?? "", industry: draft.industry ?? "", strategy: draft.strategy ?? "manual",
        signalDate: draft.signalDate ?? null, entryDate, entryPrice: entry, qty, stopLoss, target, notes,
      }),
    });
    const d = await res.json();
    setSaving(false);
    if (!res.ok) return toast(d.error, "error");
    toast(`Trade opened: ${qty} × ${symbol.toUpperCase()} @ ${num(entry)}`);
    onDone();
    onClose();
  }

  return (
    <div className="space-y-4">
      {manual && (
        <div>
          <label className="label" htmlFor="t-sym">NSE symbol</label>
          <input id="t-sym" className="input uppercase" placeholder="e.g. RELIANCE" value={symbol} onChange={(e) => setSymbol(e.target.value.toUpperCase())} autoFocus />
        </div>
      )}
      <div className="grid grid-cols-3 gap-3">
        <div>
          <label className="label" htmlFor="t-entry">Entry price</label>
          <input id="t-entry" className="input" type="number" step="0.05" value={entry || ""} onChange={(e) => setEntryKeepRR(Number(e.target.value))} />
          <div className="mt-1 flex gap-1">
            {!manual && <button className="badge badge-slate hover:badge-blue" onClick={() => setEntryKeepRR(draft.entry)}>Signal {num(draft.entry)}</button>}
            {draft.ltp && <button className="badge badge-blue" onClick={() => setEntryKeepRR(draft.ltp!)}><Zap className="size-3" />LTP {num(draft.ltp)}</button>}
          </div>
        </div>
        <div>
          <label className="label" htmlFor="t-sl">Stop loss</label>
          <input id="t-sl" className="input border-rose-300 dark:border-rose-900" type="number" step="0.05" value={stopLoss || ""} onChange={(e) => setStopLoss(Number(e.target.value))} />
          <div className="mt-1 text-[11px] text-rose-600">{risk > 0 ? `−${num((risk / entry) * 100)}%` : "must be below entry"}</div>
        </div>
        <div>
          <label className="label" htmlFor="t-tg">Target</label>
          <input id="t-tg" className="input border-emerald-300 dark:border-emerald-900" type="number" step="0.05" value={target || ""} onChange={(e) => setTarget(Number(e.target.value))} />
          <div className="mt-1 flex items-center gap-1 text-[11px]">
            <span className="text-emerald-600">+{num(((target - entry) / entry) * 100)}%</span>
            {risk > 0 && <button className="badge badge-slate" onClick={() => setTarget(round(entry + 2 * risk))}>Set 1:2</button>}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-4 gap-3">
        <div>
          <label className="label" htmlFor="t-risk" title="Rupees lost if the stop loss is hit. 0 = same capital per trade">Risk ₹ (0 = capital)</label>
          <input id="t-risk" className="input" type="number" step="500" min="0" value={riskBudget} onChange={(e) => { setRiskBudget(Number(e.target.value)); setQtyOverride(null); }} />
        </div>
        <div>
          <label className="label" htmlFor="t-cap">{riskBudget > 0 ? "Max position ₹" : "Capital per trade ₹"}</label>
          <input id="t-cap" className="input" type="number" step="10000" value={capital} onChange={(e) => { setCapital(Number(e.target.value)); setQtyOverride(null); }} />
        </div>
        <div>
          <label className="label" htmlFor="t-qty">Quantity</label>
          <input id="t-qty" className="input" type="number" value={qty || ""} onChange={(e) => setQtyOverride(Number(e.target.value))} />
          {qtyOverride != null && <button className="mt-1 text-[11px] text-emerald-600" onClick={() => setQtyOverride(null)}>{riskBudget > 0 ? "auto from risk" : "auto from capital"}</button>}
        </div>
        <div>
          <label className="label" htmlFor="t-date">Entry date</label>
          <input id="t-date" className="input" type="date" value={entryDate} onChange={(e) => setEntryDate(e.target.value)} />
        </div>
      </div>

      <div className="grid grid-cols-4 gap-2 rounded-xl bg-slate-50 p-3 text-center dark:bg-slate-800/50">
        <Mini label="Position value" value={inr(qty * entry)} />
        <Mini label="Risk (+ charges)" value={inr(Math.max(0, risk) * qty + (qty > 0 && stopLoss > 0 ? deliveryCharges(qty, entry, stopLoss).total : 0))} cls="text-rose-600" />
        <Mini label="Reward (− charges)" value={inr(Math.max(0, target - entry) * qty - (qty > 0 && target > 0 ? deliveryCharges(qty, entry, target).total : 0))} cls="text-emerald-600" />
        <Mini label="Risk : Reward" value={rr > 0 ? `1 : ${num(rr, 1)}` : "-"} />
      </div>

      <div>
        <label className="label" htmlFor="t-notes">Notes (optional)</label>
        <input id="t-notes" className="input" placeholder="Why this trade?" value={notes} onChange={(e) => setNotes(e.target.value)} />
      </div>

      <div className="flex justify-end gap-2 pt-1">
        <button className="btn-secondary" onClick={onClose}>Cancel</button>
        <button className="btn" disabled={!valid || saving} onClick={save}>{saving ? "Saving…" : `Buy ${qty || ""} ${symbol}`}</button>
      </div>
    </div>
  );
}

function Mini({ label, value, cls = "" }: { label: string; value: string; cls?: string }) {
  return (
    <div>
      <div className="text-[10px] tracking-wide text-slate-500 uppercase">{label}</div>
      <div className={`text-sm font-semibold tabular-nums ${cls}`}>{value}</div>
    </div>
  );
}

const round = (n: number) => Math.round(n * 20) / 20; // NSE tick size ₹0.05
