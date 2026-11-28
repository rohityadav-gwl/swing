"use client";

import { useState } from "react";
import { EXEC_PARAMS } from "@/engine/execution";
import type { ParamDef } from "@/engine/types";
import { STRATEGIES } from "@/strategies";
import { ParamFields } from "./ParamFields";
import { matchPreset, RULE_PRESETS } from "./presets";
import { Segmented } from "./ui/Segmented";
import type { RunConfig } from "./useRunConfig";

/** Strategy selector + rule presets + strategy params + engine params. `execKeys` limits which engine params are shown. */
export function StrategyPanel({ cfg, execKeys }: { cfg: RunConfig; execKeys?: string[] }) {
  const riskMode = cfg.exec.riskPerTrade > 0;
  const [lastRisk, setLastRisk] = useState(5000); // restored when switching back to risk sizing
  const execDefs = (execKeys ? EXEC_PARAMS.filter((d) => execKeys.includes(d.key)) : EXEC_PARAMS)
    .filter((d) => riskMode || d.key !== "riskPerTrade")
    .map((d): ParamDef => {
      if (d.key === "riskPerTrade") return { ...d, label: "Risk per trade ₹", min: 1 };
      if (d.key === "capitalPerTrade")
        return riskMode
          ? { ...d, label: "Max capital per position ₹", hint: "No single position may be worth more than this, so a very tight stop cannot create a huge position" }
          : { ...d, label: "Capital per trade ₹", hint: "The same amount goes into every trade; quantity = capital ÷ entry price" };
      return d;
    });
  const showSizing = execDefs.some((d) => d.key === "capitalPerTrade");
  const setMode = (risk: boolean) => {
    if (risk === riskMode) return;
    if (!risk) setLastRisk(cfg.exec.riskPerTrade);
    cfg.setExec({ ...cfg.exec, riskPerTrade: risk ? lastRisk : 0 });
  };
  const preset = matchPreset(cfg.exec);
  return (
    <div className="space-y-3">
      <div>
        <span className="label">Strategy ({STRATEGIES.length})</span>
        <div className="grid grid-cols-2 gap-1.5" role="radiogroup" aria-label="Strategy">
          {STRATEGIES.map((s) => {
            const on = s.id === cfg.strategy.id;
            return (
              <button
                key={s.id}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => cfg.setStrategy(s.id)}
                className={`rounded-lg border px-2.5 py-2 text-left text-xs leading-snug font-medium transition-colors ${
                  on
                    ? "border-emerald-600 bg-emerald-600 text-white"
                    : "border-slate-300 text-slate-600 hover:border-emerald-500 dark:border-slate-700 dark:text-slate-300"
                }`}
              >
                {s.name}
              </button>
            );
          })}
        </div>
        <p className="mt-1.5 text-xs leading-relaxed text-slate-500">{cfg.strategy.describe(cfg.params)}</p>
      </div>
      <div>
        <label className="label">Rule preset</label>
        <Segmented
          size="xs"
          options={RULE_PRESETS.map((p) => ({ value: p.id, label: p.label, title: p.hint }))}
          value={preset}
          onChange={(id) => cfg.setExec({ ...cfg.exec, ...RULE_PRESETS.find((p) => p.id === id)!.exec })}
        />
        <p className="mt-1 text-xs text-slate-400">{RULE_PRESETS.find((p) => p.id === preset)?.hint ?? "Custom settings"}</p>
      </div>
      <ParamFields defs={cfg.strategy.params} value={cfg.params} onChange={cfg.setParams} collapsed={["Setup", "Risk", "Sideways filters"]} />
      {showSizing && (
        <div>
          <span className="label">Position sizing</span>
          <Segmented
            size="xs"
            options={[
              { value: "capital", label: "Same capital per trade", title: "Put the same ₹ amount into every trade" },
              { value: "risk", label: "Same risk per trade", title: "Lose about the same ₹ amount on every stop loss" },
            ]}
            value={riskMode ? "risk" : "capital"}
            onChange={(v) => setMode(v === "risk")}
          />
          <p className="mt-1 text-xs text-slate-400">
            {riskMode
              ? `Quantity = ₹${cfg.exec.riskPerTrade.toLocaleString("en-IN")} ÷ (entry − stop loss). Every stop loss costs about the same.`
              : `Quantity = ₹${cfg.exec.capitalPerTrade.toLocaleString("en-IN")} ÷ entry price. Loss per stop depends on the stop distance.`}
          </p>
        </div>
      )}
      <ParamFields defs={execDefs} value={cfg.exec} onChange={cfg.setExec} collapsed={["Protection", "Exit after target"]} />
    </div>
  );
}
