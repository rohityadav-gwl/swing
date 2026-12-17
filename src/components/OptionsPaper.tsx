"use client";

import { Fragment, useMemo, useState } from "react";
import { ChevronRight, Download } from "lucide-react";
import { EquityChart } from "./EquityChart";
import { OptionsCosts } from "./OptionsCosts";
import { Segmented } from "./ui/Segmented";
import { OpenCard, UnrealisedLine } from "./ui/OpenCard";
import { useApi } from "./ui/useApi";
import { optionChargesDetail } from "@/engine/options-momentum";
import { momentumPnl, ratesFor, repriceMomentum, slipSell, slipText, type CostSettings } from "@/engine/option-costs";
import { inr, num, pnlClass } from "@/lib/format";
import { optionStats, tradesCsv, type GroupStats } from "@/lib/options-stats";

interface StoredRow {
  id: number;
  tradeDate: string;
  side: "CE" | "PE";
  expiry: string;
  strike: number | null;
  base: number | null;
  baseTime: string | null;
  trigger: number | null;
  limit: number | null;
  status: "no-ref" | "watching" | "triggered" | "filled" | "closed" | "no-fill";
  fill: number | null;
  fillTime: string | null;
  stopLoss: number | null;
  qty: number;
  exitDate: string | null;
  exitTime: string | null;
  exitPrice: number | null;
  exitReason: string | null;
  pnl: number | null;
  lastPrice: number | null;
}

/** A row at the chosen costs: fill / exitPrice / pnl recomputed, marketFill / marketExit the traded prices. */
type Row = StoredRow & { marketFill: number | null; marketExit: number | null };

interface Data {
  dbEnabled: boolean;
  rows: StoredRow[];
  today: string;
  rules: { minPremium: number; maxPremium: number; idealPremium: number; entryMult: number; limitPct: number; qty: number; slippagePct: number };
  rates: { brokeragePerOrder: number };
}

