# Capturing more of the move after the 1:2 target

**Question:** many stocks keep rising after hitting the target. Should part of the position keep running?

**Answer:** not with a fixed number of slots, which is how most traders with limited capital trade. The options are in the app but **off by default**. Script: `scripts/research-exits.ts` (output in `docs/research-exits-output.txt`).

## Settings (Backtest → "Exit")
| Setting | Meaning | Default |
|---|---|---|
| How to exit | "Sell all at the target" (100%) or "Sell half, trail the rest" (50%) | Sell all |
| Then move the stop for the rest to entry + N R | Profit locked in for the rest (0 = breakeven) | 0 |
| Trail: N ATR below the high | The rest exits if price falls N × ATR below the highest high since entry | off |
| Trail the rest: exit on a close below EMA N | The rest exits at the first close below the N-day EMA | off |

The trailing settings only appear when "Sell half, trail the rest" is chosen. Until the target is hit, every variant is identical, so the win rate cannot fall. Exits after the target show as "📈 Target + trailed".

## Method
- **Fixed in advance:**
  - E1: half at target, trail 3 ATR
  - E2: half at target, exit the rest on a close below the 20-day EMA
  - E3: keep everything, lock 1R, trail 3 ATR
  - E4: keep everything, lock 1R, exit on a close below the 20-day EMA
  - Neighbour settings (2 or 4 ATR, 10- or 50-day EMA) are shown as stability checks only.
- **Pass rule:** with at most 10 trades open, profit must be higher in all 3 tests and profit ÷ drawdown no worse in at least 2, for both strategies.
- **Three tests:** NIFTY 200 2017–22, NIFTY 200 2023–26, Smallcap 250 2017–26.

## Results
**With at most 10 trades open (deciding):** no variant passed.

| SMA bounce, profit IS / OOS / HOLD | |
|---|---|
| Sell all at 1:2 (current) | ₹8.6L / ₹6.8L / ₹21.4L |
| Half + trail 3 ATR | ₹9.1L / ₹3.3L / ₹14.6L |
| Half + close below the 20-day EMA | ₹8.5L / ₹3.8L / ₹18.9L |
| All, lock 1R, close below the 20-day EMA | ₹10.1L / ₹4.4L / ₹25.8L (best, but 2/3) |

The breakout looks the same: profit was higher in only 1 of 3 tests for every primary variant.

**Why:** a runner holds its slot 1.5–2× longer (about 15 days → 21–35 days), so fewer new signals can be taken. Trades that reach the target average only about 2.1–2.5R with a runner instead of 2.0R. The extra upside is real, but smaller than the profit from reusing the slot.

**With no position limit (every signal taken):**
- **SMA bounce:** every runner variant made more profit in all 3 tests, and drawdowns were similar or smaller. Example: "all, lock 1R, close below the 20-day EMA" made ₹51.3L / ₹34.0L / ₹107.7L against ₹38.5L / ₹27.8L / ₹71.6L.
- **52-week breakout:** runners mostly cut profit, but drawdowns were much smaller.

## Decision (app)
For **stocks** the app now always sells everything at the 1:2 target. The "sell half, trail the rest" option was **removed from Stocks mode** because it lost in the deciding test (limited capital). It is still offered for **crypto**, where it won (`docs/research-crypto-*.txt`). The engine settings remain, so this research stays reproducible with `scripts/research-exits.ts`.

## Recommendation
- **Limited capital (a fixed number of trades):** keep **sell all at the 1:2 target** (the default).
- **Enough capital to take every SMA bounce signal:** try book % 0, lock 1R, close below the 20-day EMA. Run the backtest on your own index first, and check the "Open trades at the same time" card for the capital it needs.
- **50-day EMA:** it looked best in several tables, but it was only a neighbour setting, not a pre-chosen one. Treat that as a hint, not a result.
