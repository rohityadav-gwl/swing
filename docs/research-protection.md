# Protecting the SMA-bounce strategy from sideways markets

**Question:** when a stock goes sideways around its 50-day SMA, the strategy keeps getting "support" signals and stops out again and again. What is the best way to protect against that?

**Data:** daily candles from Yahoo Finance for 154 stocks: the current NIFTY 200 members that have data back to 2017. Because these are today's members, results have some survivorship bias.
**Method:** every variant runs through the app's real engine (`scripts/research-protection.ts`). Settings were chosen on **2017–2022** (which includes the 2018 midcap crash, the 2020 COVID crash and the 2022 chop). They were then checked on **2023–2026**, data that played no part in choosing them. Each test was run twice: with no position limit, and with at most 10 open positions of ₹1L each. Charges are 0.1% round trip.

## Findings

### 1. Repeated entries are not the real problem
For each trade, the research looked at how many stop losses the same stock had hit in a row just before it:

| Losses in a row before this trade | Trades | Win % | Avg R |
|---|---|---|---|
| 0 | 2592 | 38.8 | 0.119 |
| 1 | 1542 | 38.8 | 0.122 |
| 2 | 916 | 39.1 | 0.137 |
| 3+ | 1290 | 39.6 | 0.142 |

Re-entries after a loss are slightly **better** on average (R = profit or loss in multiples of the amount risked). In a real uptrend, the first touch of the SMA often shakes out below the candle low, and the second touch works. Blocking re-entries (cooldown, "fresh pullback" reset) cuts the number of repeat stop-outs. But it also removes winners, so the average result per trade doesn't improve and total profit falls.

### 2. Per-stock "sideways" detectors are inconsistent
SMA-slope thresholds, SMA-cross (chop) counts and the fresh-pullback reset help in one period or setup and hurt in another. That is a sign of noise, not a real edge. They are kept as optional filters, **off by default**.

### 3. The market regime is the most consistent filter
Only take signals when **the NIFTY 50 index closes above its own 50-day SMA**:

| Setup | Avg R, no filter → with filter | Win %, no filter → with filter | Max drawdown, no filter → with filter |
|---|---|---|---|
| 2017–22, no limit | 0.116 → 0.151 | 38.5 → 39.6 | ₹7.0L → ₹3.7L |
| 2023–26, no limit | 0.139 → 0.186 | 39.5 → 41.2 | ₹3.1L → ₹2.6L |
| 2017–22, max 10 open | 0.092 → 0.157 | 38.0 → 40.0 | ₹3.3L → ₹1.2L |
| 2023–26, max 10 open | 0.110 → 0.145 | 38.8 → 40.2 | ₹1.6L → ₹1.5L |

Average R and win rate improve in **all four** setups. The SMA20 version behaves almost the same; SMA100 is weaker.

**This is not free.** In 2023–2026, a mostly rising market, the filter skips trades that would have worked. Total profit is lower there, and with a 10-position limit, profit relative to drawdown is worse (2.62 vs 3.45). Think of it as insurance: a small cost in bull markets, and a big saving in bad ones (2017–22 drawdown halved).

### 4. Stock above its own 200-day SMA (optional, off by default)
Ignore any stock whose close is at or below its 200-day SMA on the signal day. Stocks with less than 200 days of history are also ignored.

| Setup | No filter | Stock > SMA200 | NIFTY > SMA50 | Both |
|---|---|---|---|---|
| 2017–22, no limit: avg R / max DD | 0.116 / ₹7.0L | 0.124 / ₹3.6L | 0.151 / ₹3.7L | 0.149 / **₹2.2L** |
| 2023–26, no limit: avg R / max DD | 0.139 / ₹3.1L | 0.114 / ₹4.6L | **0.186** / ₹2.6L | 0.165 / ₹2.6L |
| 2017–22, max 10 open: P&L / DD | 1.94 | 3.84 | **6.53** | 4.87 |
| 2023–26, max 10 open: P&L / DD | **3.45** | 2.32 | 2.62 | 2.23 |

On its own, the 200-SMA rule helped in 2017–22 but **hurt in 2023–26**. Average R fell and drawdown rose, because many 2023–26 winners were stocks bouncing while still under their 200-SMA. Combined with the market filter, it gives the lowest drawdown in the 2017–22 bad years, at the cost of fewer trades and less profit in the 2023–26 bull market. **Decision: optional, off by default.** With ₹1L per trade and at most 10 open positions (NIFTY filter on), year by year from 2017 to Nov 2026:

| Year | NIFTY 50: off → on | NIFTY 200: off → on |
|---|---|---|
| 2017 | ₹1.81L → ₹1.83L | ₹2.27L → ₹1.89L |
| 2018 | ₹0.04L → **₹0.62L** | −₹0.22L → −₹0.35L |
| 2019 | ₹1.01L → ₹1.02L | ₹0.88L → ₹0.96L |
| 2020 | ₹3.11L → ₹1.19L | ₹3.17L → ₹2.02L |
| 2021 | ₹2.50L → ₹2.44L | ₹1.84L → ₹2.17L |
| 2022 | −₹0.18L → −₹0.37L | ₹0.17L → −₹0.03L |
| 2023 | ₹1.96L → ₹1.53L | ₹2.42L → ₹2.18L |
| 2024 | ₹1.22L → ₹1.39L | ₹2.12L → ₹1.83L |
| 2025 | ₹0.28L → ₹0.18L | −₹1.00L → −₹1.07L |
| 2026 | ₹0.18L → −₹0.33L | ₹1.14L → ₹0.43L |
| **Total** | **₹11.94L → ₹9.47L** | **₹12.79L → ₹10.03L** |

The filter won in 3–4 of 10 years and lost in the rest. Its biggest cost was 2020, when it skipped the post-COVID recovery bounces. To turn it on, set it to 200.

## What the app does by default
- **Market filter on:** NIFTY 50 must be above its 50-day SMA (`marketSma = 50`; set it to 0 to turn it off).
- **Stock trend filter off (optional):** set `stockSma = 200` to require the stock to close above its own 200-day SMA.
- **One open position per stock.** A new signal in a stock that's already in a trade is ignored.
- **Optional:** max open positions (portfolio cap), cooldown after a stop loss, fresh-pullback reset, SMA-slope and chop filters.
- The scanner and backtest list every setup that was filtered out and the reason, so you can see the protection working.

There is no perfect filter. Re-run `npx tsx scripts/research-protection.ts` from time to time as new data comes in. Full output from the latest run is in `docs/research-protection-output.txt`.
