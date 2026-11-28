import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { positions } from "@/db/schema";
import { istNow } from "@/lib/candles";
import { parseId } from "@/lib/http";
import { getPosition } from "@/lib/positions";

const patchSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("close"),
    exitPrice: z.coerce.number().positive(),
    exitDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    exitReason: z.enum(["target", "stop", "manual"]).default("manual"),
  }),
  z.object({
    action: z.literal("update"),
    stopLoss: z.coerce.number().positive().optional(),
    target: z.coerce.number().positive().optional(),
    notes: z.string().optional(),
  }),
  z.object({ action: z.literal("reopen") }),
]);

export async function PATCH(req: Request, ctx: RouteContext<"/api/positions/[id]">) {
  if (!db) return Response.json({ error: "Database not configured" }, { status: 400 });
  const id = parseId((await ctx.params).id);
  if (id == null) return Response.json({ error: "Invalid id" }, { status: 400 });
  const pos = await getPosition(id);
  if (!pos) return Response.json({ error: "Not found" }, { status: 404 });
  const parsed = patchSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: z.prettifyError(parsed.error) }, { status: 400 });
  const b = parsed.data;

  if (b.action === "close") {
    if (pos.status === "closed") return Response.json({ error: "Already closed" }, { status: 409 });
    const exitDate = b.exitDate ?? istNow().date;
    if (exitDate < pos.entryDate) return Response.json({ error: `Exit date ${exitDate} is before the entry date ${pos.entryDate}` }, { status: 400 });
    const [row] = await db
      .update(positions)
      .set({ status: "closed", exitPrice: b.exitPrice, exitDate, exitReason: b.exitReason })
      .where(eq(positions.id, id))
      .returning();
    return Response.json({ position: row });
  }
  if (b.action === "reopen") {
    if (pos.status === "open") return Response.json({ position: pos });
    const [dup] = await db.select({ id: positions.id }).from(positions).where(and(eq(positions.status, "open"), eq(positions.symbol, pos.symbol)));
    if (dup) return Response.json({ error: `${pos.symbol} already has an open trade (#${dup.id})` }, { status: 409 });
    const [row] = await db.update(positions).set({ status: "open", exitPrice: null, exitDate: null, exitReason: null }).where(eq(positions.id, id)).returning();
    return Response.json({ position: row });
  }
  const stopLoss = b.stopLoss ?? pos.stopLoss;
  const target = b.target ?? pos.target;
  if (target <= stopLoss) return Response.json({ error: "Target must be above the stop loss" }, { status: 400 });
  const levelsChanged = stopLoss !== pos.stopLoss || target !== pos.target;
  const [row] = await db
    .update(positions)
    .set({ stopLoss, target, notes: b.notes ?? pos.notes, ...(levelsChanged && { levelsChangedOn: istNow().date }) })
    .where(eq(positions.id, id))
    .returning();
  return Response.json({ position: row });
}

export async function DELETE(_req: Request, ctx: RouteContext<"/api/positions/[id]">) {
  if (!db) return Response.json({ error: "Database not configured" }, { status: 400 });
  const id = parseId((await ctx.params).id);
  if (id == null) return Response.json({ error: "Invalid id" }, { status: 400 });
  await db.delete(positions).where(eq(positions.id, id));
  return Response.json({ ok: true });
}
