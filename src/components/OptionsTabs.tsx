"use client";

import { useState } from "react";
import { OptionsPaper } from "./OptionsPaper";
import { OptionsSpread } from "./OptionsSpread";
import { OiTrap } from "./OiTrap";
import { Segmented } from "./ui/Segmented";
import { useApi } from "./ui/useApi";
import { DEFAULT_COSTS, type CostSettings } from "@/engine/option-costs";

/** The Options page: one tab per paper-traded options strategy. */
export function OptionsTabs() {
  const [tab, setTab] = useState<"momentum" | "spread" | "oi-trap">("momentum");
  // Brokerage and slippage, shared by the tabs and saved on the server (the Telegram alerts use them too).
  const saved = useApi<{ costs: CostSettings }>("/api/options/costs");
  const [chosen, setChosen] = useState<CostSettings | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const costs = chosen ?? saved.data?.costs ?? (saved.error ? DEFAULT_COSTS : null);

  function changeCosts(c: CostSettings) {
    setChosen(c);
    setSaveError(null);
    fetch("/api/options/costs", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(c) })
      .then(async (r) => (r.ok ? undefined : setSaveError((await r.json().catch(() => null))?.error ?? `HTTP ${r.status}`)))
      .catch((e: Error) => setSaveError(e.message));
  }

  const costProps = costs ? { costs, onCostsChange: changeCosts } : null;
  return (
    <div className="space-y-4">
      <Segmented
        options={[
          { value: "momentum", label: "Momentum buying (9:20 AM)" },
          { value: "spread", label: "Overnight spread · hedged selling (3:25 PM)" },
          { value: "oi-trap", label: "OI trap · F&O stocks" },
        ]}
        value={tab}
        onChange={setTab}
      />
      {saveError && <div className="card text-sm text-rose-600">Cost setting not saved (shown here only): {saveError}</div>}
      {tab === "oi-trap" ? <OiTrap />
        : !costProps ? <div className="card h-40 animate-pulse" />
        : tab === "momentum" ? <OptionsPaper {...costProps} /> : <OptionsSpread {...costProps} />}
    </div>
  );
}
