import "server-only";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { indexConstituents } from "@/db/schema";
import { CRYPTO_UNIVERSE } from "./crypto";
import { getIndex } from "./indices";
import type { Constituent } from "./types";

const BASE = "https://archives.nseindia.com/content/indices/";
const TTL_MS = 24 * 60 * 60 * 1000;
const memory = new Map<string, { at: number; rows: Constituent[] }>();

function parseCsv(text: string): Constituent[] {
  const lines = text.trim().split(/\r?\n/);
  const header = lines.shift()?.split(",").map((h) => h.trim()) ?? [];
  const iCompany = header.indexOf("Company Name");
  const iIndustry = header.indexOf("Industry");
  const iSymbol = header.indexOf("Symbol");
  if (iSymbol < 0) throw new Error("Unexpected NSE CSV format");
  return lines
    .map((line) => {
      // Company names may contain commas inside quotes.
      const cells = line.match(/("([^"]|"")*"|[^,]*)(,|$)/g)?.map((c) => c.replace(/,$/, "").replace(/^"|"$/g, "").trim()) ?? [];
      return { symbol: cells[iSymbol], company: cells[iCompany] ?? cells[iSymbol], industry: cells[iIndustry] ?? "Other" };
    })
    .filter((r) => r.symbol);
}

async function download(code: string): Promise<Constituent[]> {
  const def = getIndex(code);
  if (!def) throw new Error(`Unknown index ${code}`);
  const res = await fetch(BASE + def.file, { headers: { "User-Agent": "Mozilla/5.0" }, cache: "no-store" });
  if (!res.ok) throw new Error(`NSE ${def.file}: HTTP ${res.status}`);
  return parseCsv(await res.text());
}

/** Constituents of an NSE index, cached for 24h (DB when available, else memory). */
export async function getConstituents(code: string): Promise<Constituent[]> {
  if (code === "CRYPTO") return CRYPTO_UNIVERSE; // fixed list, not an NSE index
  const mem = memory.get(code);
  if (mem && Date.now() - mem.at < TTL_MS) return mem.rows;

  if (db) {
    const rows = await db.select().from(indexConstituents).where(eq(indexConstituents.indexCode, code));
    if (rows.length && Date.now() - rows[0].updatedAt.getTime() < TTL_MS) {
      const out = rows.map(({ symbol, company, industry }) => ({ symbol, company, industry }));
      memory.set(code, { at: rows[0].updatedAt.getTime(), rows: out });
      return out;
    }
    try {
      const fresh = await download(code);
      const now = new Date();
      await db.transaction(async (tx) => {
        await tx.delete(indexConstituents).where(eq(indexConstituents.indexCode, code));
        await tx.insert(indexConstituents).values(fresh.map((r) => ({ ...r, indexCode: code, updatedAt: now })));
      });
      memory.set(code, { at: now.getTime(), rows: fresh });
      return fresh;
    } catch (e) {
      // NSE unreachable: fall back to stale DB copy if we have one.
      if (rows.length) return rows.map(({ symbol, company, industry }) => ({ symbol, company, industry }));
      throw e;
    }
  }

  const fresh = await download(code);
  memory.set(code, { at: Date.now(), rows: fresh });
  return fresh;
}
