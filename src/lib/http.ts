/** Parse a positive integer route id (e.g. `/api/positions/[id]`); null when it isn't one. */
export function parseId(raw: string): number | null {
  const n = Number(raw);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}
