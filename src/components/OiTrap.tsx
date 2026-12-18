"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { Download } from "lucide-react";
import { PERIODS, periodFrom, Stat, type Period } from "./OptionsPaper";
import { Segmented } from "./ui/Segmented";
import { OpenCard, UnrealisedLine } from "./ui/OpenCard";
import { useApi } from "./ui/useApi";
import { trapPnl } from "@/engine/oi-trap";
import { chartHref } from "@/lib/chart-link";
import { inr, num, pnlClass } from "@/lib/format";

interface Trade {
  id: number;
  symbol: string;
  direction: "bull" | "bear";
  side: "CE" | "PE";
  expiry: string;
  prevClose: number;
  level: number;
  levelOiPrev: number;
  levelOiNow: number;
  signalDate: string;
  signalSlot: string;
  spot: number;
  strike: number;
  qty: number;
  entry: number;
  status: "open" | "closed";
  peak: number | null;
  lastPrice: number | null;
  exitDate: string | null;
  exitTime: string | null;
  exitPrice: number | null;
  exitReason: "stop" | "trail" | "time" | "expiry" | "no-momentum" | null;
  pnl: number | null;
}
interface Level { strike: number; oi: number }
interface Watch { symbol: string; prevClose: number; call: Level | null; put: Level | null; watchCall: boolean; watchPut: boolean; lot: number }
interface Data {
  dbEnabled: boolean;
  today: string;
  trades: Trade[];
  rules: { watchPct: number; oiKeep: number; fromDay: number; otmSteps: number; maxLotCost: number; maxOtmSteps: number; stopMult: number; trailFrom: number; trailKeep: number; holdDays: number; dayCloseAt: string; expiryExitAt: string };
  collection: {
    days: number; firstDate: string | null; todaySnapshots: number; lastSlot: string | null;
    archivedDays: number; archivedMb: number; inDatabaseDays: number;
  };
  base: { prevDate: string; expiry: string; stocks: number; window: boolean } | null;
  watch: Watch[] | null;
}

