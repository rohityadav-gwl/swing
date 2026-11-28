"use client";

import type { Trade, TradeLeg } from "@/engine/execution";
import { pnlClass } from "@/lib/format";

/** Plain-English label for why part of a position was closed. `short` flips above/below. */
function legText(l: TradeLeg, short: boolean, fmt: (n: number) => string): string {
  const above = short ? "above" : "below";
  switch (l.why) {
    case "target": return "Target hit: booked this part at the 1:2 target";
    case "gap-target": return "Opened past the target (gap): booked at the open";
    case "stop": return "Stop loss hit";
    case "gap-stop": return "Opened past the stop loss (gap): exited at the open";
    case "breakeven-stop": return "Price came back to the moved stop (your entry price): rest closed at breakeven";
    case "trail-ema": return `Trail exit: the daily candle closed ${above} the 20-EMA${l.ema != null ? ` (EMA ${fmt(l.ema)})` : ""}, so the rest was closed at that close`;
    case "trail-atr": return "Trail exit: price fell back to the ATR trailing stop";
    case "time": return "Max holding days reached: closed at the close";
    case "liquidated": return "Liquidated: price gapped through the liquidation level";
    case "open": return "Still open: valued at the latest close";
  }
}

/**
 * Step-by-step story of one trade: entry, each partial exit, stop moves, final exit, and the P&L of each part.
 * Answers "when did it book, how did it trail, and where did it finally exit?".
 */
export function TradeSteps({ t, px, qty, money }: { t: Trade; px: (n: number) => string; qty: (n: number) => string; money: (n: number) => string }) {
  const short = t.side === "short";
  const legs = t.legs ?? [];
  const sign = short ? -1 : 1;
  const risk = Math.abs(t.entry - t.stopLoss);
  return (
    <ol className="relative space-y-2 border-l-2 border-slate-200 pl-4 text-xs dark:border-slate-700">
      <li className="relative">
        <Dot cls="bg-sky-500" />
        <b>{t.entryDate}</b> · {short ? "Sold short" : "Bought"} {qty(t.qty)} at <b>{px(t.entry)}</b>.
        <span className="text-slate-500"> Stop loss {px(t.stopLoss)} ({money(risk * t.qty)} at risk), target {px(t.target)} (1:2).</span>
      </li>
      {legs.map((l, k) => {
        const gross = (l.price - t.entry) * l.qty * sign;
        const r = risk > 0 ? ((l.price - t.entry) * sign) / risk : 0;
        const good = l.why === "target" || l.why === "gap-target";
        return (
          <li key={k} className="relative">
            <Dot cls={good ? "bg-emerald-500" : l.why.includes("stop") || l.why === "liquidated" ? "bg-rose-500" : "bg-amber-500"} />
            <b>{l.date}</b> · {legText(l, short, px)}.{" "}
            <span>
              {short ? "Bought back" : "Sold"} {qty(l.qty)}{legs.length > 1 ? ` (${Math.round((l.qty / t.qty) * 100)}%)` : ""} at <b>{px(l.price)}</b>{" "}
              → <span className={pnlClass(gross)}>{money(gross)} ({r >= 0 ? "+" : ""}{r.toFixed(2)}R)</span>
            </span>
            {l.newStop != null && legs.length > 1 && k < legs.length - 1 && (
              <div className="mt-0.5 text-slate-500">
                Stop for the remaining {qty(t.qty - l.qty)} moved to <b>{px(l.newStop)}</b> (your entry, so the rest can no longer lose).
                From now on the rest is held until a daily close {short ? "above" : "below"} the 20-day EMA.
              </div>
            )}
          </li>
        );
      })}
      <li className="relative">
        <Dot cls="bg-slate-400" />
        <span className="text-slate-500">Result after fees{t.funding ? " and funding" : ""}: </span>
        <b className={pnlClass(t.pnl)}>{money(t.pnl)} ({t.r >= 0 ? "+" : ""}{t.r.toFixed(2)}R)</b>
        <span className="text-slate-500"> · held {t.bars} days{t.funding ? ` · funding ${t.funding >= 0 ? "paid" : "received"} ${money(Math.abs(t.funding))}` : ""}</span>
      </li>
    </ol>
  );
}

const Dot = ({ cls }: { cls: string }) => <span className={`absolute -left-[21px] top-1 size-2 rounded-full ${cls}`} />;
