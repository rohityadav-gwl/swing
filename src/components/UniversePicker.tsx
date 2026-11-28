"use client";

import { useEffect, useState } from "react";
import { Layers } from "lucide-react";
import { INDICES } from "@/lib/indices";
import { Segmented } from "./ui/Segmented";

export interface Universe {
  index: string;
  sectors: string[];
}

const QUICK = ["NIFTY50", "NIFTY100", "NIFTY200", "NIFTY500"];

/** Index quick-chips + full index list + sector (industry) multi-select with counts. */
export function UniversePicker({ value, onChange, compact = false }: { value: Universe; onChange: (u: Universe) => void; compact?: boolean }) {
  const crypto = value.index === "CRYPTO";
  const [loaded, setLoaded] = useState<{ index: string; sectors: { name: string; count: number }[]; total: number; error: string | null } | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/indices?index=${value.index}`)
      .then((r) => r.json())
      .then((d) => {
        if (cancelled) return;
        if (d.error) setLoaded({ index: value.index, sectors: [], total: 0, error: d.error });
        else setLoaded({ index: value.index, sectors: d.sectors, total: d.constituents.length, error: null });
      })
      .catch((e) => !cancelled && setLoaded({ index: value.index, sectors: [], total: 0, error: e.message }));
    return () => {
      cancelled = true;
    };
  }, [value.index]);

  const loading = loaded?.index !== value.index;
  const sectors = loading ? [] : loaded.sectors;
  const total = loading ? 0 : loaded.total;
  const selectedCount = value.sectors.length ? sectors.filter((s) => value.sectors.includes(s.name)).reduce((a, s) => a + s.count, 0) : total;
  const toggle = (name: string) =>
    onChange({ ...value, sectors: value.sectors.includes(name) ? value.sectors.filter((s) => s !== name) : [...value.sectors, name] });
  const short = (code: string) => INDICES.find((i) => i.code === code)!.name.replace("NIFTY ", "");

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <span className="label mb-0 flex items-center gap-1"><Layers className="size-3.5" /> {crypto ? "Coins" : "Universe"}</span>
        <span className="text-xs text-slate-400">{loading ? "…" : `${selectedCount} ${crypto ? (selectedCount === 1 ? "coin" : "coins") : "stocks"}`}</span>
      </div>
      {crypto ? (
        <div className="space-y-1.5">
          <div className="flex flex-wrap gap-1.5">
            {loading && Array.from({ length: 3 }, (_, i) => <span key={i} className="h-7 w-24 animate-pulse rounded-full bg-slate-100 dark:bg-slate-800" />)}
            {sectors.map((s) => {
              const on = !value.sectors.length || value.sectors.includes(s.name);
              // Empty selection = all coins. Clicking a coin while all are on selects only the others.
              const next = () => {
                const current = value.sectors.length ? value.sectors : sectors.map((x) => x.name);
                const out = current.includes(s.name) ? current.filter((x) => x !== s.name) : [...current, s.name];
                onChange({ ...value, sectors: out.length === sectors.length ? [] : out.length ? out : current });
              };
              return (
                <button
                  key={s.name}
                  type="button"
                  aria-pressed={on}
                  onClick={next}
                  className={`chip px-3 py-1 text-sm ${on ? "border-emerald-600 bg-emerald-600 text-white" : "border-slate-300 text-slate-500 hover:border-emerald-500 dark:border-slate-700 dark:text-slate-400"}`}
                >
                  {s.name}
                </button>
              );
            })}
          </div>
          <p className="text-xs text-slate-400">USDT perpetual futures. Gold coin = PAXG (same as XAUT: 1 coin = 1 oz gold). Click to include or leave out a coin.</p>
          {loaded?.error && !loading && <p className="text-xs text-rose-600">{loaded.error}</p>}
        </div>
      ) : (
      <>
      <div className="flex flex-wrap items-center gap-2">
        <Segmented
          size="xs"
          options={QUICK.map((c) => ({ value: c, label: `NIFTY ${short(c)}` }))}
          value={QUICK.includes(value.index) ? value.index : null}
          onChange={(index) => onChange({ index, sectors: [] })}
        />
        <select
          aria-label="More indices"
          className={`input w-auto py-1 text-xs ${!QUICK.includes(value.index) ? "border-emerald-500 text-emerald-700 dark:text-emerald-400" : ""}`}
          value={QUICK.includes(value.index) ? "" : value.index}
          onChange={(e) => e.target.value && onChange({ index: e.target.value, sectors: [] })}
        >
          <option value="">More indices…</option>
          <optgroup label="Broad market">
            {INDICES.filter((i) => i.group === "broad" && !QUICK.includes(i.code)).map((i) => <option key={i.code} value={i.code}>{i.name}</option>)}
          </optgroup>
          <optgroup label="Sectoral indices">
            {INDICES.filter((i) => i.group === "sector").map((i) => <option key={i.code} value={i.code}>{i.name}</option>)}
          </optgroup>
        </select>
      </div>
      {!compact && (
        <div>
          <div className="mb-1 flex items-center justify-between">
            <span className="text-xs text-slate-500">Sectors {value.sectors.length ? `(${value.sectors.length} selected)` : "(all)"}</span>
            {value.sectors.length > 0 && <button className="text-xs text-emerald-600" onClick={() => onChange({ ...value, sectors: [] })}>clear</button>}
          </div>
          {loaded?.error && !loading && <p className="text-xs text-rose-600">{loaded.error}</p>}
          <div className="flex max-h-40 flex-wrap gap-1.5 overflow-y-auto">
            {loading && Array.from({ length: 8 }, (_, i) => <span key={i} className="h-6 w-20 animate-pulse rounded-full bg-slate-100 dark:bg-slate-800" />)}
            {sectors.map((s) => {
              const on = value.sectors.includes(s.name);
              return (
                <button
                  key={s.name}
                  onClick={() => toggle(s.name)}
                  className={`chip ${on ? "border-emerald-600 bg-emerald-600 text-white" : "border-slate-300 text-slate-600 hover:border-emerald-500 dark:border-slate-700 dark:text-slate-300"}`}
                >
                  {s.name} <span className="opacity-60">{s.count}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}
      </>
      )}
    </div>
  );
}
