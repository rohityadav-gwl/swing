import { num } from "@/lib/format";

/** Visual position of the current price between stop loss and target, with the entry marked. */
export function RiskBar({ stop, entry, target, price }: { stop: number; entry: number; target: number; price: number }) {
  const span = target - stop || 1;
  const pos = (v: number) => Math.min(100, Math.max(0, ((v - stop) / span) * 100));
  const e = pos(entry), p = pos(price);
  const up = price >= entry;
  return (
    <div className="w-44" title={`SL ${num(stop)} · Entry ${num(entry)} · Target ${num(target)} · Now ${num(price)}`}>
      <div className="relative h-2 rounded-full bg-gradient-to-r from-rose-500/25 via-slate-300/30 to-emerald-500/25 dark:via-slate-600/30">
        <div className={`absolute top-0 h-2 rounded-full ${up ? "bg-emerald-500/70" : "bg-rose-500/70"}`} style={{ left: `${Math.min(e, p)}%`, width: `${Math.abs(p - e)}%` }} />
        <div className="absolute -top-0.5 h-3 w-0.5 rounded bg-slate-500" style={{ left: `${e}%` }} />
        <div className={`absolute -top-1 size-4 -translate-x-1/2 rounded-full border-2 border-white shadow dark:border-slate-900 ${up ? "bg-emerald-500" : "bg-rose-500"}`} style={{ left: `${p}%` }} />
      </div>
      <div className="mt-1 flex justify-between text-[10px] text-slate-400 tabular-nums">
        <span>{num(stop, 0)}</span>
        <span>{num(target, 0)}</span>
      </div>
    </div>
  );
}
