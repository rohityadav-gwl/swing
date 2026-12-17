"use client";

import Link from "next/link";
import { useState } from "react";
import { EquityChart } from "./EquityChart";
import { Stat } from "./OptionsPaper";
import { useApi } from "./ui/useApi";
import { chartHref, planQuery } from "@/lib/chart-link";
import { money, num, pnlClass, type Currency } from "@/lib/format";
import type { AccountView } from "@/lib/paper";
import { openView, PAPER_ACCOUNTS, soldLegs, type StoredPaper } from "@/lib/paper-trading";

interface Data {
  dbEnabled: boolean;
  paperStart: string;
  today: string;
  accounts: AccountView[];
}

const day = (d: string | null) => (d ? new Date(`${d}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "2-digit", timeZone: "UTC" }) : "—");
const pct = (n: number) => `${n >= 0 ? "+" : "−"}${num(Math.abs(n), 2)}%`;

const REASON: Record<string, { label: string; cls: string }> = {
  target: { label: "Target", cls: "badge-green" },
  "gap-target": { label: "Target (gap)", cls: "badge-green" },
  trail: { label: "Half at target, rest trailed", cls: "badge-green" },
  stop: { label: "Stop loss", cls: "badge-red" },
  "gap-stop": { label: "Stop loss (gap)", cls: "badge-red" },
  time: { label: "Time exit", cls: "badge-slate" },
  liquidated: { label: "Liquidated", cls: "badge-red" },
};

/** The automatic paper accounts: one per swing strategy, each with its own money, filled by the evening job. */
export function PaperTrading() {
  const { data, error } = useApi<Data>("/api/paper", { refreshMs: 300_000 });
  const [pick, setPick] = useState<string | null>(null);

  if (error && !data) return <div className="card text-sm text-rose-600">{error}</div>;
  if (!data) return <div className="card h-40 animate-pulse" />;
  if (!data.dbEnabled) return <div className="card text-sm text-slate-500">Paper trading needs Postgres. Set DATABASE_URL (see README).</div>;

  const acc = data.accounts.find((a) => a.id === pick) ?? data.accounts[0];
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-lg font-semibold">Paper trading · swing strategies</h1>
        <p className="text-sm text-slate-500">
          Every strategy trades its own paper account from {day(data.paperStart)}, with your rules: SMA bounce on NIFTY 50 and 52-week high on NIFTY 500 with ₹5L each
          (₹5,000 risk per trade, at most ₹1L per stock, new buys only while NIFTY is above its 50-SMA), crypto with $1,000.
          Each evening after the close the backtest engine replays the strategy since go-live with that money: entry at the signal day&apos;s close, its stop loss,
          target and exits, charges included. Separate from your trade journal. Paper only: no real orders.
        </p>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        {data.accounts.map((a) => (
          <button
            key={a.id}
            onClick={() => setPick(a.id)}
            className={`card text-left transition-colors ${a.id === acc.id ? "ring-2 ring-emerald-500" : "hover:bg-slate-50 dark:hover:bg-slate-800/40"}`}
          >
            <div className="text-sm font-semibold">{a.label}</div>
            <div className="text-xs text-slate-500">{a.indexName} · {money(a.capital, a.currency)}</div>
            <div className="mt-2 text-lg font-semibold tabular-nums">{money(a.summary.equity, a.currency)}</div>
            <div className={`text-sm tabular-nums ${pnlClass(a.summary.netPnl)}`}>{money(a.summary.netPnl, a.currency)} ({pct(a.summary.returnPct)})</div>
            <div className="text-xs text-slate-400">{a.summary.open} open · {a.summary.closed} closed</div>
          </button>
        ))}
      </div>

      <Account a={acc} />
    </div>
  );
}

function Account({ a }: { a: AccountView }) {
  const s = a.summary;
  const cur: Currency = a.currency;
  const m = (n: number, d?: number) => money(n, cur, d);
  const px = (n: number | null) => (n == null ? "—" : money(n, cur, n < 10 ? 4 : 2));
  const q = (n: number) => num(n, a.market === "crypto" ? 4 : 0);
  const def = PAPER_ACCOUNTS.find((p) => p.id === a.id)!;
  const chartQ = planQuery(def.plan);
  const open = a.rows.filter((r) => r.status === "open");
  const closed = a.rows.filter((r) => r.status === "closed").sort((x, y) => (y.exitDate ?? "").localeCompare(x.exitDate ?? ""));
  const crypto = a.market === "crypto";
  const missing = (r: StoredPaper) => r.missingSince && <span className="badge badge-amber ml-1" title="The latest replay no longer has this trade (data revised). Kept as recorded.">not in replay</span>;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-8">
        <Stat label="Capital" value={m(s.capital)} sub="never pooled" />
        <Stat label="Cash" value={m(s.cash)} sub="not in open trades" />
        <Stat label="Equity" value={m(s.equity)} sub="open trades at last close" />
        <Stat label="Net P&L" value={m(s.netPnl)} cls={pnlClass(s.netPnl)} sub="after charges" />
        <Stat label="Return" value={pct(s.returnPct)} cls={pnlClass(s.returnPct)} sub="on capital" />
        <Stat label="Booked / open" value={`${m(s.realised)} / ${m(s.unrealised)}`} />
        <Stat label="Win rate" value={s.closed ? `${num(s.winRate, 0)}%` : "—"} sub={`${s.wins} of ${s.closed} closed`} />
        <Stat label="In open trades" value={m(s.locked)} sub={`${s.open} position${s.open === 1 ? "" : "s"}${a.leverage > 1 ? ` · margin at ${a.leverage}×` : ""}`} />
      </div>

      <div className="card">
        <h3 className="mb-2 text-sm font-semibold">Net P&amp;L (booked by sale date; the last point includes open trades)</h3>
        {s.curve.length > 1 ? <EquityChart data={s.curve} height={220} /> : <p className="text-sm text-slate-500">The chart starts after the first sale.</p>}
      </div>

      <section className="card min-w-0">
        <h2 className="card-title mb-3">Open positions</h2>
        {open.length ? (
          <div className="overflow-x-auto">
            <table className="tbl">
              <thead>
                <tr><th>Symbol</th>{crypto && <th>Side</th>}<th>Bought</th><th>Entry</th><th>Qty</th><th>Stop loss</th><th>Target</th><th>Last close</th><th>Value</th><th>Booked</th><th>Unrealised</th></tr>
              </thead>
              <tbody>
                {open.map((r) => {
                  const v = openView(def, r);
                  const partial = soldLegs(r.legs).length > 0;
                  const stop = soldLegs(r.legs).at(-1)?.newStop;
                  return (
                    <tr key={r.id}>
                      <td><Link className="font-medium text-emerald-600 hover:underline" href={chartHref(r.symbol, { query: chartQ, focus: r.entryDate })}>{r.symbol}</Link>{r.company !== r.symbol && <span className="ml-1 text-xs text-slate-400">{r.company}</span>}{missing(r)}</td>
                      {crypto && <td>{r.side === "short" ? "Short" : "Long"}</td>}
                      <td>{day(r.entryDate)}</td>
                      <td>{px(r.entryPrice)}</td>
                      <td>{partial ? `${q(v.qty)} of ${q(r.qty)}` : q(r.qty)}</td>
                      <td>{px(r.stopLoss)}{stop != null && <div className="text-[11px] text-slate-400">rest: {px(stop)}</div>}</td>
                      <td>{px(r.target)}</td>
                      <td>{px(r.lastPrice)} <span className="text-xs text-slate-400">{day(r.lastDate)}</span></td>
                      <td>{m(r.lastPrice * v.qty)}</td>
                      <td className={pnlClass(v.realised)}>{partial ? m(v.realised) : "—"}</td>
                      <td className={`font-medium ${pnlClass(v.unrealised)}`}>{m(v.unrealised)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : <p className="text-sm text-slate-500">No open positions.</p>}
      </section>

      <section className="card min-w-0">
        <h2 className="card-title mb-3">Closed trades</h2>
        {closed.length ? (
          <div className="max-h-[640px] overflow-auto">
            <table className="tbl">
              <thead>
                <tr><th>Symbol</th>{crypto && <th>Side</th>}<th>Bought</th><th>Entry</th><th>Qty</th><th>Stop loss</th><th>Target</th><th>Closed</th><th>Avg exit</th><th>Result</th><th>Net P&amp;L</th><th>Return</th><th>R</th></tr>
              </thead>
              <tbody>
                {closed.map((r) => {
                  const reason = REASON[r.exitReason ?? ""] ?? { label: r.exitReason ?? "—", cls: "badge-slate" };
                  const risk = Math.abs(r.entryPrice - r.stopLoss) * r.qty;
                  return (
                    <tr key={r.id}>
                      <td><Link className="font-medium text-emerald-600 hover:underline" href={chartHref(r.symbol, { query: chartQ, focus: r.entryDate })}>{r.symbol}</Link>{missing(r)}</td>
                      {crypto && <td>{r.side === "short" ? "Short" : "Long"}</td>}
                      <td>{day(r.entryDate)}</td>
                      <td>{px(r.entryPrice)}</td>
                      <td>{q(r.qty)}</td>
                      <td>{px(r.stopLoss)}</td>
                      <td>{px(r.target)}</td>
                      <td>{day(r.exitDate)}</td>
                      <td>{px(r.exitPrice)}</td>
                      <td><span className={`badge ${reason.cls}`}>{reason.label}</span></td>
                      <td className={`font-medium ${pnlClass(r.pnl)}`}>{m(r.pnl)}</td>
                      <td className={pnlClass(r.pnl)}>{pct((r.pnl / (r.entryPrice * r.qty)) * 100)}</td>
                      <td className={pnlClass(r.pnl)}>{risk ? num(r.pnl / risk, 2) : "—"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : <p className="text-sm text-slate-500">No closed trades yet.</p>}
        <p className="mt-2 text-xs text-slate-400">Charges {num(a.chargesPct, 2)}% round trip{crypto ? ", funding included" : ""}. Rows are rebuilt from the replay each evening.</p>
      </section>
    </div>
  );
}
