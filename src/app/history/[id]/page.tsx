import { Suspense } from "react";
import { HistoryRun } from "@/components/HistoryRun";

export default function RunPage({ params }: PageProps<"/history/[id]">) {
  return (
    <Suspense fallback={<div className="card h-40 animate-pulse" />}>
      <HistoryRun params={params} />
    </Suspense>
  );
}
