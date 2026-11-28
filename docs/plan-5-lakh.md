# Trading plan for a ₹5 lakh account

These are now the app's default settings.

| Setting | Value | Why |
|---|---|---|
| Total capital | ₹5,00,000 | Signals are skipped when open trades would exceed it |
| Position sizing | Same risk per trade: **₹5,000** (1% of capital) | Every stop loss costs about the same |
| Max per position | ₹1,00,000 | Stops a tight stop from creating a huge position; limits gap-down damage |
| Stop loss | 1 ATR below the signal candle's low | Research winner (docs/research-stops.md) |
| Target | 1:2 | |
| Market filter | NIFTY 50 above its 50-day SMA | Most consistent protection (docs/research-protection.md) |
| Charges | 0.25% round trip | Realistic for delivery trades in India |
| Stocks | NIFTY 200 | Liquid. Small caps had single gap-down losses of ₹37k–75k |

## Backtest, 2017 to Nov 2026, NIFTY 200
Four sizing plans, both strategies. Full output is in `docs/plan-5-lakh-output.txt`. "Per year" is the average yearly profit as a % of ₹5L, not compounded.

| Strategy | Plan | Profit | Per year | Max drawdown | Losing years | Longest losing streak |
|---|---|---|---|---|---|---|
| SMA bounce | ₹50k per trade | ₹6.77L | 13.7% | ₹1.17L (23%) | 3 | 25 trades, −₹64k |
| | ₹1L per trade | ₹7.11L | 14.4% | ₹1.56L (31%) | 2 | 15 trades, −₹78k |
| | **₹5,000 risk, max ₹1L** | **₹9.26L** | **18.7%** | **₹0.79L (16%)** | **1** | 11 trades, −₹54k |
| | ₹2,500 risk, max ₹50k | ₹7.66L | 15.5% | ₹0.70L (14%) | 1 | 18 trades, −₹44k |
| 52w breakout | ₹50k per trade | ₹8.84L | 17.9% | ₹1.10L (22%) | 0 | 14 trades, −₹63k |
| | ₹5,000 risk, max ₹1L | ₹9.26L | 18.7% | ₹1.30L (26%) | 2 | 16 trades, −₹79k |

SMA bounce with the default plan, year by year (% of ₹5L): 2017 +25.0 · 2018 **−8.2** · 2019 +12.0 · 2020 +23.5 · 2021 +47.0 · 2022 +4.6 · 2023 +31.9 · 2024 +20.9 · 2025 +12.8 · 2026 +15.6.

## Expect less in real trading
- **Survivorship bias:** the backtest uses today's index members, so stocks that crashed out of the index are missing.
- **Entry at the close:** real fills are later and slightly worse. You'd buy in the last minutes before 3:30 pm, or next morning.
- **Capital fills up fast:** 8,458 signals were skipped for lack of capital. The backtest takes the tightest stops first, but you'll choose differently in real trading.
- **Plan for about half the backtest return,** roughly 8–10% a year, and a drawdown of ₹1L or more.
- **Losing streaks of 10–15 trades will happen.** At ₹5,000 each, that's ₹50–75k. This is normal for a strategy that wins about 45% of the time.

## Daily routine (entry 3:15–3:25 PM)
See docs/research-preclose.md. Pre-close mode switches on by itself from 3:00 to 3:30 PM. Note the provisional signals at about 3:15, rescan at about 3:20, buy only those still there, then place the SL order. Entering before the close costs about 0.04–0.05R per trade (~₹200–250).

## How to start
1. **Paper trade for 2–3 months.** Run the Scanner after 3:30 pm and log the trades you would take, to check that your fills match the backtest.
2. **Then trade live at half size** (₹2,500 risk) for the first 20–30 trades.
3. **Never move a stop loss down.** Keep total open positions within ₹5L.
