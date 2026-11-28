# Can the win rate be raised without overfitting?

**Short answer:** not by filtering entries. None of 7 entry ideas held up on unseen data. The only reliable way to win more often is to change the exit, and every exit change that does this lowers the profit per trade.

Script: `scripts/research-winrate.ts` (full output in `docs/research-winrate-output.txt`). It uses the app's own engine; I checked that it reproduces the engine's baseline exactly (3182 trades, 40.0%, 0.160R).

## How overfitting was prevented
1. **Ideas were fixed in advance.** Each idea has a market reason and one standard setting, written before any result was seen. No setting was searched; one "neighbour" setting is shown only to check stability.
2. **Three independent tests:**
   - **IS:** NIFTY 200, 2017–2022 (used to choose)
   - **OOS:** NIFTY 200, 2023–2026 (later years, not used to choose)
   - **HOLD:** Smallcap 250, 2017–2026 (different stocks, no overlap with NIFTY 200)
3. **Pass rule:** win rate must rise in all 3 tests. Average R (profit per trade in units of risk) must not fall by more than 0.01R. Win rate must be higher in at least 7 of 10 years. Kept trades must beat rejected trades with p < 0.05. Because 6 ideas were tested, the stricter threshold is 0.008.
4. **Noise level:** with about 3,000 trades, a win rate is only accurate to about ±1.8 points. Smaller differences can't be told apart from luck.

Baseline (app defaults: 1:2 target, NIFTY above its 50-day SMA): **40.0% / 41.2% / 40.6%** win rate in IS / OOS / HOLD, with average **0.16R / 0.19R / 0.19R** per trade.

## A. Entry filters: all failed
| Idea (reason) | Win % IS / OOS / HOLD | Years better | Result |
|---|---|---|---|
| Relative strength: 3-month return beats NIFTY (momentum) | 39.8 / 41.7 / 40.8 | 7/10 | ❌ worse in IS; p=0.65 |
| Within 15% of the 52-week high (leaders hold support) | 40.1 / 41.2 / 41.3 | 4/10 | ❌ |
| Volume above its 20-day average (demand at support) | 40.2 / 40.0 / 41.2 | 4/10 | ❌ worse in OOS |
| Close in the top third of the day's range (buyers won) | 40.3 / 40.2 / 41.0 | 6/10 | ❌ worse in OOS |
| Lower wick ≥ body (SMA tested and rejected) | 39.0 / 39.4 / 38.9 | 2/10 | ❌ worse everywhere |
| Previous day red (a real pullback) | 40.6 / 40.0 / 39.8 | 4/10 | ❌ helped only in IS |
| *Afterthought:* stop ≥ 1× the stock's average daily range (ATR 14) | 39.5 / 38.2 / 41.2 | 5/10 | ❌ worse in OOS |

Every change is within about 1.5 points, which is inside the noise. Some neighbour settings look great in one test (for example, volume > 1.5× average gives 42.9% in IS) and then reverse in another (38.0% in OOS). That is exactly the overfitting trap this protocol avoids.

**Next-day confirmation** (enter only if the next day trades above the signal candle's high): 39.4% / 41.2% / 39.2%. No improvement, and the entry price is worse.

## B. Exit changes: higher win rate, lower profit
| Exit rule | Win % IS / OOS / HOLD | Avg R per trade | P&L (₹L) IS / OOS / HOLD |
|---|---|---|---|
| **1:2 target (current)** | 40.0 / 41.2 / 40.6 | **0.160 / 0.185 / 0.187** | **22.1 / 14.4 / 45.6** |
| 1:1.5 target | 46.1 / 47.6 / 47.0 | 0.117 / 0.141 / 0.142 | 17.7 / 13.1 / 36.2 |
| 1:1 target | 55.6 / 55.6 / 55.5 | 0.079 / 0.071 / 0.084 | 14.4 / 7.8 / 25.6 |
| 1:2, move SL to entry at +1R | 31.4 / 31.7 / 31.7 | 0.138 / 0.137 / 0.146 | 19.5 / 12.6 / 37.4 |
| Book 50% at 1R, rest at 1:2, SL to entry | 55.3 / 55.8 / 55.1 | 0.105 / 0.104 / 0.109 | 16.0 / 9.9 / 28.9 |
| Book 50% at 1R, rest at 1:3, SL to entry | 55.5 / 55.6 / 55.2 | 0.139 / 0.139 / 0.132 | 18.7 / 12.5 / 32.2 |

These results are consistent across all 3 tests, so they are real effects, not luck. Every rule that wins more often also earns less per trade. Moving the stop to entry at +1R actually *lowers* the win rate (31%), because normal pullbacks stop the trade out at breakeven.

## Conclusion
- **A ~40% win rate is normal for a 1:2 setup.** If entries were random, a 1:2 trade would win only about 33% of the time, so 40% is the strategy's edge. Expectancy (+0.16 to +0.19R per trade) is what makes money, not win rate.
- **No entry filter raises the win rate reliably.** Accepting any of them would be fitting noise.
- **If a higher win rate matters to you psychologically:** "book 50% at 1R, rest at 1:3, stop to entry" gives about **55% winners** in all 3 tests. It costs about 13–30% of profit: −15% in 2017–22, −13% in 2023–26, −29% on Smallcap 250.
- **Better uses of effort than raising win rate:** the market filter (already on), position sizing and limits, and losing-streak discipline. Weak years such as 2018, 2022 and 2025 happen with every filter tested.

**Caveats:**
- **Survivorship bias:** the tests use today's index members, so stocks that dropped out aren't included.
- **Daily candles only:** when the stop and target are hit on the same day, the stop is assumed (conservative).
