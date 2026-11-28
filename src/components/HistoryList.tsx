"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { inr, num, pnlClass } from "@/lib/format";

interface Run {
  id: number;
  createdAt: string;
  label: string;
  summary: { trades: number; winRate: number; totalPnl: number; avgR: number; profitFactor: number | null };
}

export function HistoryList() {
  const [data, setData] = useState<{ runs: Run[]; dbEnabled: boolean } | null>(null);
  const load = () => fetch("/api/backtest/runs").then((r) => r.json()).then(setData);
  useEffect(() => { load(); }, []);

  async function remove(id: number) {
    if (!confirm(`Delete run #${id}?`)) return;
    await fetch(`/api/backtest/runs/${id}`, { method: "DELETE" });
    load();
  }

  if (!data) return <div className="card h-40 animate-pulse" />;
  if (!data.dbEnabled)
    return <div className="card text-sm text-slate-500">Saving backtests needs Postgres. Set DATABASE_URL in .env.local (see README).</div>;
  return (
    <div className="card overflow-x-auto">
      <h1 className="mb-3 text-lg font-semibold">Saved backtests</h1>
      <table className="tbl">
        <thead><tr><th>#</th><th>Run</th><th>Date</th><th>Trades</th><th>Win %</th><th>Avg R</th><th>PF</th><th>P&amp;L</th><th /></tr></thead>
        <tbody>
          {data.runs.map((r) => (
            <tr key={r.id}>
              <td>{r.id}</td>
              <td><Link className="text-emerald-600 hover:underline" href={`/history/${r.id}`}>{r.label}</Link></td>
              <td className="text-xs text-slate-500">{new Date(r.createdAt).toLocaleString("en-IN")}</td>
              <td>{r.summary.trades}</td>
              <td>{num(r.summary.winRate, 1)}</td>
              <td className={pnlClass(r.summary.avgR)}>{num(r.summary.avgR)}</td>
              <td>{r.summary.profitFactor == null ? "∞" : num(r.summary.profitFactor)}</td>
              <td className={pnlClass(r.summary.totalPnl)}>{inr(r.summary.totalPnl)}</td>
              <td><button className="text-xs text-rose-600" onClick={() => remove(r.id)}>delete</button></td>
            </tr>
          ))}
          {data.runs.length === 0 && <tr><td colSpan={9} className="py-6 text-center text-slate-500">No runs yet.</td></tr>}
        </tbody>
      </table>
    </div>
  );
}
