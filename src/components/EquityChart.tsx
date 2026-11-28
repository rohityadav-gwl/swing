"use client";

import { useEffect, useRef } from "react";
import { AreaSeries, ColorType, createChart } from "lightweight-charts";
import { downsample } from "./ui/downsample";

export function EquityChart({ data, height = 260 }: { data: { date: string; value: number }[]; height?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!ref.current || !data.length) return;
    const dark = window.matchMedia("(prefers-color-scheme: dark)").matches;
    const chart = createChart(ref.current, {
      height,
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: "transparent" }, textColor: dark ? "#94a3b8" : "#475569" },
      grid: { vertLines: { visible: false }, horzLines: { color: dark ? "#1e293b" : "#f1f5f9" } },
      rightPriceScale: { borderVisible: false },
      timeScale: { borderVisible: false },
    });
    const up = data[data.length - 1].value >= 0;
    const s = chart.addSeries(AreaSeries, {
      lineColor: up ? "#10b981" : "#f43f5e",
      topColor: up ? "rgba(16,185,129,0.3)" : "rgba(244,63,94,0.3)",
      bottomColor: "rgba(0,0,0,0)",
      lineWidth: 2,
    });
    s.setData(downsample(data).map((d) => ({ time: d.date, value: d.value })));
    chart.timeScale().fitContent();
    return () => chart.remove();
  }, [data, height]);
  if (!data.length) return <p className="text-sm text-slate-500">No trades.</p>;
  return <div ref={ref} style={{ height }} />;
}
