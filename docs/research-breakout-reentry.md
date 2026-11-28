# 52-week high breakout: protection against repeated entries

Script: `scripts/research-breakout-reentry.ts` (output in `docs/research-breakout-reentry-output.txt`).
Tests: NIFTY 200 2017–22 (IS), NIFTY 200 2023–26 (OOS), Smallcap 250 2017–26 (HOLD, different stocks). Protections and their settings were fixed before running.

## What already protects you
- **One open trade per stock (engine, always on):** while a breakout trade is open, new 52-week highs in that stock are ignored ("Already in a trade").
- **Stop loss:** 1% below the breakout candle's low. Median risk is 5.2% of the entry price (middle half 3.9–6.9%), against 3.1% for the SMA bounce. Trades last longer: on average 13 days to a stop, against 8.

## Are re-entries worse?
Every baseline trade, classified by what happened in the same stock in the previous 20 trading days. Avg R = average profit per trade in units of risk.

| Class | Share of trades | Avg R: IS / OOS / HOLD |
|---|---|---|
| First breakout | 54–58% | 0.223 / 0.279 / 0.252 |
| Re-entry after a **loss** | 11–15% | 0.174 / 0.158 / 0.201 |
| Re-entry after a **win** | 30–31% | 0.189 / 0.396 / 0.267 |

Re-entries after a loss are consistently weaker, but **still profitable**. Re-entries after a win are about as good as first breakouts. So re-entries are not a trap. They are just slightly lower-quality trades.

## Protections tested
| Protection | No trade limit | Max 10 open (₹10L) |
|---|---|---|
| **Fresh breakout, 20-day base** | Avg R better only in IS; worse in OOS. Profit falls by more than half (₹22L→₹10L, ₹28L→₹6L, ₹61L→₹20L). ❌ | Avg R better in 3/3 and profit ÷ drawdown better in 3/3, **but profit lower in 3/3** (₹10.7L→₹7.7L, ₹4.3L→₹3.7L, ₹20.5L→₹14.6L). Drawdown 30–50% smaller. ⚖️ |
| Neighbour settings (10 / 40 days) | Inconsistent | Inconsistent (10 days is worse in IS) |
| Cooldown 10 after a stop loss | Avg R better 0/3 ❌ | Better only in HOLD ❌ |

## Decision
- **One open trade per stock:** stays on. It already handles the common case, a stock making new highs day after day.
- **Fresh breakout (`minBaseDays`):** added as an **optional** setting, **off by default**. It only helps when capital is limited (a 10-trade limit), where it gives smoother results for less profit. The neighbouring settings are inconsistent, a sign the effect is fragile.
- **Cooldown after a stop loss:** not recommended for this strategy.
