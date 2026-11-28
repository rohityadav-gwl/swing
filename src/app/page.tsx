import { Suspense } from "react";
import { Dashboard } from "@/components/dashboard/Dashboard";

export default function Home() {
  return (
    <Suspense fallback={<div className="h-96 animate-pulse rounded-xl bg-slate-100 dark:bg-slate-900" />}>
      <Dashboard />
    </Suspense>
  );
}
