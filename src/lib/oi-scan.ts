import "server-only";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { appState } from "@/db/schema";
import { maxOi, nearestExpiry, type MaxOi } from "@/engine/max-oi";
import { istNow, mapLimit } from "./candles";
import { NseClient } from "./nse-options";

/**
 * Max OI scanner over every F&O stock and the NSE indices, from NSE's free option chain (one request each,
 * a few at a time). The latest scan is kept in app_state, so page loads within a few minutes reuse it.
 */

export const OI_INDICES = ["NIFTY", "BANKNIFTY", "FINNIFTY", "MIDCPNIFTY", "NIFTYNXT50"];
const KEY = "oi-scan";
/** A scan younger than this is reused */
export const OI_SCAN_TTL_MS = 5 * 60_000;

export interface OiRow extends MaxOi {
  symbol: string;
  kind: "index" | "stock";
  expiry: string;
  spot: number;
}

export interface OiScan {
  /** When the scan ran (ISO) and NSE's data time (IST "YYYY-MM-DD HH:MM") */
  at: string;
  nseTime: string;
  seconds: number;
  rows: OiRow[];
  failed: string[];
}

let memory: OiScan | null = null;

export async function lastOiScan(): Promise<OiScan | null> {
  if (!db) return memory;
  const [row] = await db.select().from(appState).where(eq(appState.key, KEY));
  return (row?.value as OiScan | undefined) ?? null;
}

export async function runOiScan(): Promise<OiScan> {
  const started = Date.now();
  const today = istNow().date;
  const nse = new NseClient();
  const stocks = await nse.foStocks();
  // Stock options share one monthly expiry; each index has its own (NIFTY weekly).
  const stockExpiry = nearestExpiry(await nse.expiriesOf(stocks.includes("RELIANCE") ? "RELIANCE" : stocks[0]), today);
  if (!stockExpiry) throw new Error("NSE listed no stock option expiry");
  const jobs = [
    ...OI_INDICES.map((symbol) => ({ symbol, kind: "index" as const })),
    ...stocks.map((symbol) => ({ symbol, kind: "stock" as const })),
  ];
  const failed: string[] = [];
  let nseTime = "";
  const rows = await mapLimit(jobs, 6, async (j): Promise<OiRow | null> => {
    try {
      const expiry = j.kind === "stock" ? stockExpiry : nearestExpiry(await nse.expiriesOf(j.symbol), today);
      if (!expiry) throw new Error("no expiry");
      const c = await nse.oiChain(j.symbol, j.kind === "index" ? "Indices" : "Equity", expiry);
      if (`${c.date} ${c.time}` > nseTime) nseTime = `${c.date} ${c.time}`;
      return { symbol: j.symbol, kind: j.kind, expiry, spot: c.spot, ...maxOi(c.strikes, c.spot) };
    } catch {
      failed.push(j.symbol);
      return null;
    }
  });
  const scan: OiScan = {
    at: new Date().toISOString(), nseTime, seconds: Math.round((Date.now() - started) / 100) / 10,
    rows: rows.filter((r): r is OiRow => r != null), failed,
  };
  if (!scan.rows.length) throw new Error(`NSE returned no option chains (${failed.length} failed)`);
  memory = scan;
  if (db) {
    await db.insert(appState).values({ key: KEY, value: scan, updatedAt: new Date() })
      .onConflictDoUpdate({ target: appState.key, set: { value: scan, updatedAt: new Date() } });
  }
  return scan;
}
