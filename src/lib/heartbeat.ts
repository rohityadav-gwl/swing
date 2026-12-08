import "server-only";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { appState } from "@/db/schema";
import { istNow } from "./candles";

/**
 * Records each scheduler call to api/cron/options, so a scheduler that stops calling is noticed:
 * the backup caller warns on Telegram, and the evening summary reports the day's calls.
 */
export interface Beat {
  /** IST date and HH:MM of the latest call */
  day: string;
  last: string;
  /** First call and number of calls on `day` */
  first: string;
  count: number;
  /** Day a "scheduler stopped" warning was last sent */
  warned?: string;
}

const key = (caller: string) => `tick:${caller}`;
const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

export async function getBeat(caller: string): Promise<Beat | null> {
  if (!db) return null;
  const [row] = await db.select().from(appState).where(eq(appState.key, key(caller)));
  return (row?.value as Beat | undefined) ?? null;
}

export async function setBeat(caller: string, beat: Beat): Promise<void> {
  if (!db) return;
  await db.insert(appState).values({ key: key(caller), value: beat, updatedAt: new Date() })
    .onConflictDoUpdate({ target: appState.key, set: { value: beat, updatedAt: new Date() } });
}

/** Counts one call from `caller` (cronjob = cron-job.org, github = the GitHub Actions backup). */
export async function beat(caller: string): Promise<Beat | null> {
  if (!db) return null;
  const { date, minutes } = istNow();
  const prev = await getBeat(caller);
  const t = hhmm(minutes);
  const next: Beat = prev?.day === date ? { ...prev, last: t, count: prev.count + 1 } : { day: date, first: t, last: t, count: 1, warned: prev?.warned };
  await setBeat(caller, next);
  return next;
}

/** Minutes since the caller's last call today; Infinity when it has not called today. */
export function minutesSince(b: Beat | null, now: { date: string; minutes: number }): number {
  if (!b || b.day !== now.date) return Infinity;
  const [h, m] = b.last.split(":").map(Number);
  return now.minutes - (h * 60 + m);
}
