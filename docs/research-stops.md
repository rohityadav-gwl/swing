# Which stop loss is best?

Script: `scripts/research-stops.ts` (output in `docs/research-stops-output.txt`; year-by-year in `docs/research-stops-yearly.txt`).

**Decision:** the default stop for both strategies is now **1 ATR below the setup candle's low**, with a **1:2 target**. ATR(14) is the stock's average daily range over 14 days, so the stop is wider for volatile stocks and tighter for calm ones. The original rule (1% below the low) is still available: set "SL: ATRs below the low" to 0 and "SL: extra % below the low" to 1.

## Method
- **Stop rules fixed in advance:**
  - S0: low − 1% (original)
  - S1: low − 0.5 ATR
  - S2: low − 1 ATR
  - S3: entry − 2 ATR
  - S4: 10-day low − 1%
- **Targets:** each rule tested with 1:2 and 1:3.
- **Judged in rupees,** because position size is fixed at ₹1L. A wider stop loses more ₹ per losing trade, so comparing R across stops would mislead.
- **Deciding setup:** at most 10 trades open (₹10L capital).
- **Rule to replace S0:** profit ÷ drawdown better in all 3 tests, and profit not lower in at least 2 of 3. The tests are NIFTY 200 2017–22, NIFTY 200 2023–26, and Smallcap 250 2017–26.

## Why 1 ATR (S2) at 1:2
It is the only stop rule that passes for **both** strategies at the 1:2 target you asked for:
- **SMA bounce:** profit ÷ drawdown better in 2 of 3 tests, and profit higher in all 3.
- **Breakout:** profit ÷ drawdown better in all 3, and profit higher in all 3.

Some other rules passed for only one strategy (S3 and S4 for the bounce, S0 at 1:3 for the breakout), or needed a 1:3 target.

The year-by-year check (via the app, 2017 to today, max 10 open, ₹1L each) supports this:

| Strategy · stocks | Old stop: P&L / win % | 1 ATR stop: P&L / win % | Years better | Max drawdown |
|---|---|---|---|---|
| SMA bounce · NIFTY 200 | ₹12.8L / 40.1% | **₹15.6L / 44.3%** | 5/10 | ₹1.55L → ₹1.76L |
| SMA bounce · Smallcap 250 | ₹16.0L / 39.6% | **₹21.5L / 44.1%** | 6/10 | ₹3.35L → ₹3.26L |
| Breakout · NIFTY 200 | ₹15.2L / 40.7% | **₹18.7L / 43.9%** | 7/10 | ₹2.20L → ₹2.12L |
| Breakout · Smallcap 250 | ₹21.2L / 39.8% | **₹29.1L / 46.4%** | 8/10 | ₹2.52L → ₹2.66L |

**Trade-offs:**
- **Bigger losses:** a losing trade costs more, about ₹4,500–8,800 instead of ₹2,700–6,000 at ₹1L per trade.
- **Fewer trades:** about half as many, because each trade lasts longer and fills a slot.
- **Not every year:** for the SMA bounce on NIFTY 200, the new stop was better in only 5 of 10 years. The gain is concentrated in strong years.

**Caveats:** the tests use today's index members (survivorship bias) and daily candles only. When a candle hits both the stop and the target, the stop is assumed first.
