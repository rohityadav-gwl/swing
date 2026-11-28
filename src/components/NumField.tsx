"use client";

export function NumField({
  label, value, onChange, step = 1, hint,
}: { label: string; value: number; onChange: (n: number) => void; step?: number; hint?: string }) {
  return (
    <div>
      <label className="label" title={hint}>{label}</label>
      <input className="input" type="number" step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
    </div>
  );
}
