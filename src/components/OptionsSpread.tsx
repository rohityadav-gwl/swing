"use client";

import { Fragment, useMemo, useState } from "react";
import { ChevronRight } from "lucide-react";
import { EquityChart } from "./EquityChart";
import { OptionsCosts } from "./OptionsCosts";
import { GroupTable, Stat } from "./OptionsPaper";
import { useApi } from "./ui/useApi";
import { spreadPnl } from "@/engine/options-spread";
import { ratesFor, repriceSpread, slipText, type CostSettings } from "@/engine/option-costs";
import { inr, num, pnlClass } from "@/lib/format";
import { spreadGross, spreadStats } from "@/lib/spread-stats";

interface Row {
  id: number;
  tradeDate: string;
  direction: "up" | "down" | null;
  side: "CE" | "PE" | null;
  expiry: string | null;
  prevClose: number | null;
  spot: number | null;
  sellStrike: number | null;
  buyStrike: number | null;
  status: "open" | "closed" | "skipped";
  note: string | null;
  qty: number;
  sellEntry: number | null;
  buyEntry: number | null;
  exitDate: string | null;
  /** NIFTY at the 9:20 AM exit */
  exitSpot: number | null;
  exitTime: string | null;
  sellExit: number | null;
  buyExit: number | null;
  pnl: number | null;
}

interface Data {
  dbEnabled: boolean;
  rows: Row[];
  today: string;
  rules: { entryAt: string; exitAt: string; hedgeWidth: number; qty: number; slippagePts: number };
  rates: { brokeragePerOrder: number };
}

