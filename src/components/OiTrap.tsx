"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { Stat } from "./OptionsPaper";
import { useApi } from "./ui/useApi";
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
  exitReason: "stop" | "no-momentum" | "expiry" | null;
  pnl: number | null;
}
interface Level { strike: number; oi: number }
interface Watch { symbol: string; prevClose: number; call: Level | null; put: Level | null; watchCall: boolean; watchPut: boolean; lot: number }
interface Data {
  dbEnabled: boolean;
  today: string;
  trades: Trade[];
  rules: { watchPct: number; oiKeep: number; fromDay: number; otmSteps: number; stopMult: number; noMomentumDays: number; dayCloseAt: string; expiryExitAt: string };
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
const REASON = { stop: "50% stop", "no-momentum": "No momentum (day 2)", expiry: "Expiry day" } as const;
const openPnl = (t: Trade) => (t.lastPrice == null ? null : (t.lastPrice - t.entry) * t.qty);

function sideStats(trades: Trade[]) {
  const closed = trades.filter((t) => t.status === "closed");
  const net = closed.reduce((a, t) => a + (t.pnl ?? 0), 0);
  const wins = closed.filter((t) => (t.pnl ?? 0) > 0).length;
  return { closed: closed.length, open: trades.length - closed.length, net, wins, winRate: closed.length ? (wins / closed.length) * 100 : 0, avg: closed.length ? net / closed.length : 0 };
}

export function OiTrap() {
  const { data, error } = useApi<Data>("/api/options/oi-trap", { refreshMs: 60_000 });
  const [showWatch, setShowWatch] = useState(false);
  const all = useMemo(() => sideStats(data?.trades ?? []), [data]);
  const ce = useMemo(() => sideStats((data?.trades ?? []).filter((t) => t.side === "CE")), [data]);
  const pe = useMemo(() => sideStats((data?.trades ?? []).filter((t) => t.side === "PE")), [data]);

  if (error && !data) return <div className="card text-sm text-rose-600">{error}</div>;
  if (!data) return <div className="card h-40 animate-pulse" />;
  if (!data.dbEnabled) return <div className="card text-sm text-slate-500">Paper trading needs Postgres. Set DATABASE_URL (see README).</div>;

  const { rules, collection: c, base } = data;
  const open = data.trades.filter((t) => t.status === "open");
  const trades = [...data.trades].sort((a, b) => (b.signalDate + b.signalSlot).localeCompare(a.signalDate + a.signalSlot));

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-lg font-semibold">OI trap · F&amp;O stocks · data collection + paper trading</h1>
        <p className="text-sm text-slate-500">
          From the {rules.fromDay}th until the day before the monthly expiry, on every 15-minute candle close: a stock that closed yesterday within ±{rules.watchPct}% of
          its max Call OI (or Put OI) strike crosses that strike, and the OI there has fallen {Math.round((1 - rules.oiKeep) * 100)}%+ since yesterday → buy the CE
          (or PE) {rules.otmSteps ? `${rules.otmSteps} strike${rules.otmSteps > 1 ? "s" : ""} out of the money (from 17 Dec; ATM before)` : "at the money"}, 1 lot. Exits: premium down {Math.round((1 - rules.stopMult) * 100)}% · not above the entry at {rules.dayCloseAt} on the {rules.noMomentumDays}nd trading day ·
          expiry day {rules.expiryExitAt}. No target. Bought at the ask, sold at the bid, all charges. Paper only: no real orders.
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
          <table className="tbl">
            <thead><tr><th>Stock</th><th>Option</th><th>Signal</th><th>Bought</th><th>Now</th><th>Highest</th><th>P&amp;L now</th><th>Stop</th></tr></thead>
            <tbody>
              {open.map((t) => (
                <tr key={t.id}>
                  <td><Link className="font-medium text-emerald-600 hover:underline" href={chartHref(t.symbol)}>{t.symbol}</Link></td>
                  <td>{t.strike} {t.side} · {day(t.expiry)} · {t.qty} qty</td>
                  <td>{day(t.signalDate)} {t.signalSlot}</td>
                  <td>{rs(t.entry)}</td>
                  <td>{rs(t.lastPrice)}</td>
                  <td>{rs(t.peak)}</td>
                  <td className={pnlClass(openPnl(t) ?? 0)}>{openPnl(t) == null ? "—" : inr(openPnl(t)!)}</td>
                  <td className="text-rose-600">{rs(t.entry * rules.stopMult)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="text-sm text-slate-500">No open trade.</p>
        )}
      </section>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6">
        <Stat label="Net P&L" value={inr(all.net)} cls={pnlClass(all.net)} sub="closed trades, after charges" />
        <Stat label="Trades" value={String(all.closed)} sub={all.open ? `${all.open} open` : undefined} />
        <Stat label="Win rate" value={all.closed ? `${num(all.winRate, 0)}%` : "—"} sub={`${all.wins} wins`} />
        <Stat label="Avg / trade" value={all.closed ? inr(all.avg) : "—"} cls={pnlClass(all.avg)} />
        <Stat label="CE (bull) side" value={inr(ce.net)} cls={pnlClass(ce.net)} sub={`${ce.closed} trades, ${num(ce.winRate, 0)}% wins`} />
        <Stat label="PE (bear) side" value={inr(pe.net)} cls={pnlClass(pe.net)} sub={`${pe.closed} trades, ${num(pe.winRate, 0)}% wins`} />
      </div>
      <p className="text-xs text-slate-500">Research (daily data 2020–26, end-of-day version): about break-even overall, ~18% winners; PE side positive and CE side negative in all three tests.</p>

      <section className="card min-w-0">
        <h2 className="card-title mb-3">Trade report</h2>
        <div className="max-h-[640px] overflow-auto">
          <table className="tbl">
            <thead><tr><th>Signal</th><th>Stock</th><th>Level</th><th>OI at level</th><th>Option</th><th>Bought</th><th>Highest</th><th>Exit</th><th>Why</th><th>Net P&amp;L</th></tr></thead>
            <tbody>
              {trades.map((t) => (
                <tr key={t.id}>
                  <td>{day(t.signalDate)} {t.signalSlot}</td>
                  <td><Link className="font-medium text-emerald-600 hover:underline" href={chartHref(t.symbol)}>{t.symbol}</Link> <span className={`badge ${t.direction === "bull" ? "badge-green" : "badge-red"}`}>{t.direction === "bull" ? "up" : "down"}</span></td>
                  <td>{t.level} · price {num(t.spot, 2)}</td>
                  <td>{t.levelOiPrev.toLocaleString("en-IN")} → {t.levelOiNow.toLocaleString("en-IN")} ({num((t.levelOiNow / t.levelOiPrev - 1) * 100, 0)}%)</td>
                  <td>{t.strike} {t.side} · {day(t.expiry)}</td>
                  <td>{rs(t.entry)}</td>
                  <td>{rs(t.peak)}{t.peak ? ` (${num((t.peak / t.entry - 1) * 100, 0)}%)` : ""}</td>
                  <td>{t.exitPrice == null ? <span className="badge badge-green">Holding</span> : `${rs(t.exitPrice)} · ${day(t.exitDate)} ${t.exitTime}`}</td>
                  <td>{t.exitReason ? REASON[t.exitReason] : "—"}</td>
                  <td className={`font-medium ${pnlClass(t.pnl ?? 0)}`}>{t.pnl == null ? "—" : inr(t.pnl)}</td>
                </tr>
              ))}
              {trades.length === 0 && <tr><td colSpan={10} className="py-6 text-center text-slate-500">No paper trades yet. Signals are looked for from the {rules.fromDay}th until the day before expiry.</td></tr>}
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
