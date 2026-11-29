"use client";

import { useState } from "react";
import { EXEC_PARAMS } from "@/engine/execution";
import type { ParamDef } from "@/engine/types";
import { strategiesFor } from "@/strategies";
import { ParamFields } from "./ParamFields";
import { matchPreset, presetsFor } from "./presets";
import { Segmented } from "./ui/Segmented";
import type { RunConfig } from "./useRunConfig";

/** Strategy selector + rule presets + strategy params + engine params. `execKeys` limits which engine params are shown. */
export function StrategyPanel({ cfg, execKeys }: { cfg: RunConfig; execKeys?: string[] }) {
  const riskMode = cfg.exec.riskPerTrade > 0;
  // Restored when switching back to risk sizing, per market
  const [lastRiskBy, setLastRiskBy] = useState({ stock: 5000, crypto: 50 });
  const mkt = cfg.crypto ? "crypto" : "stock";
  const lastRisk = lastRiskBy[mkt];
  const strategies = strategiesFor(cfg.crypto);
  const cur = cfg.crypto ? "$" : "₹";
  const fmt = (n: number) => `${cur}${n.toLocaleString(cfg.crypto ? "en-US" : "en-IN")}`;
  const presets = presetsFor(cfg.crypto);
  const hidden = cfg.crypto ? CRYPTO_HIDDEN : STOCK_HIDDEN;
  const execDefs = (execKeys ? EXEC_PARAMS.filter((d) => execKeys.includes(d.key)) : EXEC_PARAMS)
    .filter((d) => !hidden.has(d.key) && (riskMode || d.key !== "riskPerTrade"))
    .map((d): ParamDef => {
      if (d.key === "riskPerTrade") return { ...d, label: `Risk per trade ${cur}`, min: 1 };
      if (d.key === "capitalPerTrade")
        return riskMode
          ? { ...d, label: cfg.crypto ? "Max margin per position $" : "Max capital per position ₹", hint: cfg.crypto ? "The most margin one position may use; with leverage it controls leverage × this in value" : "No single position may be worth more than this, so a very tight stop cannot create a huge position" }
          : { ...d, label: `Capital per trade ${cur}`, hint: "The same amount goes into every trade; quantity = capital ÷ entry price" };
      if (cfg.crypto && d.key === "maxCapital") return { ...d, label: "Account size $", step: 100, hint: "Your futures wallet. A signal is skipped if its margin would push the margin in open trades above this" };
      if (cfg.crypto && d.key === "marketSma") return { ...d, label: "Bitcoin trend filter SMA (0 = off)", hint: "Longs only when Bitcoin closes above this SMA, shorts only when below. Research: 50 works best" };
      if (cfg.crypto && d.key === "chargesPct") return { ...d, label: "Fees % (round trip)", hint: "Exchange taker fee 0.055% when you open + 0.055% when you close = 0.11%. Funding is added separately from real exchange history" };
      if (cfg.crypto && d.key === "cooldownBars") return { ...d, label: "Cooldown after a stop loss (candles)" };
      return d;
    });
  // Crypto: leverage and direction are the first decisions, so show them first.
  if (cfg.crypto) execDefs.sort((a, b) => Number(b.group === "Leverage & direction") - Number(a.group === "Leverage & direction"));
  const showSizing = execDefs.some((d) => d.key === "capitalPerTrade");
  const setMode = (risk: boolean) => {
    if (risk === riskMode) return;
    if (!risk) setLastRiskBy({ ...lastRiskBy, [mkt]: cfg.exec.riskPerTrade });
    cfg.setExec({ ...cfg.exec, riskPerTrade: risk ? lastRisk : 0 });
  };
  const preset = matchPreset(cfg.exec, presets);
  return (
    <div className="space-y-3">
      <div>
        <span className="label">Strategy{strategies.length > 1 ? ` (${strategies.length})` : ""}</span>
        <div className="grid grid-cols-2 gap-1.5" role="radiogroup" aria-label="Strategy">
          {strategies.map((s) => {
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
          options={presets.map((p) => ({ value: p.id, label: p.label, title: p.hint }))}
          value={preset}
          onChange={(id) => cfg.setExec({ ...cfg.exec, ...presets.find((p) => p.id === id)!.exec })}
        />
        <p className="mt-1 text-xs text-slate-400">{presets.find((p) => p.id === preset)?.hint ?? "Custom settings"}</p>
      </div>
      <ParamFields defs={cfg.strategy.params} value={cfg.params} onChange={cfg.setParams} collapsed={["Setup", "Risk", "Sideways filters", ...(cfg.crypto ? ["Re-entry protection"] : [])]} />
      {showSizing && (
        <div>
          <span className="label">Position sizing</span>
          <Segmented
            size="xs"
            options={[
              { value: "capital", label: "Same capital per trade", title: `Put the same ${cur} amount into every trade` },
              { value: "risk", label: "Same risk per trade", title: `Lose about the same ${cur} amount on every stop loss` },
            ]}
            value={riskMode ? "risk" : "capital"}
            onChange={(v) => setMode(v === "risk")}
          />
          <p className="mt-1 text-xs text-slate-400">
            {riskMode
              ? `Quantity = ${fmt(cfg.exec.riskPerTrade)} ÷ (entry − stop loss). Every stop loss costs about the same.`
              : `Quantity = ${fmt(cfg.exec.capitalPerTrade)}${cfg.crypto && cfg.exec.leverage > 1 ? ` × ${cfg.exec.leverage}` : ""} ÷ entry price. Loss per stop depends on the stop distance.`}
          </p>
        </div>
      )}
      <ParamFields defs={execDefs} value={cfg.exec} onChange={cfg.setExec} collapsed={["Protection"]} />
      {(execDefs.some((d) => d.key === "bookPct") || (!cfg.crypto && !execKeys)) && <ExitSummary exec={cfg.exec} rr={cfg.params.rr} sides={!cfg.crypto || cfg.exec.direction === 1 ? "long" : cfg.exec.direction === -1 ? "short" : "both"} />}
      {cfg.crypto && execDefs.some((d) => d.key === "leverage") && <LeverageNote leverage={cfg.exec.leverage} mmr={cfg.exec.maintenanceMarginPct} />}
    </div>
  );
}

/** Fields that make no sense in a market are hidden there (still sent with their preset values). */
// Stocks always sell everything at the target: "half + trail" lost to it in all stock tests with limited capital
// (docs/research-exits.md), so the trailing exit is not offered for stocks.
const STOCK_HIDDEN = new Set(["direction", "leverage", "maintenanceMarginPct", "qtyStep", "bookPct", "lockR", "trailAtr", "trailEma"]);
const CRYPTO_HIDDEN = new Set(["stockSma", "maintenanceMarginPct", "qtyStep"]);

function LeverageNote({ leverage, mmr }: { leverage: number; mmr: number }) {
  const liq = leverage > 1 ? 100 / leverage - mmr : null;
  return (
    <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs leading-relaxed text-amber-800 dark:bg-amber-950/40 dark:text-amber-300">
      {liq == null
        ? "No leverage: you pay the full position value and can't be liquidated."
        : `At ${leverage}× you are liquidated if price moves about ${liq.toFixed(1)}% against you. Setups whose stop loss is further than that are skipped. Your loss on a normal stop is still the risk per trade.`}
    </p>
  );
}

/** One plain-English sentence describing exactly how a trade will be closed with the current settings. */
function ExitSummary({ exec, rr, sides }: { exec: Record<string, number>; rr?: number; sides: "long" | "short" | "both" }) {
  const target = `the 1:${rr ?? 2} target`;
  const below = sides === "short" ? "above" : sides === "both" ? "below (above for a short)" : "below";
  const best = sides === "short" ? "a rise of" : sides === "both" ? "a move against the trade of" : "a fall of";
  const from = sides === "short" ? "lowest" : sides === "both" ? "best" : "highest";
  const timeExit = exec.maxHoldDays > 0 ? ` or after ${exec.maxHoldDays} days` : "";
  let text: string;
  let warn = false;
  if (exec.bookPct >= 100) {
    text = `Each trade closes completely at ${target}${timeExit ? ", at the stop loss" : " or at the stop loss"}${timeExit}, whichever comes first.`;
  } else {
    const part = exec.bookPct > 0 ? `${exec.bookPct}% is sold at ${target}` : `nothing is sold at ${target}`;
    const stop = exec.lockR > 0 ? `entry + ${exec.lockR}R (locks in profit)` : "your entry price (breakeven, it can no longer lose)";
    const trails = [
      exec.trailEma > 0 ? `the first daily close ${below} the ${exec.trailEma}-day EMA` : "",
      exec.trailAtr > 0 ? `${best} ${exec.trailAtr} ATR from the ${from} price` : "",
    ].filter(Boolean);
    text = `${part[0].toUpperCase()}${part.slice(1)}; the stop for the rest moves to ${stop}. The rest is closed on ${trails.length ? trails.join(" or ") : "that stop only"}${timeExit}.`;
    warn = trails.length === 0 && !(exec.maxHoldDays > 0);
  }
  return (
    <div className="rounded-lg bg-slate-50 px-3 py-2 text-xs leading-relaxed text-slate-600 dark:bg-slate-800/60 dark:text-slate-300">
      <b className="text-slate-700 dark:text-slate-200">Exit: </b>{text}
      {warn && <span className="mt-1 block text-amber-600">No trailing rule is set, so the rest stays open until price comes back to the stop. Set an EMA or ATR trail.</span>}
    </div>
  );
}
