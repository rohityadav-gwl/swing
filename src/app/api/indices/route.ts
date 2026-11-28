import { INDICES } from "@/lib/indices";
import { getConstituents } from "@/lib/nse";

/** GET /api/indices → all indices; ?index=CODE also returns its constituents and sector counts. */
export async function GET(req: Request) {
  const code = new URL(req.url).searchParams.get("index");
  if (!code) return Response.json({ indices: INDICES });
  try {
    const constituents = await getConstituents(code);
    const counts = new Map<string, number>();
    for (const c of constituents) counts.set(c.industry, (counts.get(c.industry) ?? 0) + 1);
    const sectors = [...counts].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count);
    return Response.json({ indices: INDICES, constituents, sectors });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 502 });
  }
}
