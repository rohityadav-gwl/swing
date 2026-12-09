import "server-only";
import { inflateRawSync } from "node:zlib";
import type { OiStrike } from "@/engine/max-oi";

/**
 * NSE's daily F&O bhavcopy (the official end-of-day file, free on nsearchives.nseindia.com, ready in the evening):
 * every option contract's closing OI, plus the underlying's close and the lot size. Used for yesterday's max OI
 * levels in the OI trap paper trading.
 */

const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

/** The first file of a zip archive (NSE's bhavcopy zips hold one CSV). */
export function unzipFirst(buf: Buffer): Buffer {
  // End of central directory record → central directory → the first entry's local header.
  const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (eocd < 0) throw new Error("not a zip file");
  const cd = buf.readUInt32LE(eocd + 16);
  const method = buf.readUInt16LE(cd + 10);
  const size = buf.readUInt32LE(cd + 20);
  const local = buf.readUInt32LE(cd + 42);
  const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
  const data = buf.subarray(start, start + size);
  if (method === 0) return Buffer.from(data);
  if (method === 8) return inflateRawSync(data);
  throw new Error(`unsupported zip method ${method}`);
}

export interface BhavStock {
  /** Underlying's close that day */
  close: number;
  /** Lot size per expiry YYYY-MM-DD (a revised lot applies to new series only, so expiries can differ) */
  lots: Record<string, number>;
  /** Closing OI per strike in contracts (the file gives shares; divided by that contract's lot, as on NSE's chain), per expiry */
  expiries: Record<string, OiStrike[]>;
}

/** Stock options from one day's F&O bhavcopy, by symbol. Null when NSE has no file for that date (holiday / not yet out). */
export async function foBhavcopy(date: string): Promise<Record<string, BhavStock> | null> {
  const ymd = date.replaceAll("-", "");
  const res = await fetch(`https://nsearchives.nseindia.com/content/fo/BhavCopy_NSE_FO_0_0_0_${ymd}_F_0000.csv.zip`, {
    headers: { "User-Agent": UA }, signal: AbortSignal.timeout(20_000), cache: "no-store",
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`NSE bhavcopy ${date}: HTTP ${res.status}`);
  const lines = unzipFirst(Buffer.from(await res.arrayBuffer())).toString("utf8").split(/\r?\n/);
  const head = lines[0].split(",");
  const col = (n: string) => {
    const i = head.indexOf(n);
    if (i < 0) throw new Error(`bhavcopy has no ${n} column`);
    return i;
  };
  const [tp, sym, xp, strike, opt, under, oi, lot] = ["FinInstrmTp", "TckrSymb", "XpryDt", "StrkPric", "OptnTp", "UndrlygPric", "OpnIntrst", "NewBrdLotQty"].map(col);
  const out: Record<string, BhavStock> = {};
  const byStrike: Record<string, Map<number, OiStrike>> = {};
  for (const line of lines.slice(1)) {
    const c = line.split(",");
    if (c[tp] !== "STO") continue;
    const s = c[sym];
    const st = (out[s] ??= { close: Number(c[under]), lots: {}, expiries: {} });
    const rowLot = Number(c[lot]);
    if (rowLot > 0) st.lots[c[xp]] = rowLot;
    const key = `${s}|${c[xp]}`;
    const m = (byStrike[key] ??= new Map());
    const k = Number(c[strike]);
    const row = m.get(k) ?? { strike: k, ceOi: 0, peOi: 0 };
    const contracts = rowLot > 0 ? Number(c[oi]) / rowLot : Number(c[oi]);
    if (c[opt] === "CE") row.ceOi = contracts;
    else row.peOi = contracts;
    m.set(k, row);
    st.expiries[c[xp]] = [];
  }
  for (const [key, m] of Object.entries(byStrike)) {
    const [s, e] = key.split("|");
    out[s].expiries[e] = [...m.values()].sort((a, b) => a.strike - b.strike);
  }
  return out;
}

/** Official closing prices (EQ series) of one day from NSE's equity bhavcopy, by symbol. Null when there is no file. */
export async function equityCloses(date: string): Promise<Record<string, number> | null> {
  const [y, m, d] = date.split("-");
  const res = await fetch(`https://nsearchives.nseindia.com/products/content/sec_bhavdata_full_${d}${m}${y}.csv`, {
    headers: { "User-Agent": UA }, signal: AbortSignal.timeout(20_000), cache: "no-store",
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`NSE equity bhavcopy ${date}: HTTP ${res.status}`);
  const out: Record<string, number> = {};
  for (const line of (await res.text()).split(/\r?\n/).slice(1)) {
    const c = line.split(",").map((x) => x.trim());
    // SYMBOL, SERIES, DATE1, PREV_CLOSE, OPEN_PRICE, HIGH_PRICE, LOW_PRICE, LAST_PRICE, CLOSE_PRICE, …
    if (c[1] === "EQ" && Number(c[8]) > 0) out[c[0]] = Number(c[8]);
  }
  return out;
}
