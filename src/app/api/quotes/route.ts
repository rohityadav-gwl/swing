import { getQuotes } from "@/lib/quotes";

/** GET /api/quotes?symbols=TCS,INFY,^NSEI */
export async function GET(req: Request) {
  const symbols = (new URL(req.url).searchParams.get("symbols") ?? "").split(",").map((s) => s.trim().toUpperCase()).filter(Boolean).slice(0, 100);
  return Response.json({ quotes: await getQuotes(symbols) });
}
