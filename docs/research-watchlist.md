# Watchlist: stocks likely to trigger within 7 trading days

Script: `scripts/research-watchlist.ts` (output in `docs/research-watchlist-output.txt`). Shown on the Dashboard as **Watchlist: next 7 days**.

## Method
- **Daily scoring:** every eligible stock that hasn't signalled yet gets a "closeness" score each day.
  - SMA bounce: SMA50 rising and price above it.
  - Breakout: price at or below the prior 52-week high.
- **Label:** whether the strategy really signals within the next 7 trading days.
- **Metric:** hit rate of each day's 20 closest stocks.
- **Three tests:** NIFTY 200 2017–22, NIFTY 200 2023–26, Smallcap 250 2017–26.
- **Measures fixed in advance:**
  - Bounce: % distance, distance in ATRs, distance in ATRs to the SMA projected 3 days ahead.
  - Breakout: % distance, distance in ATRs, distance in ATRs only when volume is building.

## Which closeness measure ranks best (top-20 hit rate)
| Strategy | Random eligible stock | Winner (wins all 3 tests) | Top-20 hit rate |
|---|---|---|---|
| SMA bounce | 18–20% | **% distance above SMA50** | 42–48% |
| 52w breakout | 5–7% | **distance below the 52-week high in ATRs** | 22–24% |

The "smarter" variants (projected SMA, volume building) did *not* beat the simple measures.

## Chance of a signal within 7 trading days
Fitted on 2017–22. The 2023–26 and Smallcap 250 results stay within a few points, so the numbers are stable.

**SMA bounce**, by distance above SMA50:

| <0.5% | 0.5–1% | 1–1.5% | 1.5–2% | 2–3% | 3–4% | 4–6% | 6–10% | >10% |
|---|---|---|---|---|---|---|---|---|
| 65% | 68% | 65% | 57% | 45% | 33% | 22% | 11% | 3% |

**52w breakout**, by distance below the 52-week high (in ATRs):

| <0.25 | 0.25–0.5 | 0.5–0.75 | 0.75–1 | 1–1.5 | 1.5–2 | 2–3 | 3–5 | >5 |
|---|---|---|---|---|---|---|---|---|
| 31% | 30% | 27% | 26% | 21% | 15% | 10% | 3% | ~0% |

## How to use it
- **It's a "get ready" list, not a buy list.** Set price alerts at the trigger level and check the Scanner after 3:30 pm.
- **The chance is for the setup appearing.** The market filter (NIFTY above its 50-SMA) must also be on, and about 45% of signals end up as winners.
- **Adding a strategy:** any future strategy joins the watchlist by implementing `watch()` in its plugin.
