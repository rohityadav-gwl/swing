"use client";

import { useEffect, useRef } from "react";
import {
  CandlestickSeries, ColorType, createChart, createSeriesMarkers, LineSeries, LineStyle,
  type SeriesMarker, type Time,
} from "lightweight-charts";
import type { Candle } from "@/lib/types";

export interface ChartTrade {
  entryDate: string;
  exitDate?: string;
  entry: number;
  stopLoss: number;
  target: number;
  label?: string;
}

const isDark = () => typeof window !== "undefined" && window.matchMedia("(prefers-color-scheme: dark)").matches;

export interface ChartOverlay {
  id: string;
  label: string;
  color: string;
  points: { time: string; value: number }[];
}

export function PriceChart({
  candles, overlays, trades, skipped = [], levels, height = 480,
}: {
  candles: Candle[];
  overlays: ChartOverlay[];
  trades: ChartTrade[];
  /** Setups rejected by a filter: drawn as grey markers */
  skipped?: { date: string; label: string }[];
  /** Draw entry / SL / target lines for one trade */
  levels?: ChartTrade | null;
  height?: number;
}) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!ref.current) return;
    const dark = isDark();
    const chart = createChart(ref.current, {
      height,
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: "transparent" }, textColor: dark ? "#94a3b8" : "#475569" },
      grid: { vertLines: { color: dark ? "#1e293b" : "#f1f5f9" }, horzLines: { color: dark ? "#1e293b" : "#f1f5f9" } },
      timeScale: { borderVisible: false },
      rightPriceScale: { borderVisible: false },
    });
    const cs = chart.addSeries(CandlestickSeries, {
      upColor: "#10b981", downColor: "#f43f5e", wickUpColor: "#10b981", wickDownColor: "#f43f5e", borderVisible: false,
    });
    cs.setData(candles.map((c) => ({ time: c.date, open: c.open, high: c.high, low: c.low, close: c.close })));
    for (const o of overlays) {
      const line = chart.addSeries(LineSeries, { color: o.color, lineWidth: 2, priceLineVisible: false, lastValueVisible: false, title: o.label });
      line.setData(o.points);
    }

    const markers: SeriesMarker<Time>[] = [];
    for (const t of trades) {
      markers.push({ time: t.entryDate, position: "belowBar", color: "#2563eb", shape: "arrowUp", text: t.label ?? "Buy" });
      if (t.exitDate) markers.push({ time: t.exitDate, position: "aboveBar", color: "#64748b", shape: "arrowDown", text: "Exit" });
    }
    for (const s of skipped) markers.push({ time: s.date, position: "belowBar", color: "#94a3b8", shape: "circle", text: s.label });
    markers.sort((a, b) => String(a.time).localeCompare(String(b.time)));
    createSeriesMarkers(cs, markers);

    if (levels) {
      cs.createPriceLine({ price: levels.entry, color: "#2563eb", lineWidth: 1, lineStyle: LineStyle.Dashed, title: "Entry" });
      cs.createPriceLine({ price: levels.stopLoss, color: "#f43f5e", lineWidth: 1, lineStyle: LineStyle.Dashed, title: "SL" });
      cs.createPriceLine({ price: levels.target, color: "#10b981", lineWidth: 1, lineStyle: LineStyle.Dashed, title: "Target" });
    }
    chart.timeScale().fitContent();
    return () => chart.remove();
  }, [candles, overlays, trades, skipped, levels, height]);

  return <div ref={ref} style={{ height }} />;
}
