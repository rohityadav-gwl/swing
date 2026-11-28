"use client";

import { Bell, Trophy, Wallet, Activity, TrendingUp, Layers } from "lucide-react";
import { inr, num, pnlClass } from "@/lib/format";
import type { PositionView } from "./types";

export function KpiRow({ positions }: { positions?: PositionView[] }) {
  const open = positions?.filter((p) => p.status === "open") ?? [];
  const closed = positions?.filter((p) => p.status === "closed") ?? [];
  const deployed = open.reduce((a, p) => a + p.entryPrice * p.qty, 0);
  const unreal = open.reduce((a, p) => a + p.pnl, 0);
  const realized = closed.reduce((a, p) => a + p.pnl, 0);
  const wins = closed.filter((p) => p.pnl > 0).length;
  const today = open.reduce((a, p) => a + (p.quote ? p.quote.change * p.qty : 0), 0);
  const alerts = open.filter((p) => p.alert).length;

  const items = [
    { label: "Open trades", value: String(open.length), icon: Layers },
    { label: "Capital deployed", value: inr(deployed), icon: Wallet },
    { label: "Unrealized P&L", value: inr(unreal), cls: pnlClass(unreal), sub: deployed ? `${num((unreal / deployed) * 100)}%` : undefined, icon: TrendingUp },
    { label: "Today's change", value: inr(today), cls: pnlClass(today), icon: Activity },
    { label: "Realized P&L", value: inr(realized), cls: pnlClass(realized), sub: closed.length ? `${wins}/${closed.length} wins (${num((wins / closed.length) * 100, 0)}%)` : "no closed trades", icon: Trophy },
    { label: "Alerts", value: String(alerts), cls: alerts ? "text-amber-600" : "", sub: alerts ? "SL / target hit: review" : "all clear", icon: Bell },
  ];
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
      {items.map(({ label, value, cls, sub, icon: Icon }) => (
        <div key={label} className="card py-3">
          <div className="flex items-center justify-between text-xs text-slate-500">{label}<Icon className="size-3.5 opacity-60" /></div>
          {positions ? (
            <>
              <div className={`mt-1 text-lg font-semibold tabular-nums ${cls ?? ""}`}>{value}</div>
              {sub && <div className="text-[11px] text-slate-400">{sub}</div>}
            </>
          ) : <div className="mt-2 h-6 animate-pulse rounded bg-slate-100 dark:bg-slate-800" />}
        </div>
      ))}
    </div>
  );
}
