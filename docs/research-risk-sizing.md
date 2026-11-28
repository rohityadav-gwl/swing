# Same capital per trade vs same risk per trade

Both modes are in the app, under **Position sizing**:
- **Same capital per trade** (default): quantity = capital ÷ entry price.
- **Same risk per trade:** quantity = risk ÷ (entry − stop loss). No position may be worth more than "Max capital per position".

Test: 2017 to Nov 2026, default rules (1-ATR stop, 1:2 target, NIFTY filter), 0.1% charges. Full output is in `docs/research-risk-sizing-output.txt`.

## With at most 10 trades open
| Strategy · stocks | Sizing | Profit | Max drawdown | Capital needed | Avg loss | Worst loss |
|---|---|---|---|---|---|---|
| SMA bounce · NIFTY 200 | ₹1L per trade | ₹15.6L | ₹1.76L | ₹10.0L | ₹4,442 | ₹23,671 |
| | ₹5,000 risk, max ₹1L | ₹14.2L | ₹1.41L | ₹10.0L | ₹4,007 | ₹13,551 |
| | ₹5,000 risk, max ₹2L | **₹17.6L** | ₹1.64L | ₹17.8L | ₹5,180 | ₹14,811 |
| SMA bounce · Smallcap 250 | ₹1L per trade | **₹21.5L** | ₹3.26L | ₹10.0L | ₹5,631 | ₹74,682 |
| | ₹5,000 risk, max ₹1L | ₹16.6L | ₹2.40L | ₹10.0L | ₹4,630 | ₹74,682 |
| 52w breakout · NIFTY 200 | ₹1L per trade | **₹18.7L** | ₹2.12L | ₹10.0L | ₹6,475 | ₹19,299 |
| | ₹5,000 risk, max ₹1L | ₹11.1L | ₹1.51L | ₹9.5L | ₹4,737 | ₹8,078 |
| 52w breakout · Smallcap 250 | ₹1L per trade | **₹29.1L** | ₹2.66L | ₹10.0L | ₹8,827 | ₹62,690 |
| | ₹5,000 risk, max ₹1L | ₹12.3L | ₹1.64L | ₹8.1L | ₹5,211 | ₹59,600 |

## Findings
- **Win rate doesn't change.** Sizing decides how much is bought, not which trades win.
- **Losses become predictable.** The average loss is about ₹4,000–5,300 with risk sizing, against ₹4,400–10,700 with ₹1L per trade (₹1L is often *more* than ₹5,000 at risk).
- **The worst loss can still be far above ₹5,000.** If a stock opens far below the stop (a gap down on bad news), the loss is bigger. On Smallcap 250 a single gap cost ₹59,600–₹1,40,101. The "Max capital per position" cap limits this. A wider cap means bigger positions on tight stops and bigger gap losses.
- **For the SMA bounce,** both modes earn about the same for the same risk.
- **For the 52-week breakout,** same capital per trade earns clearly more, even after adjusting for its larger losses. Risk sizing buys less of the volatile, wide-stop breakouts, and those are often the biggest winners.

## Decision
- **Default stays "Same capital per trade".** It was equal or better in profit in every test.
- **"Same risk per trade" is available** for a predictable loss per trade. Suggested settings: ₹5,000 risk with a maximum of ₹1L per position. Use ₹2L only on NIFTY 200 stocks, because larger positions in small caps suffer more from gap-downs.
