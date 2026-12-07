import { createHash, timingSafeEqual } from "node:crypto";
import { runDailyCheck } from "@/lib/daily-check";
import { inPreCloseWindow } from "@/lib/session";

/**
 * Scheduled job: GET /api/cron/daily?mode=close|preclose|test
 * Called by Vercel Cron (vercel.json) and/or an external scheduler, with "Authorization: Bearer <CRON_SECRET>".
 * It skips the app password (src/proxy.ts), so CRON_SECRET is required.
 */
export const maxDuration = 300;

const digest = (s: string) => createHash("sha256").update(s).digest();

export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return Response.json({ error: "CRON_SECRET is not set" }, { status: 503 });
  if (!timingSafeEqual(digest(req.headers.get("authorization") ?? ""), digest(`Bearer ${secret}`))) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  const url = new URL(req.url);
  const mode = url.searchParams.get("mode") ?? "close";
  if (mode !== "close" && mode !== "preclose" && mode !== "test") return Response.json({ error: `Unknown mode "${mode}"` }, { status: 400 });
  // Pre-close only makes sense 3:00–3:30 PM IST on weekdays (force=1 to try it at other times).
  if (mode === "preclose" && !inPreCloseWindow() && url.searchParams.get("force") !== "1") {
    return Response.json({ mode, sent: false, message: "Outside 3:00–3:30 PM IST on a weekday; skipped" });
  }

  try {
    const result = await runDailyCheck(mode);
    return Response.json(result, { status: result.error ? 500 : 200 });
  } catch (e) {
    console.error("daily check failed", e);
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
