import type { ReactNode } from "react";
import { inr, pnlClass } from "@/lib/format";

/** One running trade as a stacked card: for phones, where the wide table does not fit. */
export function OpenCard({ title, badge, pnl, pnlSub, fields }: {
  title: ReactNode;
  badge?: ReactNode;
  /** Unrealised P&L; null when there is no price yet */
  pnl?: number | null;
  pnlSub?: string;
  fields: [string, ReactNode][];
}) {
  return (
    <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-800">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="font-medium break-words">{title}</div>
          {badge && <div className="mt-1">{badge}</div>}
        </div>
        {pnl !== undefined && (
          <div className="shrink-0 text-right">
            <div className={`font-semibold tabular-nums ${pnlClass(pnl ?? 0)}`}>{pnl == null ? "—" : inr(pnl)}</div>
            {pnlSub && <div className="text-[11px] text-slate-400">{pnlSub}</div>}
          </div>
        )}
      </div>
      <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
        {fields.map(([k, v]) => (
          <div key={k} className="min-w-0">
            <dt className="text-slate-500">{k}</dt>
            <dd className="tabular-nums break-words">{v}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/** "Unrealised ₹X after charges (gross ₹Y)" line above a running-trades list. */
export function UnrealisedLine({ net, gross, count }: { net: number; gross: number; count: number }) {
  return (
    <p className="mb-3 text-sm">
      <span className="text-slate-500">Unrealised P&amp;L ({count} open, if sold at the last price): </span>
      <span className={`font-semibold tabular-nums ${pnlClass(net)}`}>{inr(net)}</span>
      <span className="text-xs text-slate-400"> after charges · gross {inr(gross)}</span>
    </p>
  );
}
