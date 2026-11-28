/** Tiny inline SVG line chart. */
export function Sparkline({ values, width = 120, height = 36, className = "", fluid = false }: { values: number[]; width?: number; height?: number; className?: string; fluid?: boolean }) {
  if (values.length < 2) return null;
  const min = Math.min(...values), max = Math.max(...values);
  const x = (i: number) => (i / (values.length - 1)) * width;
  const y = (v: number) => height - 2 - ((v - min) / (max - min || 1)) * (height - 4);
  const d = values.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join("");
  const up = values[values.length - 1] >= values[0];
  return (
    <svg width={fluid ? "100%" : width} height={height} viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" className={`shrink-0 ${className}`} aria-hidden>
      <path d={`${d}L${width},${height}L0,${height}Z`} className={up ? "fill-emerald-500/10" : "fill-rose-500/10"} />
      <path d={d} fill="none" strokeWidth={1.5} vectorEffect="non-scaling-stroke" className={up ? "stroke-emerald-500" : "stroke-rose-500"} />
    </svg>
  );
}
