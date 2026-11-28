import { Suspense } from "react";
import { Scanner } from "@/components/Scanner";

export default function ScannerPage() {
  return (
    <Suspense fallback={<div className="h-96 animate-pulse rounded-xl bg-slate-100 dark:bg-slate-900" />}>
      <Scanner />
    </Suspense>
  );
}
