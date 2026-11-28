"use client";

import { CalendarDays } from "lucide-react";
import { Segmented } from "./Segmented";

export interface DateRange { from: string; to: string; preset: string }

const iso = (d: Date) => d.toISOString().slice(0, 10);

export const DATE_PRESETS: { value: string; label: string; range: () => { from: string; to: string } }[] = [
  { value: "1M", label: "1M", range: () => back({ months: 1 }) },
  { value: "3M", label: "3M", range: () => back({ months: 3 }) },
  { value: "6M", label: "6M", range: () => back({ months: 6 }) },
  { value: "YTD", label: "YTD", range: () => ({ from: `${new Date().getFullYear()}-01-01`, to: iso(new Date()) }) },
  { value: "1Y", label: "1Y", range: () => back({ years: 1 }) },
  { value: "3Y", label: "3Y", range: () => back({ years: 3 }) },
  { value: "5Y", label: "5Y", range: () => back({ years: 5 }) },
  { value: "2017", label: "Since 2017", range: () => ({ from: "2017-01-01", to: iso(new Date()) }) },
];

function back({ months = 0, years = 0 }) {
  const d = new Date();
  d.setMonth(d.getMonth() - months);
  d.setFullYear(d.getFullYear() - years);
  return { from: iso(d), to: iso(new Date()) };
}

export function presetRange(preset: string): DateRange {
  const p = DATE_PRESETS.find((x) => x.value === preset) ?? DATE_PRESETS[5];
  return { ...p.range(), preset: p.value };
}

/** Quick presets + editable from/to. Editing a date switches to "Custom". */
export function DateRangePicker({ value, onChange }: { value: DateRange; onChange: (v: DateRange) => void }) {
  const days = Math.round((new Date(value.to).getTime() - new Date(value.from).getTime()) / 86400000);
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <span className="label mb-0 flex items-center gap-1"><CalendarDays className="size-3.5" /> Period</span>
        <span className="text-xs text-slate-400">
          {value.preset === "custom" ? "Custom · " : ""}
          {days >= 365 ? `${(days / 365).toFixed(1)} yrs` : `${days} days`}
        </span>
      </div>
      <Segmented
        size="xs"
        options={DATE_PRESETS.map((p) => ({ value: p.value, label: p.label }))}
        value={value.preset}
        onChange={(v) => onChange(presetRange(v))}
      />
      <div className="grid grid-cols-2 gap-2">
        <input aria-label="From date" className="input" type="date" value={value.from} max={value.to} onChange={(e) => e.target.value && onChange({ ...value, from: e.target.value, preset: "custom" })} />
        <input aria-label="To date" className="input" type="date" value={value.to} min={value.from} onChange={(e) => e.target.value && onChange({ ...value, to: e.target.value, preset: "custom" })} />
      </div>
    </div>
  );
}
