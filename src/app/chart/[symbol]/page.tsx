import { Suspense } from "react";
import { SymbolChart } from "@/components/SymbolChart";

export default function ChartPage({ params, searchParams }: PageProps<"/chart/[symbol]">) {
  return (
    <Suspense fallback={<div className="card h-[480px] animate-pulse" />}>
      <SymbolChart params={params} searchParams={searchParams} />
    </Suspense>
  );
}
