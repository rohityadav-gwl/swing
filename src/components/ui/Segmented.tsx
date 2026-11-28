"use client";

/** Pill-style single choice control. */
export function Segmented<T extends string | number>({
  options, value, onChange, size = "sm",
}: {
  options: { value: T; label: React.ReactNode; title?: string }[];
  value: T | null;
  onChange: (v: T) => void;
  size?: "xs" | "sm";
}) {
  return (
    <div className="inline-flex flex-wrap gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800/70">
      {options.map((o) => (
        <button
          key={String(o.value)}
          type="button"
          title={o.title}
          onClick={() => onChange(o.value)}
          className={`rounded-md font-medium whitespace-nowrap transition-all ${size === "xs" ? "px-2 py-0.5 text-xs" : "px-2.5 py-1 text-xs sm:text-sm"} ${
            value === o.value
              ? "bg-white text-emerald-700 shadow-sm dark:bg-slate-950 dark:text-emerald-400"
              : "text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