const rs = (n: number | null | undefined) => (n == null ? "—" : inr(n, 2));
const day = (d: string | null) => (d ? new Date(`${d}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "2-digit", timeZone: "UTC" }) : "—");
const month = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString("en-IN", { month: "short", year: "numeric", timeZone: "UTC" });
const contract = (r: Row) => (r.strike == null ? `${r.side} —` : `${r.strike} ${r.side}`);
/** An open (bought, not sold) trade marked at the last traded price: gross, and net if sold now with the chosen slippage and charges. */
function markOpen(r: Row, c: CostSettings): { gross: number; net: number } | null {
  if (r.status !== "filled" || r.fill == null || r.marketFill == null) return null;
  const last = r.lastPrice ?? r.marketFill;
  const exit = slipSell(last, c.momentumSlippage, c.momentumSlippageUnit);
  return { gross: (last - r.marketFill) * r.qty, net: momentumPnl(r.qty, r.fill, exit, c) };
}
const pf = (g: GroupStats) => (g.profitFactor == null ? (g.trades ? "∞" : "—") : num(g.profitFactor));

const STATUS: Record<Row["status"], { label: string; cls: string }> = {
  "no-ref": { label: "No option in range", cls: "badge-slate" },
  watching: { label: "Waiting for trigger", cls: "badge-blue" },
  triggered: { label: "Triggered, above limit", cls: "badge-amber" },
  filled: { label: "Bought, holding", cls: "badge-green" },
  closed: { label: "Closed", cls: "badge-slate" },
  "no-fill": { label: "Not triggered", cls: "badge-slate" },
};

const iso = (d: Date) => d.toISOString().slice(0, 10);
export const PERIODS = [
  { value: "all", label: "All" },
  { value: "1W", label: "1W" },
  { value: "1M", label: "1M" },
  { value: "3M", label: "3M" },
  { value: "YTD", label: "YTD" },
  { value: "custom", label: "Custom" },
] as const;
export type Period = (typeof PERIODS)[number]["value"];

export function periodFrom(p: Period, today: string): string {
  if (!today) return "0000-01-01";
  const d = new Date(`${today}T00:00:00Z`);
  if (p === "1W") d.setUTCDate(d.getUTCDate() - 7);
  else if (p === "1M") d.setUTCMonth(d.getUTCMonth() - 1);
  else if (p === "3M") d.setUTCMonth(d.getUTCMonth() - 3);
  else if (p === "YTD") return `${today.slice(0, 4)}-01-01`;
  else return "0000-01-01";
  return iso(d);
}

export function Stat({ label, value, cls = "", sub }: { label: string; value: string; cls?: string; sub?: string }) {
  return (
    <div className="rounded-lg bg-slate-50 p-3 dark:bg-slate-800/50">
      <div className="text-xs text-slate-500">{label}</div>
      <div className={`mt-0.5 font-semibold tabular-nums ${cls}`}>{value}</div>
      {sub && <div className="text-[11px] text-slate-400">{sub}</div>}
    </div>
  );
}

export function GroupTable({ title, first, rows }: { title: string; first: string; rows: [string, GroupStats][] }) {
  return (
    <div className="card min-w-0 overflow-x-auto">
      <h3 className="mb-2 text-sm font-semibold">{title}</h3>
      {rows.length ? (
        <table className="tbl">
          <thead><tr><th>{first}</th><th>Trades</th><th>Win %</th><th>Gross</th><th>Charges</th><th>Net P&amp;L</th><th>Avg / trade</th><th>Profit factor</th><th>Max DD</th></tr></thead>
          <tbody>
            {rows.map(([k, g]) => (
              <tr key={k}>
                <td className="font-medium">{k}</td>
                <td>{g.trades}</td>
                <td>{g.trades ? `${num(g.winRate, 0)}%` : "—"}</td>
                <td className={pnlClass(g.gross)}>{inr(g.gross)}</td>
                <td className="text-slate-500">{inr(g.charges)}</td>
                <td className={`font-medium ${pnlClass(g.net)}`}>{inr(g.net)}</td>
                <td className={pnlClass(g.avg)}>{g.trades ? inr(g.avg) : "—"}</td>
                <td>{pf(g)}</td>
                <td className={pnlClass(g.maxDrawdown)}>{inr(g.maxDrawdown)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : <p className="text-sm text-slate-500">No closed trades in this period.</p>}
    </div>
  );
}

/** Every step of one paper order, with the charges spelled out. */
function Steps({ r, rules, costs }: { r: Row; rules: Data["rules"]; costs: CostSettings }) {
  const slip = slipText(costs.momentumSlippage, costs.momentumSlippageUnit);
  const recorded = costs.momentumSlippageUnit === "pct" && costs.momentumSlippage === rules.slippagePct;
  const steps: string[] = [];
  if (r.strike == null) steps.push(`${r.baseTime ?? "9:20"}: no ${r.side} with premium ₹${rules.minPremium}–${rules.maxPremium}, so no trade on this side.`);
  else {
    steps.push(`${day(r.tradeDate)} ${r.baseTime}: picked NIFTY ${r.strike} ${r.side} (expiry ${day(r.expiry)}) at ${rs(r.base)}, the premium closest to ₹${rules.idealPremium}.`);
    steps.push(`BUY stop-limit placed: trigger ${rs(r.trigger)} (${rules.entryMult}× ${rs(r.base)}), limit ${rs(r.limit)} (+${rules.limitPct * 100}%). Valid for the day.`);
    if (r.fill == null) steps.push(r.status === "no-fill" ? "The premium never reached the trigger within the limit before 3:30 PM, so no trade." : `Waiting. Last price ${rs(r.lastPrice)}.`);
    else {
      steps.push(`${r.fillTime}: bought ${r.qty} at ${rs(r.fill)} (traded ${rs(r.marketFill)} + ${slip} slippage). Paid ${inr(r.fill * r.qty)}.`);
      steps.push(recorded
        ? `SL-M placed at ${rs(r.stopLoss)}, 50% of the buy price.`
        : `SL-M placed at ${rs(r.stopLoss)}, 50% of the buy price at the recorded ${rules.slippagePct}% slippage (the stop and exit stay as traded).`);
      if (r.exitPrice == null) steps.push(`Holding until 9:25 AM next trading day. Last price ${rs(r.lastPrice)}.`);
      else {
        steps.push(`${day(r.exitDate)} ${r.exitTime}: ${r.exitReason === "stop" ? "stop loss hit" : "9:25 AM exit"}, sold at ${rs(r.exitPrice)} (traded ${rs(r.marketExit)} − ${slip} slippage). Received ${inr(r.exitPrice * r.qty)}.`);
        const c = optionChargesDetail(r.qty, r.fill, r.exitPrice, ratesFor(costs));
        const gross = (r.exitPrice - r.fill) * r.qty;
        steps.push(`Gross ${inr(gross, 2)} − charges ${inr(c.total, 2)} (brokerage ${inr(c.brokerage, 2)}, STT ${inr(c.stt, 2)}, exchange ${inr(c.exchange, 2)}, GST ${inr(c.gst, 2)}, stamp ${inr(c.stamp, 2)}, SEBI ${inr(c.sebi, 2)}) = net ${inr(r.pnl ?? 0, 2)}.`);
      }
    }
  }
  return (
    <ol className="list-decimal space-y-1 pl-5 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
      {steps.map((s) => <li key={s}>{s}</li>)}
    </ol>
  );
}

export function OptionsPaper({ costs, onCostsChange }: { costs: CostSettings; onCostsChange: (c: CostSettings) => void }) {
  const { data, error } = useApi<Data>("/api/options", { refreshMs: 60_000 });
  // Every trade, past ones included, at the chosen brokerage and slippage.
  const rows = useMemo<Row[]>(() => (data?.rows ?? []).map((r) => repriceMomentum(r, costs)), [data, costs]);
  const [period, setPeriod] = useState<Period>("all");
  const [custom, setCustom] = useState({ from: "", to: "" });
  const [side, setSide] = useState<"all" | "CE" | "PE">("all");
  const [show, setShow] = useState<"all" | "trades" | "skipped">("trades");
  const [sort, setSort] = useState<"new" | "old" | "best" | "worst">("new");
  const [expanded, setExpanded] = useState<number | null>(null);

  const today = data?.today ?? "";
  const range = period === "custom" ? { from: custom.from || "0000-01-01", to: custom.to || "9999-12-31" } : { from: periodFrom(period, today), to: "9999-12-31" };
  const filtered = useMemo(
    () => rows.filter((r) => r.tradeDate >= range.from && r.tradeDate <= range.to && (side === "all" || r.side === side)),
    [rows, range.from, range.to, side],
  );
  const s = useMemo(() => optionStats(filtered), [filtered]);
  const list = useMemo(() => {
    const l = filtered.filter((r) => show === "all" || (show === "trades" ? r.fill != null : r.fill == null));
    const by = { new: (a: Row, b: Row) => b.tradeDate.localeCompare(a.tradeDate), old: (a: Row, b: Row) => a.tradeDate.localeCompare(b.tradeDate), best: (a: Row, b: Row) => (b.pnl ?? -Infinity) - (a.pnl ?? -Infinity), worst: (a: Row, b: Row) => (a.pnl ?? Infinity) - (b.pnl ?? Infinity) }[sort];
    return [...l].sort((a, b) => by(a, b) || a.side.localeCompare(b.side));
  }, [filtered, show, sort]);

  if (error && !data) return <div className="card text-sm text-rose-600">{error}</div>;
  if (!data) return <div className="card h-40 animate-pulse" />;
  if (!data.dbEnabled) return <div className="card text-sm text-slate-500">Paper trading needs Postgres. Set DATABASE_URL (see README).</div>;

  const { rules } = data;
  const todays = rows.filter((r) => r.tradeDate === today);
  const held = rows.filter((r) => r.status === "filled" && r.tradeDate !== today);
  const openMarks = rows.map((r) => markOpen(r, costs)).filter((m) => m != null);
  const unrealised = openMarks.reduce((a, m) => a + m.net, 0);
  const unrealisedGross = openMarks.reduce((a, m) => a + m.gross, 0);

  function download() {
    const blob = new Blob([tradesCsv(list)], { type: "text/csv" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `nifty-options-paper-${today}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-lg font-semibold">NIFTY options momentum · paper trading</h1>
        <p className="text-sm text-slate-500">
          9:20 AM: CE and PE with premium ₹{rules.minPremium}–{rules.maxPremium} closest to ₹{rules.idealPremium}. Buy at +50%, stop loss 50% of the buy,
          exit 9:25 AM next trading day. 1 lot ({rules.qty}), {slipText(costs.momentumSlippage, costs.momentumSlippageUnit)} slippage each side, ₹{costs.brokeragePerOrder} per order + STT and all charges.
          Prices checked every minute from NSE. Paper only: no real orders.
        </p>
      </div>

      <OptionsCosts costs={costs} onChange={onCostsChange} strategy="momentum" />

      <section className="card">
        <h2 className="card-title mb-3">Today · {day(today)}</h2>
        {openMarks.length > 0 && <UnrealisedLine net={unrealised} gross={unrealisedGross} count={openMarks.length} />}
        {todays.length ? (
          <>
            <div className="space-y-2 sm:hidden">
              {todays.map((r) => {
                const m = markOpen(r, costs);
                return (
                  <OpenCard
                    key={r.id}
                    title={contract(r)}
                    badge={<span className={`badge ${STATUS[r.status].cls}`}>{STATUS[r.status].label}</span>}
                    pnl={r.status === "closed" ? r.pnl : m ? m.net : undefined}
                    pnlSub={r.status === "closed" ? "booked" : m ? "if sold now" : undefined}
                    fields={[
                      ["Expiry", r.strike == null ? "—" : day(r.expiry)],
                      ["9:20 premium", rs(r.base)],
                      ["Trigger / limit", r.trigger == null ? "—" : `${rs(r.trigger)} / ${rs(r.limit)}`],
                      ["Bought", r.fill == null ? "—" : `${rs(r.fill)} · ${r.fillTime}`],
                      ["Stop loss", rs(r.stopLoss)],
                      ["Last", <span key="l" className={r.fill != null ? pnlClass((r.lastPrice ?? r.fill) - r.fill) : ""}>{rs(r.lastPrice)}</span>],
                    ]}
                  />
                );
              })}
            </div>
            <div className="hidden overflow-x-auto sm:block">
              <table className="tbl">
                <thead><tr><th>Option</th><th>Expiry</th><th>9:20 premium</th><th>Trigger / limit</th><th>Status</th><th>Bought</th><th>Stop loss</th><th>Last</th><th title="Open: if sold at the last price, after slippage and charges. Closed: booked.">P&amp;L (net)</th></tr></thead>
                <tbody>
                  {todays.map((r) => {
                    const m = markOpen(r, costs);
                    const p = r.status === "closed" ? r.pnl : m?.net ?? null;
                    return (
                      <tr key={r.id}>
                        <td className="font-medium">{contract(r)}</td>
                        <td>{r.strike == null ? "—" : day(r.expiry)}</td>
                        <td>{rs(r.base)}</td>
                        <td>{r.trigger == null ? "—" : `${rs(r.trigger)} / ${rs(r.limit)}`}</td>
                        <td><span className={`badge ${STATUS[r.status].cls}`}>{STATUS[r.status].label}</span></td>
                        <td>{r.fill == null ? "—" : `${rs(r.fill)} · ${r.fillTime}`}</td>
                        <td>{rs(r.stopLoss)}</td>
                        <td className={r.fill != null ? pnlClass((r.lastPrice ?? r.fill) - r.fill) : ""}>{rs(r.lastPrice)}</td>
                        <td className={`font-medium ${pnlClass(p ?? 0)}`}>{p == null ? "—" : <>{inr(p)}{m && <span className="text-xs font-normal text-slate-400"> open</span>}</>}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        ) : <p className="text-sm text-slate-500">No picks yet today. They are made at 9:20 AM on trading days.</p>}
        {held.length > 0 && (
          <>
            <h3 className="mt-4 mb-2 text-xs font-medium text-slate-500">Held from earlier days (exit 9:25 AM)</h3>
            <div className="space-y-2 sm:hidden">
              {held.map((r) => (
                <OpenCard
                  key={r.id}
                  title={`${contract(r)} · ${day(r.expiry)}`}
                  pnl={markOpen(r, costs)?.net ?? null}
                  pnlSub="if sold now"
                  fields={[
                    ["Bought", `${rs(r.fill)} on ${day(r.tradeDate)}`],
                    ["Stop loss", rs(r.stopLoss)],
                    ["Last", <span key="l" className={pnlClass((r.lastPrice ?? r.fill!) - r.fill!)}>{rs(r.lastPrice)}</span>],
                  ]}
                />
              ))}
            </div>
            <div className="hidden overflow-x-auto sm:block">
              <table className="tbl">
                <tbody>
                  {held.map((r) => {
                    const m = markOpen(r, costs);
                    return (
                      <tr key={r.id}>
                        <td className="font-medium">{contract(r)} · {day(r.expiry)}</td>
                        <td>bought {rs(r.fill)} on {day(r.tradeDate)}</td>
                        <td>SL {rs(r.stopLoss)}</td>
                        <td className={pnlClass((r.lastPrice ?? r.fill!) - r.fill!)}>last {rs(r.lastPrice)}</td>
                        <td className={`font-medium ${pnlClass(m?.net ?? 0)}`}>{m ? `${inr(m.net)} if sold now` : "—"}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>

      <section className="card flex flex-wrap items-end gap-4">
        <div>
          <div className="label">Period</div>
          <Segmented size="xs" options={PERIODS.map((p) => ({ value: p.value, label: p.label }))} value={period} onChange={setPeriod} />
        </div>
        {period === "custom" && (
          <div className="flex gap-2">
            <input aria-label="From date" className="input" type="date" value={custom.from} max={custom.to || undefined} onChange={(e) => setCustom({ ...custom, from: e.target.value })} />
            <input aria-label="To date" className="input" type="date" value={custom.to} min={custom.from || undefined} onChange={(e) => setCustom({ ...custom, to: e.target.value })} />
          </div>
        )}
        <div>
          <div className="label">Side</div>
          <Segmented size="xs" options={[{ value: "all", label: "CE + PE" }, { value: "CE", label: "CE only" }, { value: "PE", label: "PE only" }]} value={side} onChange={setSide} />
        </div>
        <p className="ml-auto text-xs text-slate-400">{filtered.length} orders · {s.trades} closed trades</p>
      </section>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6">
        <Stat label="Net P&L" value={inr(s.net)} cls={pnlClass(s.net)} sub="after charges + slippage" />
        <Stat label="Gross P&L" value={inr(s.gross)} cls={pnlClass(s.gross)} sub="before charges" />
        <Stat label="Charges paid" value={inr(s.charges)} sub={s.trades ? `${inr(s.charges / s.trades)} per trade` : undefined} />
        <Stat label="Unrealised P&L" value={openMarks.length ? inr(unrealised) : "—"} cls={pnlClass(unrealised)} sub={openMarks.length ? `${openMarks.length} open, if sold now` : "no open trade"} />
        <Stat label="Trades" value={String(s.trades)} sub={s.open ? `${s.open} still open` : "closed"} />
        <Stat label="Win rate" value={s.trades ? `${num(s.winRate, 1)}%` : "—"} sub={`${s.wins} wins / ${s.trades - s.wins} losses`} />
        <Stat label="Avg P&L / trade" value={s.trades ? inr(s.avg) : "—"} cls={pnlClass(s.avg)} sub={s.trades ? `${num(s.avgReturnPct, 1)}% of money paid` : undefined} />
        <Stat label="Avg win / avg loss" value={s.trades ? `${inr(s.avgWin)} / ${inr(s.avgLoss)}` : "—"} />
        <Stat label="Best / worst" value={s.trades ? `${inr(s.best)} / ${inr(s.worst)}` : "—"} />
        <Stat label="Profit factor" value={pf(s)} sub="money won ÷ money lost" />
        <Stat label="Max drawdown" value={inr(s.maxDrawdown)} cls={pnlClass(s.maxDrawdown)} sub="worst fall from a high" />
        <Stat label="Streaks" value={`${s.maxWinStreak} W / ${s.maxLossStreak} L`} sub="longest wins / losses in a row" />
        <Stat label="Trigger hit rate" value={s.picks ? `${num((s.bought / s.picks) * 100, 0)}%` : "—"} sub={`${s.bought} bought of ${s.picks} picks${s.noRef ? `, ${s.noRef} days no option` : ""}`} />
        <Stat label="Capital needed" value={inr(s.capital)} sub="most paid for options in one day" />
        <Stat label="Return on capital" value={s.capital ? `${num(s.returnOnCapital, 1)}%` : "—"} cls={pnlClass(s.returnOnCapital)} sub="net P&L ÷ capital needed" />
      </div>

      <div className="card">
        <h3 className="mb-2 text-sm font-semibold">Running P&amp;L after charges (by exit date)</h3>
        {s.equity.length ? <EquityChart data={s.equity} height={240} /> : <p className="text-sm text-slate-500">The chart starts after the first closed trade.</p>}
      </div>

      <GroupTable title="Month by month" first="Month" rows={s.byMonth.map((g) => [month(g.month), g])} />
      <div className="grid gap-4 lg:grid-cols-2">
        <GroupTable title="CE vs PE" first="Side" rows={[["CE (calls)", s.bySide.CE], ["PE (puts)", s.bySide.PE]].filter(([, g]) => (g as GroupStats).trades) as [string, GroupStats][]} />
        <GroupTable title="How trades ended" first="Exit" rows={[["Stop loss", s.byExit.stop], ["9:25 AM exit", s.byExit.time]].filter(([, g]) => (g as GroupStats).trades) as [string, GroupStats][]} />
      </div>
      <GroupTable title="By entry weekday" first="Day" rows={s.byWeekday.map((g) => [g.weekday, g])} />

      <section className="card min-w-0">
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <h2 className="card-title mr-2">Trade report</h2>
          <Segmented size="xs" options={[{ value: "all", label: `All (${filtered.length})` }, { value: "trades", label: "Bought" }, { value: "skipped", label: "Not bought" }]} value={show} onChange={setShow} />
          <select className="input ml-auto max-w-40" value={sort} onChange={(e) => setSort(e.target.value as typeof sort)}>
            <option value="new">Newest first</option>
            <option value="old">Oldest first</option>
            <option value="best">Best P&amp;L first</option>
            <option value="worst">Worst P&amp;L first</option>
          </select>
          <button className="btn-secondary" onClick={download} disabled={!list.length}><Download className="size-4" />CSV</button>
        </div>
        <div className="max-h-[640px] overflow-auto">
          <table className="tbl">
            <thead>
              <tr><th>Date</th><th>Option</th><th>Expiry</th><th>9:20 premium</th><th>Trigger</th><th>Bought</th><th>Stop loss</th><th>Sold</th><th>Result</th><th>Gross</th><th>Charges</th><th>Net P&amp;L</th><th>Return</th></tr>
            </thead>
            <tbody>
              {list.map((r) => {
                const open = expanded === r.id;
                const closed = r.status === "closed" && r.fill != null && r.exitPrice != null;
                const gross = closed ? (r.exitPrice! - r.fill!) * r.qty : null;
                return (
                  <Fragment key={r.id}>
                    <tr className="cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/40" onClick={() => setExpanded(open ? null : r.id)} title="Click to see every step of this trade">
                      <td><ChevronRight className={`mr-1 inline size-3.5 text-slate-400 transition-transform ${open ? "rotate-90" : ""}`} />{day(r.tradeDate)}</td>
                      <td className="font-medium">{contract(r)}</td>
                      <td>{r.strike == null ? "—" : day(r.expiry)}</td>
                      <td>{rs(r.base)}</td>
                      <td>{rs(r.trigger)}</td>
                      <td>{r.fill == null ? "—" : `${rs(r.fill)} · ${r.fillTime}`}</td>
                      <td>{rs(r.stopLoss)}</td>
                      <td>{r.exitPrice == null ? "—" : `${rs(r.exitPrice)} · ${day(r.exitDate)} ${r.exitTime}`}</td>
                      <td>
                        {r.status === "closed"
                          ? <span className={`badge ${r.exitReason === "stop" ? "badge-red" : (r.pnl ?? 0) > 0 ? "badge-green" : "badge-slate"}`}>{r.exitReason === "stop" ? "Stop loss" : "9:25 exit"}</span>
                          : <span className={`badge ${STATUS[r.status].cls}`}>{STATUS[r.status].label}</span>}
                      </td>
                      <td className={pnlClass(gross ?? 0)}>{gross == null ? "—" : inr(gross)}</td>
                      <td className="text-slate-500">{gross == null ? "—" : inr(gross - (r.pnl ?? 0))}</td>
                      <td className={`font-medium ${pnlClass(r.pnl ?? markOpen(r, costs)?.net ?? 0)}`}>
                        {r.pnl != null ? inr(r.pnl) : markOpen(r, costs) ? <span className="italic" title="Open: if sold at the last price, after charges">{inr(markOpen(r, costs)!.net)} <span className="text-xs font-normal text-slate-400">open</span></span> : "—"}
                      </td>
                      <td className={pnlClass(r.pnl ?? 0)}>{r.pnl == null || !r.fill ? "—" : `${num((r.pnl / (r.fill * r.qty)) * 100, 1)}%`}</td>
                    </tr>
                    {open && (
                      <tr>
                        <td colSpan={13} className="bg-slate-50 px-6 py-3 whitespace-normal dark:bg-slate-900/60">
                          <div className="sticky left-6 max-w-3xl"><Steps r={r} rules={rules} costs={costs} /></div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
              {list.length === 0 && <tr><td colSpan={13} className="py-6 text-center text-slate-500">No paper trades in this view yet. The first picks come at 9:20 AM on the next trading day after the minute checks start.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
