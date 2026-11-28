import "server-only";
import { z } from "zod";
import { getConstituents } from "./nse";
import type { Constituent } from "./types";

export const universeSchema = z.object({
  index: z.string().default("NIFTY50"),
  /** Industry filter (NSE "Industry" column); empty = all */
  sectors: z.array(z.string()).default([]),
});

/** Common request shape: which strategy, its params, and engine (execution) params. */
export const runSchema = universeSchema.extend({
  strategy: z.string().default("sma-bounce"),
  params: z.record(z.string(), z.coerce.number()).default({}),
  exec: z.record(z.string(), z.coerce.number()).default({}),
});

export async function resolveUniverse(index: string, sectors: string[]): Promise<Constituent[]> {
  const rows = await getConstituents(index);
  return sectors.length ? rows.filter((r) => sectors.includes(r.industry)) : rows;
}
