/** Link to a symbol's chart page, optionally with strategy settings (`strategy=…&p.x=…&e.y=…`) and a day to focus. */
export function chartHref(symbol: string, opts: { query?: string; focus?: string | null } = {}): string {
  const q = new URLSearchParams(opts.query ?? "");
  if (opts.focus) q.set("focus", opts.focus);
  const s = q.toString();
  return `/chart/${encodeURIComponent(symbol)}${s ? `?${s}` : ""}`;
}

/** Chart query for a saved plan (strategy, its params and execution settings), as the candles API reads it. */
export function planQuery(plan: { strategy: string; params: Record<string, number>; exec: Record<string, number> }): string {
  const q = new URLSearchParams({ strategy: plan.strategy });
  for (const [k, v] of Object.entries(plan.params)) q.set(`p.${k}`, String(v));
  for (const [k, v] of Object.entries(plan.exec)) q.set(`e.${k}`, String(v));
  return q.toString();
}
