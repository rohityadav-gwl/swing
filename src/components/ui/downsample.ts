/**
 * Thin a time series to at most `max` points (keeps the last point of each bucket and the final point),
 * so multi-year daily data fits a chart without hitting lightweight-charts' minimum bar spacing.
 */
export function downsample<T>(rows: T[], max = 600): T[] {
  if (rows.length <= max) return rows;
  const step = Math.ceil(rows.length / max);
  const out: T[] = [];
  for (let i = step - 1; i < rows.length; i += step) out.push(rows[i]);
  if (out.at(-1) !== rows.at(-1)) out.push(rows[rows.length - 1]);
  return out;
}
