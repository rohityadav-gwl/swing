import { cronAuthError } from "@/lib/cron-auth";
import { oiArchive } from "@/lib/oi-trap";

/**
 * Evening job: GET /api/cron/oi-archive (Vercel Cron, vercel.json), with "Authorization: Bearer <CRON_SECRET>".
 * Moves finished days' OI snapshots to Supabase Storage and keeps only the last 10 days in the database.
 */
export const maxDuration = 300;

export async function GET(req: Request) {
  const denied = cronAuthError(req);
  if (denied) return denied;
  try {
    const result = await oiArchive();
    if (result.error) console.error("oi archive failed", result.error);
    return Response.json(result, { status: result.error ? 500 : 200 });
  } catch (e) {
    console.error("oi archive failed", e);
    return Response.json({ ok: false, error: (e as Error).message }, { status: 500 });
  }
}
