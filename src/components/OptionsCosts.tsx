"use client";

import { Segmented } from "./ui/Segmented";
import { BROKERAGE_CHOICES, SLIPPAGE_CHOICES, type CostSettings } from "@/engine/option-costs";

/**
 * Brokerage and slippage for the options paper trades. Shared by the Options tabs and saved for the Telegram
 * alerts; every trade's net P&L, past ones included, is shown at these settings.
 */
export function OptionsCosts({ costs, onChange, strategy }: {
  costs: CostSettings;
  onChange: (c: CostSettings) => void;
  strategy: "momentum" | "spread";
}) {
  const momentum = strategy === "momentum";
  const slip = momentum ? costs.momentumSlippagePct : costs.spreadSlippagePts;
  return (
    <section className="card flex flex-wrap items-end gap-4">
      <div>
        <div className="label">Brokerage per order</div>
        <Segmented size="xs" options={BROKERAGE_CHOICES.map((b) => ({ value: b, label: `₹${b}` }))} value={costs.brokeragePerOrder}
          onChange={(b) => onChange({ ...costs, brokeragePerOrder: b })} />
      </div>
      <div>
        <div className="label">Slippage per order ({momentum ? "% of the price" : "points"})</div>
        <Segmented size="xs" options={SLIPPAGE_CHOICES.map((v) => ({ value: v, label: momentum ? `${v}%` : String(v) }))} value={slip}
          onChange={(v) => onChange(momentum ? { ...costs, momentumSlippagePct: v } : { ...costs, spreadSlippagePts: v })} />
      </div>
      <p className="max-w-sm text-xs text-slate-400">
        Applied to every trade, past ones too. STT, exchange, SEBI, stamp and GST are always included. Saved for both tabs and the Telegram alerts.
      </p>
    </section>
  );
}
