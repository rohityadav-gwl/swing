import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { positions } from "@/db/schema";
import { istNow } from "@/lib/candles";
import { listPositions } from "@/lib/positions";

const createSchema = z
  .object({
    symbol: z.string().min(1).transform((s) => s.trim().toUpperCase()),
    company: z.string().default(""),
    industry: z.string().default(""),
    strategy: z.string().default("manual"),
    signalDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish(),
    entryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    entryPrice: z.coerce.number().positive(),
    qty: z.coerce.number().int().positive(),
    stopLoss: z.coerce.number().positive(),
    target: z.coerce.number().positive(),
    notes: z.string().default(""),
  })
  .refine((v) => v.stopLoss < v.entryPrice, { message: "Stop loss must be below the entry price", path: ["stopLoss"] })
  .refine((v) => v.target > v.entryPrice, { message: "Target must be above the entry price", path: ["target"] });

export async function GET() {
  if (!db) return Response.json({ dbEnabled: false, positions: [] });
  return Response.json({ dbEnabled: true, positions: await listPositions() });
}

export async function POST(req: Request) {
  if (!db) return Response.json({ error: "The trade journal needs Postgres (set DATABASE_URL)" }, { status: 400 });
  const parsed = createSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: z.prettifyError(parsed.error) }, { status: 400 });
  const v = parsed.data;
  const [dup] = await db.select({ id: positions.id }).from(positions).where(and(eq(positions.status, "open"), eq(positions.symbol, v.symbol)));
  if (dup) return Response.json({ error: `${v.symbol} already has an open trade (#${dup.id})` }, { status: 409 });
  const [row] = await db
    .insert(positions)
    .values({ ...v, initialStopLoss: v.stopLoss, signalDate: v.signalDate ?? null, entryDate: v.entryDate ?? istNow().date })
    .returning();
  return Response.json({ position: row });
}