const rs = (n: number | null | undefined) => (n == null ? "—" : inr(n, 2));
const day = (d: string | null) => (d ? new Date(`${d}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "2-digit", timeZone: "UTC" }) : "—");
const dist = (price: number, k: number) => ((price - k) / k) * 100;
const REASON = { stop: "50% stop", trail: "Trailing (35% off high)", time: "Day 3", expiry: "Expiry day", "no-momentum": "No momentum (day 2)" } as const;
/** Gross P&L of an open trade at the last traded price. */
const openGross = (t: Trade) => (t.lastPrice == null ? null : (t.lastPrice - t.entry) * t.qty);
/** Net P&L of an open trade if sold at the last traded price, after all charges. */
const openNet = (t: Trade) => (t.lastPrice == null ? null : trapPnl(t.qty, t.entry, t.lastPrice));
const pct = (t: Trade) => (t.lastPrice == null ? "" : ` (${t.lastPrice >= t.entry ? "+" : ""}${num((t.lastPrice / t.entry - 1) * 100, 0)}%)`);

function sideStats(trades: Trade[]) {
  const closed = trades.filter((t) => t.status === "closed");
  const pnls = closed.map((t) => t.pnl ?? 0);
  const net = pnls.reduce((a, p) => a + p, 0);
  const won = pnls.filter((p) => p > 0).reduce((a, p) => a + p, 0);
  const lost = -pnls.filter((p) => p < 0).reduce((a, p) => a + p, 0);
  const wins = pnls.filter((p) => p > 0).length;
  return {
    closed: closed.length, open: trades.length - closed.length, net, wins,
    winRate: closed.length ? (wins / closed.length) * 100 : 0, avg: closed.length ? net / closed.length : 0,
    best: pnls.length ? Math.max(...pnls) : 0, worst: pnls.length ? Math.min(...pnls) : 0,
    profitFactor: lost ? won / lost : null,
  };
}

type Show = "all" | "open" | "closed";
type Why = "all" | keyof typeof REASON;
type Sort = "new" | "old" | "best" | "worst";
const pnlOf = (t: Trade) => (t.status === "open" ? openNet(t) : t.pnl);
const when = (t: Trade) => t.signalDate + t.signalSlot;
const SORTS: Record<Sort, (a: Trade, b: Trade) => number> = {
  new: (a, b) => when(b).localeCompare(when(a)),
  old: (a, b) => when(a).localeCompare(when(b)),
  best: (a, b) => (pnlOf(b) ?? -Infinity) - (pnlOf(a) ?? -Infinity),
  worst: (a, b) => (pnlOf(a) ?? Infinity) - (pnlOf(b) ?? Infinity),
};

function csv(trades: Trade[]) {
  const head = ["signal_date", "signal_time", "symbol", "direction", "option", "expiry", "qty", "level", "spot", "oi_prev", "oi_now", "entry", "peak", "last", "status", "exit_date", "exit_time", "exit_price", "exit_reason", "net_pnl", "unrealised_net"];
  const rows = trades.map((t) => [t.signalDate, t.signalSlot, t.symbol, t.direction, `${t.strike} ${t.side}`, t.expiry, t.qty, t.level, t.spot, t.levelOiPrev, t.levelOiNow, t.entry, t.peak ?? "", t.lastPrice ?? "", t.status, t.exitDate ?? "", t.exitTime ?? "", t.exitPrice ?? "", t.exitReason ?? "", t.pnl ?? "", t.status === "open" ? (openNet(t)?.toFixed(2) ?? "") : ""]);
  return [head, ...rows].map((r) => r.join(",")).join("\n");
}

export function OiTrap() {
  const { data, error } = useApi<Data>("/api/options/oi-trap", { refreshMs: 60_000 });
  const [showWatch, setShowWatch] = useState(false);
  const [period, setPeriod] = useState<Period>("all");
  const [custom, setCustom] = useState({ from: "", to: "" });
  const [side, setSide] = useState<"all" | "CE" | "PE">("all");
  const [show, setShow] = useState<Show>("all");
  const [why, setWhy] = useState<Why>("all");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<Sort>("new");

  const today = data?.today ?? "";
  const range = period === "custom" ? { from: custom.from || "0000-01-01", to: custom.to || "9999-12-31" } : { from: periodFrom(period, today), to: "9999-12-31" };
  const q = query.trim().toUpperCase();
  // Period, side and stock decide what the stats count; status and exit reason narrow the report only.
  const filtered = useMemo(
    () => (data?.trades ?? []).filter((t) => t.signalDate >= range.from && t.signalDate <= range.to && (side === "all" || t.side === side) && (!q || t.symbol.includes(q))),
    [data, range.from, range.to, side, q],
  );
  const all = useMemo(() => sideStats(filtered), [filtered]);
  const ce = useMemo(() => sideStats(filtered.filter((t) => t.side === "CE")), [filtered]);
  const pe = useMemo(() => sideStats(filtered.filter((t) => t.side === "PE")), [filtered]);
  const list = useMemo(
    () => filtered.filter((t) => (show === "all" || t.status === show) && (why === "all" || t.exitReason === why)).sort((a, b) => SORTS[sort](a, b) || a.symbol.localeCompare(b.symbol)),
    [filtered, show, why, sort],
  );

  if (error && !data) return <div className="card text-sm text-rose-600">{error}</div>;
  if (!data) return <div className="card h-40 animate-pulse" />;
  if (!data.dbEnabled) return <div className="card text-sm text-slate-500">Paper trading needs Postgres. Set DATABASE_URL (see README).</div>;

  const { rules, collection: c, base } = data;
  const open = data.trades.filter((t) => t.status === "open");
  const unrealised = open.reduce((a, t) => a + (openNet(t) ?? 0), 0);
  const unrealisedGross = open.reduce((a, t) => a + (openGross(t) ?? 0), 0);
  const fOpen = filtered.filter((t) => t.status === "open");
  const fUnrealised = fOpen.reduce((a, t) => a + (openNet(t) ?? 0), 0);
  const filtering = period !== "all" || side !== "all" || !!q;

  function download() {
    const blob = new Blob([csv(list)], { type: "text/csv" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `oi-trap-paper-${today}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-lg font-semibold">OI trap · F&amp;O stocks · data collection + paper trading</h1>
        <p className="text-sm text-slate-500">
          From the {rules.fromDay}th until the day before the monthly expiry, on every 15-minute candle close: a stock that closed yesterday within ±{rules.watchPct}% of
          its max Call OI (or Put OI) strike crosses that strike, and the OI there has fallen {Math.round((1 - rules.oiKeep) * 100)}%+ since yesterday → buy the CE
          (or PE) at least {rules.otmSteps} strike out of the money, further out until 1 lot costs at most {inr(rules.maxLotCost)}, but no further than {rules.maxOtmSteps} OTM (else no trade). One open trade per stock and side; after an exit,
          a fresh signal on a later day. Exits: premium down {Math.round((1 - rules.stopMult) * 100)}% · after +{Math.round((rules.trailFrom - 1) * 100)}%, a {Math.round((1 - rules.trailKeep) * 100)}% fall from the highest ·
          {rules.dayCloseAt} on the {rules.holdDays}rd trading day, profit or loss · expiry day {rules.expiryExitAt}. No target. Rules from 18 Dec 2026 (trades since 15 Dec replayed on them). Bought at the ask, sold at the bid, all charges. Paper only: no real orders.
        </p>
      </div>

      <section className="card">
        <h2 className="card-title mb-3">Data collection</h2>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Stat label="Trading days collected" value={String(c.days)} sub={c.firstDate ? `since ${day(c.firstDate)}` : "starts at the next 15-minute close"} />
          <Stat label="Snapshots today" value={String(c.todaySnapshots)} sub={c.lastSlot ? `last at ${c.lastSlot}` : "none yet today"} />
          <Stat label="F&O stocks" value={base ? String(base.stocks) : "—"} sub={base ? `levels from ${day(base.prevDate)}` : undefined} />
          <Stat
            label="Signals today"
            value={base ? (base.window ? "Active" : "Off") : "—"}
            cls={base?.window ? "text-emerald-600" : "text-slate-500"}
            sub={base ? `expiry ${day(base.expiry)}; active ${rules.fromDay}th → day before` : undefined}
          />
        </div>
        <p className="mt-2 text-xs text-slate-500">Every F&amp;O stock&apos;s option chain (OI, OI change, price, volume, bid/ask per strike) is saved at 9:30, 9:45 … 3:30 on every trading day, all month.
          Each evening finished days move to file storage (Supabase Storage, one file a day); the database keeps the last 10.
          {" "}In file storage: {c.archivedDays} days, {c.archivedMb.toFixed(1)} MB of the free 1 GB · in the database: {c.inDatabaseDays} days.</p>
      </section>

      <section className="card">
        <h2 className="card-title mb-3">Open trades</h2>
        {open.length ? (
          <>
            <UnrealisedLine net={unrealised} gross={unrealisedGross} count={open.length} />
            <div className="space-y-2 sm:hidden">
              {open.map((t) => (
                <OpenCard
                  key={t.id}
                  title={<><Link className="text-emerald-600 hover:underline" href={chartHref(t.symbol)}>{t.symbol}</Link> {t.strike} {t.side}</>}
                  badge={<span className="text-xs text-slate-500">exp {day(t.expiry)} · {t.qty} qty</span>}
                  pnl={openNet(t)}
                  pnlSub="after charges"
                  fields={[
                    ["Bought", `${rs(t.entry)} · ${day(t.signalDate)} ${t.signalSlot}`],
                    ["Now", `${rs(t.lastPrice)}${pct(t)}`],
                    ["Highest", rs(t.peak)],
                    ["Stop", <span key="s" className="text-rose-600">{rs(t.entry * rules.stopMult)}</span>],
                  ]}
                />
              ))}
            </div>
            <div className="hidden overflow-x-auto sm:block">
              <table className="tbl">
                <thead><tr><th>Stock</th><th>Option</th><th>Signal</th><th>Bought</th><th>Now</th><th>Highest</th><th>Stop</th><th>Gross</th><th title="If sold at the last price, after all charges">Unrealised (net)</th></tr></thead>
                <tbody>
                  {open.map((t) => (
                    <tr key={t.id}>
                      <td><Link className="font-medium text-emerald-600 hover:underline" href={chartHref(t.symbol)}>{t.symbol}</Link></td>
                      <td>{t.strike} {t.side} · {day(t.expiry)} · {t.qty} qty</td>
                      <td>{day(t.signalDate)} {t.signalSlot}</td>
                      <td>{rs(t.entry)}</td>
                      <td>{rs(t.lastPrice)}<span className="text-xs text-slate-400">{pct(t)}</span></td>
                      <td>{rs(t.peak)}</td>
                      <td className="text-rose-600">{rs(t.entry * rules.stopMult)}</td>
                      <td className={pnlClass(openGross(t) ?? 0)}>{openGross(t) == null ? "—" : inr(openGross(t)!)}</td>
                      <td className={`font-medium ${pnlClass(openNet(t) ?? 0)}`}>{openNet(t) == null ? "—" : inr(openNet(t)!)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        ) : (
          <p className="text-sm text-slate-500">No open trade.</p>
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
          <Segmented size="xs" options={[{ value: "all", label: "CE + PE" }, { value: "CE", label: "CE (bull)" }, { value: "PE", label: "PE (bear)" }]} value={side} onChange={setSide} />
        </div>
        <div>
          <div className="label">Stock</div>
          <input className="input w-32" placeholder="e.g. SBIN" value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
        <p className="ml-auto text-xs text-slate-400">{filtered.length} trades{filtering ? ` of ${data.trades.length}` : ""} · {all.closed} closed · {all.open} open</p>
      </section>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-5">
        <Stat label="Net P&L" value={inr(all.net)} cls={pnlClass(all.net)} sub="closed trades, after charges" />
        <Stat label="Unrealised P&L" value={fOpen.length ? inr(fUnrealised) : "—"} cls={pnlClass(fUnrealised)} sub={fOpen.length ? `${fOpen.length} open, if sold now` : "no open trade"} />
        <Stat label="Net incl. open" value={inr(all.net + fUnrealised)} cls={pnlClass(all.net + fUnrealised)} sub="booked + unrealised" />
        <Stat label="Trades" value={String(all.closed)} sub={all.open ? `${all.open} open` : "closed"} />
        <Stat label="Win rate" value={all.closed ? `${num(all.winRate, 0)}%` : "—"} sub={`${all.wins} wins / ${all.closed - all.wins} losses`} />
        <Stat label="Avg / trade" value={all.closed ? inr(all.avg) : "—"} cls={pnlClass(all.avg)} />
        <Stat label="Best / worst" value={all.closed ? `${inr(all.best)} / ${inr(all.worst)}` : "—"} />
        <Stat label="Profit factor" value={all.profitFactor == null ? (all.closed ? "∞" : "—") : num(all.profitFactor)} sub="money won ÷ money lost" />
        <Stat label="CE (bull) side" value={inr(ce.net)} cls={pnlClass(ce.net)} sub={`${ce.closed} trades, ${num(ce.winRate, 0)}% wins`} />
        <Stat label="PE (bear) side" value={inr(pe.net)} cls={pnlClass(pe.net)} sub={`${pe.closed} trades, ${num(pe.winRate, 0)}% wins`} />
      </div>
      <p className="text-xs text-slate-500">Research (daily data 2020–26, end-of-day version): about break-even overall, ~18% winners; PE side positive and CE side negative in all three tests.</p>

      <section className="card min-w-0">
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <h2 className="card-title mr-2">Trade report</h2>
          <Segmented size="xs" options={[{ value: "all", label: `All (${filtered.length})` }, { value: "open", label: `Open (${all.open})` }, { value: "closed", label: `Closed (${all.closed})` }]} value={show} onChange={(v) => { setShow(v); if (v === "open") setWhy("all"); }} />
          <select aria-label="Exit reason" className="input max-w-44" value={why} onChange={(e) => { setWhy(e.target.value as Why); if (e.target.value !== "all") setShow("closed"); }}>
            <option value="all">Any exit</option>
            {(Object.keys(REASON) as (keyof typeof REASON)[]).map((k) => <option key={k} value={k}>{REASON[k]}</option>)}
          </select>
          <select aria-label="Sort" className="input ml-auto max-w-40" value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
            <option value="new">Newest first</option>
            <option value="old">Oldest first</option>
            <option value="best">Best P&amp;L first</option>
            <option value="worst">Worst P&amp;L first</option>
          </select>
          <button className="btn-secondary" onClick={download} disabled={!list.length}><Download className="size-4" />CSV</button>
        </div>
        <div className="max-h-[640px] overflow-auto">
          <table className="tbl">
            <thead><tr><th>Signal</th><th>Stock</th><th>Net P&amp;L</th><th>Option</th><th>Bought</th><th>Highest</th><th>Exit</th><th>Why</th><th>Level</th><th>OI at level</th></tr></thead>
            <tbody>
              {list.map((t) => (
                <tr key={t.id}>
                  <td>{day(t.signalDate)} {t.signalSlot}</td>
                  <td><Link className="font-medium text-emerald-600 hover:underline" href={chartHref(t.symbol)}>{t.symbol}</Link> <span className={`badge ${t.direction === "bull" ? "badge-green" : "badge-red"}`}>{t.direction === "bull" ? "up" : "down"}</span></td>
                  <td className={`font-medium ${pnlClass(t.pnl ?? openNet(t) ?? 0)}`}>
                    {t.status === "open" ? (openNet(t) == null ? "—" : <span className="italic" title="Open: if sold at the last price, after charges">{inr(openNet(t)!)} <span className="text-xs font-normal text-slate-400">open</span></span>)
                      : t.pnl == null ? "—" : inr(t.pnl)}
                  </td>
                  <td>{t.strike} {t.side} · {day(t.expiry)}</td>
                  <td>{rs(t.entry)}</td>
                  <td>{rs(t.peak)}{t.peak ? ` (${num((t.peak / t.entry - 1) * 100, 0)}%)` : ""}</td>
                  <td>{t.exitPrice == null ? <span className="badge badge-green">Holding</span> : `${rs(t.exitPrice)} · ${day(t.exitDate)} ${t.exitTime}`}</td>
                  <td>{t.exitReason ? REASON[t.exitReason] : "—"}</td>
                  <td>{t.level} · price {num(t.spot, 2)}</td>
                  <td>{t.levelOiPrev.toLocaleString("en-IN")} → {t.levelOiNow.toLocaleString("en-IN")} ({num((t.levelOiNow / t.levelOiPrev - 1) * 100, 0)}%)</td>
                </tr>
              ))}
              {list.length === 0 && <tr><td colSpan={10} className="py-6 text-center text-slate-500">{data.trades.length ? "No trades match these filters." : `No paper trades yet. Signals are looked for from the ${rules.fromDay}th until the day before expiry.`}</td></tr>}
            </tbody>
          </table>
        </div>
      </section>

      <section className="card min-w-0">
        <button type="button" className="card-title text-left" onClick={() => setShowWatch(!showWatch)}>
          {showWatch ? "▾" : "▸"} Today&apos;s watch list ({data.watch?.length ?? 0} stocks within ±{rules.watchPct}% of a level)
        </button>
        {showWatch && (data.watch?.length ? (
          <div className="mt-3 max-h-[480px] overflow-auto">
            <table className="tbl">
              <thead><tr><th>Stock</th><th>Yesterday&apos;s close</th><th>Max Call OI strike</th><th>Distance</th><th>Max Put OI strike</th><th>Distance</th></tr></thead>
              <tbody>
                {data.watch.map((w) => (
                  <tr key={w.symbol}>
                    <td><Link className="font-medium text-emerald-600 hover:underline" href={chartHref(w.symbol)}>{w.symbol}</Link></td>
                    <td>{num(w.prevClose, 2)}</td>
                    <td className={w.watchCall ? "font-medium" : "text-slate-400"}>{w.call?.strike ?? "—"}</td>
                    <td className={w.watchCall ? "" : "text-slate-400"}>{w.call ? `${num(dist(w.prevClose, w.call.strike), 2)}%` : "—"}</td>
                    <td className={w.watchPut ? "font-medium" : "text-slate-400"}>{w.put?.strike ?? "—"}</td>
                    <td className={w.watchPut ? "" : "text-slate-400"}>{w.put ? `${num(dist(w.prevClose, w.put.strike), 2)}%` : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <p className="mt-2 text-sm text-slate-500">The list is made at the first 15-minute close of the day (9:30).</p>)}
      </section>
    </div>
  );
}
