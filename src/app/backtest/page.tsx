import { Suspense } from "react";
import { Backtester } from "@/components/Backtester";

export default function BacktestPage() {
  // Suspense: default dates use `new Date()`, so render per request instead of at prerender.
  return (
    <Suspense fallback={<div className="card h-96 animate-pulse" />}>
      <Backtester />
    </Suspense>
  );
}
