import { addDays, completedOnly, getCandles, istNow } from "@/lib/candles";
import { sma } from "@/engine/indicators";
import { getQuotes } from "@/lib/quotes";
import { MARKET_SYMBOL } from "@/lib/runner";

const INDICES = [
  { symbol: MARKET_SYMBOL, name: "NIFTY 50" },
  { symbol: "^NSEBANK", name: "NIFTY Bank" },
  { symbol: "^CNXIT", name: "NIFTY IT" },
];

/** GET /api/market → headline indices with live change, plus NIFTY trend vs its 50/200 SMA and a 6-month sparkline. */
export async function GET() {
  const quotes = await getQuotes(INDICES.map((i) => i.symbol));
  let candles;
  try {
    candles = completedOnly(await getCandles(MARKET_SYMBOL, addDays(istNow().date, -420)));
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 502 });
  }
  const closes = candles.map((c) => c.close);
  const s50 = sma(closes, 50).at(-1) ?? null;
  const s200 = sma(closes, 200).at(-1) ?? null;
  const last = candles.at(-1);
  return Response.json({
    indices: INDICES.map((i) => ({ ...i, quote: quotes[i.symbol] ?? null })),
    nifty: last && {
      date: last.date,
      close: last.close,
      sma50: s50,
      sma200: s200,
      above50: s50 != null && last.close > s50,
      above200: s200 != null && last.close > s200,
      spark: candles.slice(-126).map((c) => ({ date: c.date, value: c.close })),
    },
  });
}
