import { desc } from "drizzle-orm";
import { db } from "@/db";
import { backtestRuns } from "@/db/schema";

export async function GET() {
  if (!db) return Response.json({ runs: [], dbEnabled: false });
  const runs = await db
    .select({ id: backtestRuns.id, createdAt: backtestRuns.createdAt, label: backtestRuns.label, strategy: backtestRuns.strategy, summary: backtestRuns.summary })
    .from(backtestRuns)
    .orderBy(desc(backtestRuns.createdAt))
    .limit(100);
  // Drop the equity curve from the list payload.
  return Response.json({
    dbEnabled: true,
    runs: runs.map((r) => {
      const rest = { ...(r.summary as Record<string, unknown>) };
      delete rest.equity;
      delete rest.bySymbol;
      delete rest.filterCounts;
      delete rest.benchmark;
      return { ...r, summary: rest };
    }),
  });
}
