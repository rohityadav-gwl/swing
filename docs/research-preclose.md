# Buying at 3:15–3:25 PM on the signal day

Script: `scripts/research-preclose.ts` (output in `docs/research-preclose-output.txt`). Data: Yahoo hourly bars for the NIFTY 200, 28 Nov 2024 to 27 Nov 2026. The last hourly bar of an NSE day is 15:15–15:30, so the bars before it rebuild each stock's candle **as of 3:15 PM**.

The backtest assumes you buy at the daily close. NSE's official close is the volume-weighted average price of 3:00–3:30 PM, so a 3:15–3:25 purchase is close to it.

## How different is 3:15 from the close?
| | SMA bounce | 52w breakout |
|---|---|---|
| Price at 3:15 vs final close | median 0.07%, 90% of days within 0.29% | same |
| 3:15 signals still a signal at the close | **92%** | **93%** |
| Close signals already visible at 3:15 | 86% | 91% |
| Per-trade result, close entry → 3:15 entry | −0.024R → −0.060R | +0.009R → −0.039R |

- **Breakout volume:** at 3:15 only about 92% of the day's volume has traded (median). The breakout's volume rule therefore uses today's volume ÷ 0.92. Yahoo's 9:15 hourly bars mostly show zero volume, so volume at 3:15 = daily volume − the 15:15 bar's volume.
- **Cost of entering early:** about **0.04–0.05R per trade**, roughly ₹200–250 at ₹5,000 risk. Signals that disappear by 3:30 are weak trades (−0.2 to −0.35R on average), and so are the ones that only appear after 3:15.
- **These two years were weak for both strategies.** Taking every signal broke roughly even. With the ₹5L "Your rules" capital limit, the SMA bounce made ₹1.17L entering at the close. Entering at 3:15 made ₹0.39L, but most of that gap is luck in which trades fill the ₹5L. The steady per-trade cost is the 0.04–0.05R above.

## What the app does now
- **Pre-close mode:** a checkbox in the Scanner, switched on automatically from 3:00 to 3:30 PM IST. The Dashboard turns it on by itself in that window and rescans every minute.
  - It includes today's unfinished candle, using prices no older than 60 seconds.
  - It shows "Prices as of …" from Yahoo, which can lag a few minutes.
  - Today's signals are marked **provisional**.
- **Bug fix:** prices downloaded during the session were reused after 3:30 PM, so an unfinished candle could be treated as final for up to 2 hours. Data downloaded before 3:35 PM is now always refreshed after it.

## Routine
1. **3:10–3:15 PM:** open the Dashboard or Scanner in pre-close mode and note the provisional signals.
2. **About 3:20 PM:** rescan. Buy only signals that are **still there**.
3. **Right after buying:** place the stop loss as an order (SL or GTT) with the broker.
4. **After 3:35 PM:** a normal scan shows the final signals. If a stock you bought is no longer a signal (about 8% of the time), keep the stop and let the trade run. Exiting at once just adds charges.
