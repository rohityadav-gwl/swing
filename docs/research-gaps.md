# Gap-ups and gap-downs: are exits realistic?

Script: inline (see `docs/research-gaps-output.txt`). Plan: "Your rules" (₹5,000 risk, max ₹1L, ₹5L capital), 2017 to Nov 2026.

## What the backtest does every day a trade is open
1. **Opens at or below the stop loss:** exit at the **open price**, not at the stop. The loss is bigger than planned ("Gap SL").
2. **Opens at or above the target:** exit at the **open price**. The profit is bigger than planned ("Gap target").
3. **Stop and target both touched during the day:** the stop is assumed to be hit first (conservative, because daily candles can't show the order).
4. Otherwise: the stop or target is filled exactly at its price.

## How much do gaps cost?
| Strategy · stocks | Gap stop-outs | Extra loss per gap | Worst gap | Gap targets (bonus) | Net effect of all gaps |
|---|---|---|---|---|---|
| SMA bounce · NIFTY 200 | 33 (10% of stop-outs) | ₹1,312 | MFSL, Feb 2020: opened 11% below the stop → −₹14,233 | 26: +₹18,384 | **−₹24,906** of ₹9.26L profit |
| SMA bounce · Smallcap 250 | 32 (8%) | ₹1,139 | FIVESTAR, Apr 2025: 8% below → −₹9,785 | 28: +₹20,380 | −₹16,066 of ₹8.30L |
| Breakout · NIFTY 200 | 23 (9%) | ₹819 | BSE, Feb 2026: 5% below → −₹8,177 | 19: +₹28,587 | **+₹9,739** of ₹9.26L |
| Breakout · Smallcap 250 | 20 (7%) | ₹1,550 | AAVAS, Apr 2025: 10% below → −₹13,035 | 30: +₹59,581 | +₹28,576 of ₹12.5L |

With ₹5,000 risk, a gap usually turns a ₹5,000 loss into ₹5,500–6,600. The worst cases were about ₹13–14k, roughly 3× the planned risk. Gaps *up* through the target add almost as much as gaps down take away.

## Not modelled yet: expect slightly worse results
- **Entry exactly at the close.** In practice you buy in the last minutes before 3:30 pm, using a candle that isn't finished, or the next morning, which adds gap risk on entry.
- **Stocks locked in a circuit.** The backtest assumes you can always sell at the open. A stock locked at its lower circuit can't be sold, which is rare for NIFTY 200 stocks.
- **Slippage on normal stop-outs.** A stop order can fill a little below the stop price in a fast market.

## Practical rules
- **Place the stop loss as an order with the broker** (SL order or GTT) right after buying, so it works even when you're not watching.
- **Keep the "max ₹1L per position" cap.** It limits how much a single gap can cost, because tight stops can't create huge positions.
- **Losses of 2–3× the planned risk will happen** a few times a year. Budget for them.
