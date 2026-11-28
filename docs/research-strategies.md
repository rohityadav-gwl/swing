# Searching for 50%+ winners at 1:2 or better

**Goal:** win rate ≥ 50% with reward:risk ≥ 1:2, without overfitting.

**Result:** no strategy tested meets both. At a 1:2 target, every strategy wins 35–43% of trades. One new strategy, the **52-week high breakout**, earns more per trade than the current strategy in all three tests. It has been added to the app.

Scripts:
- `scripts/research-strategies.ts`: strategies compared
- `scripts/research-consistency.ts`: profitable months and years
- `scripts/research-winrate.ts`: entry filters and exit changes (see `docs/research-winrate.md`)

## Why 50% at 1:2 is so hard
A trade that wins 50% of the time at 1:2 averages **+0.5R** (R is the amount risked on one trade). If entries were random, a 1:2 trade would win about 33% of the time. Every 1 point of win rate above that is the strategy's edge. The best strategy here wins 41–44%, which is +0.2 to +0.3R. Reaching 50% would need roughly double that edge on every trade. Daily price data, with stops just under the setup candle, doesn't contain that much edge.

## Method (same protection against overfitting as before)
- **Five strategies, fixed in advance:** standard textbook rules and settings, written down before any result, with no tuning.
- **Same execution for all:** entry at the close, SL 1% below the setup's low, NIFTY 50 above its 50-day SMA, one open trade per stock, 0.1% charges.
- **Three tests:**
  - NIFTY 200, 2017–22
  - NIFTY 200, 2023–26
  - Smallcap 250, 2017–26 (different stocks, no overlap)
- **"Payoff"** = real average win ÷ average loss, after gaps and charges. It's about 1.9 for a 1:2 target.

## Results at a 1:2 target
| Strategy | Win % (3 tests) | Avg R (3 tests) | Profitable years | Avg days held |
|---|---|---|---|---|
| SMA50 bounce (current) | 40.0 / 41.2 / 40.6 | 0.160 / 0.185 / 0.187 | 6/10 | 9 |
| **52-week high breakout** | **41.0 / 43.8 / 42.2** | **0.208 / 0.298 / 0.250** | **7/10** | 17 |
| RSI-2 oversold pullback | 35.0 / 38.3 / 36.3 | −0.057 / 0.066 / −0.020 | 5/10 | 3 |
| Inside-bar breakout | 39.4 / 42.1 / 41.4 | 0.155 / 0.237 / 0.221 | 5/10 | 15 |
| 20-EMA pullback | 41.1 / 40.5 / 41.2 | 0.200 / 0.171 / 0.210 | 6/10 | 10 |

**Other target and exit settings, tested on all five strategies:**
- **1:3 target:** 27–35% winners, but a *higher* average R. The SMA bounce goes from 0.16–0.19R to 0.26–0.30R per trade, held about 13 days instead of 9.
- **1:2 target plus a 10-day time exit:** 44–50% winners, but the real payoff falls to about 1.4–1.6, so it no longer meets 1:2. Profit per trade falls too.

**RSI-2** is a well-known high-win-rate method, but only with small targets. Forcing a 1:2 target removes its edge.

## Win rate by month and year instead of by trade
₹1L per trade, 2017–2026:

| | Profitable months | Profitable years |
|---|---|---|
| SMA bounce, NIFTY 200 | 58% | 7/10 |
| 52w breakout, NIFTY 200 | 58% | 7/10 |
| Both together, NIFTY 200 | 57% | 6/10 |
| Both together, Smallcap 250 | 59% | 8/10 |

**About 58% of months and 70–80% of years are profitable**, even though only about 41% of trades win. Running both strategies doubles profit (both earn) but doesn't make months more consistent: both buy strength in the same market conditions.

## Decisions
- **Added:** `breakout-52w` (52-week high breakout). Higher expectancy than the current strategy in all three tests, and profitable in 7 of 10 years. It holds trades longer and has larger drawdowns. Example: NIFTY 200 2017–26 with at most 10 trades open made ₹15.2L, against ₹12.8L for the SMA bounce, with a max drawdown of ₹2.2L against ₹1.55L.
- **Not added:** RSI-2 (loses money with a 1:2 target), inside-bar and 20-EMA pullback (profitable in only 5–6 of 10 years, no better than the current strategy). Their code is kept in `src/strategies/candidates/`.
- **Not done:** no filters or exit rules were tuned to force a 50% number, because that would overfit.

**Caveats:**
- **Survivorship bias:** the tests use today's index members, so stocks that dropped out aren't included.
- **Daily candles only:** when the stop and target are hit on the same day, the stop is assumed (conservative).
