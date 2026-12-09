import { lastOiScan, OI_SCAN_TTL_MS, runOiScan } from "@/lib/oi-scan";

/**
 * Max OI scan of every F&O stock and index: GET /api/oi-scan (?refresh=1 forces a new scan).
 * A scan younger than 5 minutes is reused; a new one takes a few seconds (about 225 NSE requests).
 */
export const maxDuration = 60;

export async function GET(req: Request) {
  const refresh = new URL(req.url).searchParams.get("refresh") === "1";
  const last = await lastOiScan().catch(() => null);
  if (last && !refresh && Date.now() - Date.parse(last.at) < OI_SCAN_TTL_MS) return Response.json(last);
  try {
    return Response.json(await runOiScan());
  } catch (e) {
    const error = `NSE scan failed: ${(e as Error).message}`;
    // Keep showing the last scan, with the error.
    return last ? Response.json({ ...last, error }) : Response.json({ error }, { status: 502 });
  }
}