const rs = (n: number | null | undefined) => (n == null ? "—" : inr(n, 2));
const day = (d: string | null) => (d ? new Date(`${d}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "2-digit", timeZone: "UTC" }) : "—");
const month = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString("en-IN", { month: "short", year: "numeric", timeZone: "UTC" });
const legs = (r: Row) => (r.sellStrike == null ? "—" : `Sell ${r.sellStrike} ${r.side} / buy ${r.buyStrike} ${r.side}`);
const credit = (r: Row) => (r.sellEntry == null || r.buyEntry == null ? null : r.sellEntry - r.buyEntry);
const nifty = (v: number | null) => (v == null ? "—" : num(v, 2));
const signedPts = (a: number, b: number) => `${a >= b ? "+" : "−"}${num(Math.abs(a - b), 1)}`;
/** NIFTY's overnight move: 3:25 PM entry → 9:20 AM exit */
const overnight = (r: Row) => (r.exitSpot == null || r.spot == null ? null : signedPts(r.exitSpot, r.spot));
const move = (r: Row) => (r.spot == null || r.prevClose == null ? "—" : `${r.spot >= r.prevClose ? "+" : "−"}${num(Math.abs(r.spot - r.prevClose), 1)}`);

function Steps({ r, rules, costs }: { r: Row; rules: Data["rules"]; costs: CostSettings }) {
  const steps: string[] = [];
  if (r.spot != null && r.prevClose != null) steps.push(`${day(r.tradeDate)} ${rules.entryAt}: NIFTY ${num(r.spot, 2)} vs previous close ${num(r.prevClose, 2)} (${move(r)}) → ${r.direction ?? "flat"} day.`);
  if (r.status === "skipped") steps.push(`No trade: ${r.note}.`);
  else if (r.sellEntry != null && r.buyEntry != null) {
    const c = r.sellEntry - r.buyEntry;
    steps.push(`Sold ${r.qty} × ${r.sellStrike} ${r.side} at ${rs(r.sellEntry)} and bought ${r.qty} × ${r.buyStrike} ${r.side} at ${rs(r.buyEntry)} (expiry ${day(r.expiry)}; ${slipText(costs.spreadSlippage, costs.spreadSlippageUnit)} slippage on each order).`);
    steps.push(`Credit ${rs(c)} × ${r.qty} = ${inr(c * r.qty)}. Most it can lose: (${rules.hedgeWidth} − ${num(c, 2)}) × ${r.qty} = ${inr(Math.max(0, rules.hedgeWidth - c) * r.qty)} + charges.`);
    if (r.sellExit == null || r.buyExit == null) steps.push(`Holding both until ${rules.exitAt} AM next trading day.`);
    else {
      steps.push(`${day(r.exitDate)} ${r.exitTime}: bought back the ${r.sellStrike} ${r.side} at ${rs(r.sellExit)}, sold the ${r.buyStrike} ${r.side} at ${rs(r.buyExit)}.`);
      const p = spreadPnl(r.qty, r.sellEntry, r.sellExit, r.buyEntry, r.buyExit, ratesFor(costs));
      const d = p.detail;
      steps.push(`Gross ${inr(p.gross, 2)} − charges ${inr(p.charges, 2)} (brokerage ${inr(d.brokerage, 2)} for 4 orders, STT ${inr(d.stt, 2)}, exchange ${inr(d.exchange, 2)}, GST ${inr(d.gst, 2)}, stamp ${inr(d.stamp, 2)}, SEBI ${inr(d.sebi, 2)}) = net ${inr(r.pnl ?? 0, 2)}.`);
    }
  }
  return (
    <ol className="list-decimal space-y-1 pl-5 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
      {steps.map((s) => <li key={s}>{s}</li>)}
    </ol>
  );
}

export function OptionsSpread({ costs, onCostsChange }: { costs: CostSettings; onCostsChange: (c: CostSettings) => void }) {
  const { data, error } = useApi<Data>("/api/options/spread", { refreshMs: 60_000 });
  const [expanded, setExpanded] = useState<number | null>(null);
  // Every trade, past ones included, at the chosen brokerage and slippage.
  const rows = useMemo(() => (data?.rows ?? []).map((r) => repriceSpread(r, costs)), [data, costs]);
  const s = useMemo(() => spreadStats(rows), [rows]);

  if (error && !data) return <div className="card text-sm text-rose-600">{error}</div>;
  if (!data) return <div className="card h-40 animate-pulse" />;
  if (!data.dbEnabled) return <div className="card text-sm text-slate-500">Paper trading needs Postgres. Set DATABASE_URL (see README).</div>;

  const { rules, today } = data;
  const open = rows.filter((r) => r.status === "open");
  const todays = rows.find((r) => r.tradeDate === today);

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-lg font-semibold">NIFTY overnight spread (hedged option selling) · paper trading</h1>
        <p className="text-sm text-slate-500">
          {rules.entryAt} PM: if NIFTY is up on the day, sell the ATM PE and buy the PE {rules.hedgeWidth} points lower; if down, sell the ATM CE and buy
          the CE {rules.hedgeWidth} points higher. Nearest expiry after today. Exit both at {rules.exitAt} AM next trading day. No stop loss: the bought
          option caps the loss. 1 lot ({rules.qty}), {slipText(costs.spreadSlippage, costs.spreadSlippageUnit)} slippage per order, ₹{costs.brokeragePerOrder} per order + STT and all charges.
          Prices from NSE. Paper only: no real orders.
        </p>
      </div>

      <OptionsCosts costs={costs} onChange={onCostsChange} strategy="spread" />

      <section className="card">
        <h2 className="card-title mb-3">Now</h2>
        {open.length ? (
          <div className="overflow-x-auto">
          <table className="tbl">
            <thead><tr><th>Entered</th><th>NIFTY</th><th>Direction</th><th>Spread</th><th>Expiry</th><th>Sold / bought at</th><th>Credit</th><th>Most it can lose</th></tr></thead>
            <tbody>
              {open.map((r) => (
                <tr key={r.id}>
                  <td>{day(r.tradeDate)} {rules.entryAt}</td>
                  <td>{nifty(r.spot)}</td>
                  <td><span className={`badge ${r.direction === "up" ? "badge-green" : "badge-red"}`}>{r.direction} ({move(r)})</span></td>
                  <td className="font-medium">{legs(r)}</td>
                  <td>{day(r.expiry)}</td>
                  <td>{rs(r.sellEntry)} / {rs(r.buyEntry)}</td>
                  <td>{rs(credit(r))} · {inr((credit(r) ?? 0) * r.qty)}</td>
                  <td className="text-rose-600">{inr(Math.max(0, rules.hedgeWidth - (credit(r) ?? 0)) * r.qty)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        ) : (
          <p className="text-sm text-slate-500">
            {todays?.status === "skipped" ? `No spread today: ${todays.note}.` : `No open spread. The next one opens at ${rules.entryAt} PM on a trading day and closes at ${rules.exitAt} AM the next trading day.`}
          </p>
        )}
      </section>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6">
        <Stat label="Net P&L" value={inr(s.net)} cls={pnlClass(s.net)} sub="after charges + slippage" />
        <Stat label="Gross P&L" value={inr(s.gross)} cls={pnlClass(s.gross)} sub="before charges" />
        <Stat label="Charges paid" value={inr(s.charges)} sub={s.trades ? `${inr(s.charges / s.trades)} per trade` : undefined} />
        <Stat label="Trades" value={String(s.trades)} sub={`${s.open ? `${s.open} open, ` : ""}${s.skipped} days skipped`} />
        <Stat label="Win rate" value={s.trades ? `${num(s.winRate, 1)}%` : "—"} sub={`${s.wins} wins / ${s.trades - s.wins} losses`} />
        <Stat label="Avg P&L / trade" value={s.trades ? inr(s.avg) : "—"} cls={pnlClass(s.avg)} />
        <Stat label="Avg credit" value={s.avgCredit ? `${num(s.avgCredit, 1)} pts` : "—"} sub="premium received, points" />
        <Stat label="Best / worst" value={s.trades ? `${inr(s.best)} / ${inr(s.worst)}` : "—"} />
        <Stat label="Profit factor" value={s.profitFactor == null ? (s.trades ? "∞" : "—") : num(s.profitFactor)} sub="money won ÷ money lost" />
        <Stat label="Max drawdown" value={inr(s.maxDrawdown)} cls={pnlClass(s.maxDrawdown)} sub="worst fall from a high" />
        <Stat label="Research estimate" value="+₹307 / trade" sub="2024–26 model, 59% wins" />
      </div>

      <div className="card">
        <h3 className="mb-2 text-sm font-semibold">Running P&amp;L after charges (by exit date)</h3>
        {s.equity.length ? <EquityChart data={s.equity} height={240} /> : <p className="text-sm text-slate-500">The chart starts after the first closed trade.</p>}
      </div>

      <GroupTable title="Month by month" first="Month" rows={s.byMonth.map((g) => [month(g.month), g])} />
      <div className="grid gap-4 lg:grid-cols-2">
        <GroupTable title="Up vs down days" first="Day" rows={([["Up (sold PE)", s.byDirection.up], ["Down (sold CE)", s.byDirection.down]] as const).filter(([, g]) => g.trades).map(([k, g]) => [k, g])} />
        <GroupTable title="By entry weekday" first="Day" rows={s.byWeekday.map((g) => [g.weekday, g])} />
      </div>

      <section className="card min-w-0">
        <h2 className="card-title mb-3">Trade report</h2>
        <div className="max-h-[640px] overflow-auto">
          <table className="tbl">
            <thead>
              <tr><th>Date</th><th>NIFTY 3:25 PM (day)</th><th>NIFTY 9:20 AM (overnight)</th><th>Spread</th><th>Expiry</th><th>Entry sell / buy</th><th>Credit</th><th>Exit buy back / sell</th><th>Gross</th><th>Charges</th><th>Net P&amp;L</th></tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const isOpen = expanded === r.id;
                const closed = r.status === "closed";
                const gross = closed ? spreadGross(r) : null;
                return (
                  <Fragment key={r.id}>
                    <tr className="cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/40" onClick={() => setExpanded(isOpen ? null : r.id)} title="Click to see every step of this trade">
                      <td><ChevronRight className={`mr-1 inline size-3.5 text-slate-400 transition-transform ${isOpen ? "rotate-90" : ""}`} />{day(r.tradeDate)}</td>
                      <td className={r.direction === "up" ? "text-emerald-600" : r.direction === "down" ? "text-rose-600" : ""}>{nifty(r.spot)} ({move(r)})</td>
                      <td className={r.exitSpot != null && r.spot != null ? (r.exitSpot >= r.spot ? "text-emerald-600" : "text-rose-600") : ""}>{r.exitSpot == null ? "—" : `${nifty(r.exitSpot)} (${overnight(r)})`}</td>
                      <td className="font-medium">{r.status === "skipped" ? <span className="badge badge-slate">Skipped</span> : legs(r)}</td>
                      <td>{day(r.expiry)}</td>
                      <td>{r.sellEntry == null ? "—" : `${rs(r.sellEntry)} / ${rs(r.buyEntry)}`}</td>
                      <td>{rs(credit(r))}</td>
                      <td>{r.sellExit == null ? (r.status === "open" ? <span className="badge badge-green">Holding</span> : "—") : `${rs(r.sellExit)} / ${rs(r.buyExit)} · ${day(r.exitDate)}`}</td>
                      <td className={pnlClass(gross ?? 0)}>{gross == null ? "—" : inr(gross)}</td>
                      <td className="text-slate-500">{gross == null ? "—" : inr(gross - (r.pnl ?? 0))}</td>
                      <td className={`font-medium ${pnlClass(r.pnl ?? 0)}`}>{r.pnl == null ? "—" : inr(r.pnl)}</td>
                    </tr>
                    {isOpen && (
                      <tr>
                        <td colSpan={11} className="bg-slate-50 px-6 py-3 whitespace-normal dark:bg-slate-900/60">
                          <div className="sticky left-6 max-w-3xl"><Steps r={r} rules={rules} costs={costs} /></div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
              {rows.length === 0 && <tr><td colSpan={11} className="py-6 text-center text-slate-500">No paper spreads yet. The first one opens at {rules.entryAt} PM on the next trading day.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
