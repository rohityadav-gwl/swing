"use client";

import { Bitcoin, IndianRupee } from "lucide-react";
import type { Universe } from "./UniversePicker";

export type Market = "stock" | "crypto";

/** Switching back to stocks resets to the default strategy (SMA bounce), whose list is NIFTY 50. */
export const STOCK_UNIVERSE: Universe = { index: "NIFTY50", sectors: [] };
export const CRYPTO_UNIVERSE: Universe = { index: "CRYPTO", sectors: [] };
export const marketOf = (u: Universe): Market => (u.index === "CRYPTO" ? "crypto" : "stock");
export const universeFor = (m: Market) => (m === "crypto" ? CRYPTO_UNIVERSE : STOCK_UNIVERSE);

/** Top-level choice between Indian stocks (₹) and crypto ($). Everything below adapts to it. */
export function MarketSwitch({ value, onChange }: { value: Market; onChange: (m: Market) => void }) {
  const opts: { v: Market; icon: React.ReactNode; title: string; sub: string }[] = [
    { v: "stock", icon: <IndianRupee className="size-4" />, title: "Indian stocks", sub: "NSE · ₹ · long only" },
    { v: "crypto", icon: <Bitcoin className="size-4" />, title: "Crypto", sub: "BTC · ETH · Gold · $ · leverage" },
  ];
  return (
    <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Market">
      {opts.map((o) => {
        const on = o.v === value;
        return (
          <button
            key={o.v}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => onChange(o.v)}
            className={`rounded-xl border-2 px-3 py-2 text-left transition-colors ${
              on
                ? "border-emerald-600 bg-emerald-50 dark:bg-emerald-950/40"
                : "border-slate-200 hover:border-emerald-400 dark:border-slate-700"
            }`}
          >
            <span className={`flex items-center gap-1.5 text-sm font-semibold ${on ? "text-emerald-700 dark:text-emerald-400" : ""}`}>{o.icon}{o.title}</span>
            <span className="block text-xs text-slate-500">{o.sub}</span>
          </button>
        );
      })}
    </div>
  );
}
