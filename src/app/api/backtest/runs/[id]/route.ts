import { eq } from "drizzle-orm";
import { db } from "@/db";
import { backtestRuns } from "@/db/schema";
import { parseId } from "@/lib/http";

export async function GET(_req: Request, ctx: RouteContext<"/api/backtest/runs/[id]">) {
  if (!db) return Response.json({ error: "Database not configured" }, { status: 404 });
  const id = parseId((await ctx.params).id);
  if (id == null) return Response.json({ error: "Not found" }, { status: 404 });
  const [run] = await db.select().from(backtestRuns).where(eq(backtestRuns.id, id));
  if (!run) return Response.json({ error: "Not found" }, { status: 404 });
  return Response.json(run);
}

export async function DELETE(_req: Request, ctx: RouteContext<"/api/backtest/runs/[id]">) {
  if (!db) return Response.json({ error: "Database not configured" }, { status: 404 });
  const id = parseId((await ctx.params).id);
  if (id == null) return Response.json({ error: "Invalid id" }, { status: 400 });
  await db.delete(backtestRuns).where(eq(backtestRuns.id, id));
  return Response.json({ ok: true });
}
