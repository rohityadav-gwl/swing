import { sma } from "@/engine/indicators";
import type { Candle } from "@/engine/types";

export const day = (i: number) => new Date(Date.UTC(2024, 0, 1 + i)).toISOString().slice(0, 10);

/** Steady uptrend; SMA50 rises underneath. */
export function uptrend(n: number): Candle[] {
  return Array.from({ length: n }, (_, i) => {
    const c = 100 + i * 0.5;
    return { date: day(i), open: c - 0.2, high: c + 0.5, low: c - 0.5, close: c, volume: 1 };
  });
}

/** Replace bar i with a green candle bouncing off the SMA. */
export function bounceAt(c: Candle[], i: number, green = true) {
  const s = sma(c.map((x) => x.close), 50)[i]!;
  c[i] = green
    ? { date: day(i), open: s + 0.3, low: s - 0.2, high: s + 2, close: s + 1.5, volume: 1 }
    : { date: day(i), open: s + 1.5, low: s - 0.2, high: s + 2, close: s + 0.3, volume: 1 };
  return s;
}
