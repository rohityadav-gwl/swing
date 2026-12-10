"use client";

import { Segmented } from "./ui/Segmented";
import { BROKERAGE_CHOICES, SLIPPAGE_CHOICES, slipText, type CostSettings, type SlippageUnit } from "@/engine/option-costs";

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
  const slip = momentum ? costs.momentumSlippage : costs.spreadSlippage;
  const unit = momentum ? costs.momentumSlippageUnit : costs.spreadSlippageUnit;
  const set = (v: number, u: SlippageUnit) =>
    onChange(momentum ? { ...costs, momentumSlippage: v, momentumSlippageUnit: u } : { ...costs, spreadSlippage: v, spreadSlippageUnit: u });
  return (
    <section className="card flex flex-wrap items-end gap-4">
      <div>
        <div className="label">Brokerage per order</div>
        <Segmented size="xs" options={BROKERAGE_CHOICES.map((b) => ({ value: b, label: `₹${b}` }))} value={costs.brokeragePerOrder}
          onChange={(b) => onChange({ ...costs, brokeragePerOrder: b })} />
      </div>
      <div>
        <div className="label flex items-center gap-3">
          <span>Slippage per order</span>
          {(["pct", "pts"] as const).map((u) => (
            <label key={u} className="flex cursor-pointer items-center gap-1 font-normal normal-case">
              <input type="radio" name={`slippage-unit-${strategy}`} checked={unit === u} onChange={() => set(slip, u)} />
              {u === "pct" ? "% of the price" : "Points (₹)"}
            </label>
          ))}
        </div>
        <Segmented size="xs" options={SLIPPAGE_CHOICES.map((v) => ({ value: v, label: slipText(v, unit) }))} value={slip}
          onChange={(v) => set(v, unit)} />
      </div>
      <p className="max-w-sm text-xs text-slate-400">
        Applied to every trade, past ones too. STT, exchange, SEBI, stamp and GST are always included. Saved for both tabs and the Telegram alerts.
      </p>
    </section>
  );
}
