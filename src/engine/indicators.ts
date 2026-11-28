/** Simple moving average; null until `period` values are available. */
export function sma(values: number[], period: number): (number | null)[] {
  const out: (number | null)[] = new Array(values.length).fill(null);
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= period) sum -= values[i - period];
    if (i >= period - 1) out[i] = sum / period;
  }
  return out;
}

/** Turn an indicator series into chart points, skipping warm-up nulls. */
export function toPoints(dates: string[], values: (number | null)[]) {
  const out: { time: string; value: number }[] = [];
  values.forEach((v, i) => v != null && out.push({ time: dates[i], value: v }));
  return out;
}

/** Exponential moving average (seeded with the SMA of the first `period` values). */
export function ema(values: number[], period: number): (number | null)[] {
  const out: (number | null)[] = new Array(values.length).fill(null);
  if (values.length < period) return out;
  const k = 2 / (period + 1);
  let e = values.slice(0, period).reduce((a, v) => a + v, 0) / period;
  out[period - 1] = e;
  for (let i = period; i < values.length; i++) out[i] = e = values[i] * k + e * (1 - k);
  return out;
}

/** Wilder's RSI. */
export function rsi(values: number[], period: number): (number | null)[] {
  const out: (number | null)[] = new Array(values.length).fill(null);
  let gain = 0, loss = 0;
  for (let i = 1; i < values.length; i++) {
    const d = values[i] - values[i - 1];
    const g = Math.max(d, 0), l = Math.max(-d, 0);
    if (i <= period) {
      gain += g / period;
      loss += l / period;
      if (i < period) continue;
    } else {
      gain = (gain * (period - 1) + g) / period;
      loss = (loss * (period - 1) + l) / period;
    }
    out[i] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
  }
  return out;
}

/** Highest value of the `period` bars BEFORE bar i (excludes bar i). */
export function priorHighest(values: number[], period: number): (number | null)[] {
  return values.map((_, i) => (i < period ? null : Math.max(...values.slice(i - period, i))));
}

/** Average True Range as a simple average of true range over `period` bars. */
export function atr(c: { high: number; low: number; close: number }[], period: number): (number | null)[] {
  const tr = c.map((x, i) => (i ? Math.max(x.high - x.low, Math.abs(x.high - c[i - 1].close), Math.abs(x.low - c[i - 1].close)) : x.high - x.low));
  return sma(tr, period);
}

/** Lowest value of the `period` bars BEFORE bar i (excludes bar i). */
export function priorLowest(values: number[], period: number): (number | null)[] {
  return values.map((_, i) => (i < period ? null : Math.min(...values.slice(i - period, i))));
}
