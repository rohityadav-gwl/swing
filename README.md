# SMA Swing

A swing-trading workspace for NSE stocks: dashboard, scanner, backtester and trade journal. It is built to hold several strategies; the first one is a bounce off a rising 50-day SMA.

## Pages
- **Dashboard (`/`):**
  - **Market:** NIFTY regime (vs its 50/200 SMA, with a sparkline), NIFTY 50 and Bank quotes, and breadth for the selected index.
  - **Portfolio KPIs:** open trades, capital deployed, unrealized, today's and realized P&L, and alerts.
  - **Running trades:** live price (refreshed every 30 minutes, or on demand with ↻), P&L, R-multiple, a stop-loss → target progress bar, and **SL hit / Target hit** alerts detected from daily candles. **Close** opens a form pre-filled with the hit price; **edit** lets you trail the SL (move it to entry, or 3% below the live price).
  - **Closed trades:** reopen or delete, plus a realized-P&L curve.
  - **Signals:** NIFTY 50 by default, with one-click NIFTY 50/100/200/500 chips, more indices and sectors, a window (Today / 3 days / 1 week / 2 weeks), and a rule preset. **Take trade** opens an order form pre-filled with entry, SL, target, and quantity from ₹1L capital, with live risk/reward.
- **Scanner (`/scanner`):** the full scan with every setting, a list of setups filtered out (and why), and **Take** buttons.
- **Backtest (`/backtest`):** includes a **vs NIFTY 50 buy & hold** panel. The same capital goes into the index on day one. It compares total return, CAGR, max drawdown, return ÷ drawdown and capital utilization, shows both return curves on one chart, and adds NIFTY and difference columns to the year-by-year table. Saved runs keep the comparison. Also: period presets (1M, 3M, 6M, YTD, 1Y, 3Y, 5Y, since 2017, or custom dates) and rule presets (Your rules / Research best / Strict / No filters).
- **Paper (`/paper`):** automatic paper accounts of the swing strategies (see below).
- **History (`/history`):** saved backtests.

Trades live in the `positions` table (a paper or real journal; the app never places orders with a broker).

## Architecture

```
src/strategies/      Strategy plugins: WHERE to enter, plus stop and target (pure functions)
  types.ts           Strategy interface
  sma-bounce.ts      Rising SMA support bounce
  breakout-52w.ts    52-week high breakout on volume
  candidates/        Researched but not registered (see its README)
  index.ts           Registry: add new strategies here
src/engine/          Shared by every strategy
  types.ts           Signal, ParamDef, Evaluation, Overlay
  execution.ts       Exits, gaps, charges, market filter, cooldown, portfolio cap, stats
  params.ts          ParamDef → defaults + zod validation
  indicators.ts      sma (add EMA/RSI/ATR… here)
src/lib/runner.ts    Loads data and runs strategy → market filter → candidates → portfolio (used by scan, backtest, chart)
```

**Adding a strategy:** create `src/strategies/my-strategy.ts`, export an object that implements `Strategy` (`id`, `name`, `describe`, `params`, `warmupBars`, `evaluate`), and add it to `STRATEGIES` in `src/strategies/index.ts`. The strategy dropdown, parameter forms, validation, scanner, backtest, chart overlays and saved history all pick it up automatically. The contract test in `src/strategies/registry.test.ts` checks every registered strategy.

## Strategies in the app
| Strategy | Rules (defaults) | Researched result at 1:2 |
|---|---|---|
| Rising SMA support bounce | Rising SMA50, low touches it, green close above. SL 1 ATR below the low | ~40–41% win, +0.16 to +0.19R per trade |
| 52-week high breakout | Close above the prior 252-day high, volume ≥ 1.5× its 50-day average, green candle. SL 1 ATR below the low | ~41–44% win, +0.21 to +0.30R per trade |

No tested strategy reaches a 50% win rate at 1:2. See [docs/research-strategies.md](docs/research-strategies.md) and [docs/research-winrate.md](docs/research-winrate.md).

## Protection against sideways markets
See [docs/research-protection.md](docs/research-protection.md). In short: re-entries after losses are not worse trades, so they are not blocked by default. The most consistent protection is a **market filter**: only take signals when NIFTY 50 is above its 50-day SMA. It is on by default. An optional rule that a stock must be above its own 200-day SMA is off by default, because it cut profit in backtests. Cooldown, fresh-pullback reset, SMA-slope and chop filters, and a max-open-positions cap are available as options.

## Strategy: Rising SMA support bounce

| Rule | Default |
|---|---|
| The 50-day SMA of daily closes is **rising** | SMA today > SMA yesterday **and** > SMA 5 bars ago |
| The candle **takes support** at the SMA | Low is within +1% above the SMA, or dips at most 2% below it |
| The candle closes **green**, above the SMA | close > open and close > SMA |
| *(Optional, off)* The stock is above its **200-day SMA** | Set `stockSma = 200` to ignore stocks closing below their 200-SMA (engine filter, applies to every strategy) |
| The **market** is healthy | NIFTY 50 above its 50-day SMA (engine filter `marketSma`) |
| **Entry** | Close of that candle |
| **Stop loss** | 1 × ATR(14) below that candle's low (research: beat 1% below the low; see [docs/research-stops.md](docs/research-stops.md)) |
| **Target** | 1:2 risk-reward (entry + 2 × (entry − SL)) |
| **Position size** | The same ₹ capital in every trade (default ₹1,00,000); qty = floor(capital / entry) |

All of these values can be changed in the UI.

### How the backtest fills trades
- Entry is at the signal candle's close. Exits are checked from the next day onward.
- A day that opens below the SL or above the target exits at that day's **open** (gaps are not filled at your level).
- If the SL and the target are both touched on the same day, the **SL is assumed first**. This is conservative, because daily candles can't show which came first.
- Each stock holds only one position at a time. Different stocks can overlap, up to the optional max-open-positions cap (on the same day, signals with tighter stops are taken first). "Capital needed" = the most positions open at once × capital per trade.
- The scanner replays the last year through the same engine, so it only shows signals the backtest would actually take (not blocked by the market filter, an open trade, a cooldown or the position cap).
- Round-trip charges are 0.1% by default. You can also set an optional time exit.

## Universe
- **Broad indices:** NIFTY 50, Next 50, 100, 200, 500, Midcap 150, Smallcap 250
- **Sectoral indices:** Bank, Private Bank, PSU Bank, Financial Services, IT, Pharma, Healthcare, Auto, FMCG, Metal, Realty, Energy, Oil & Gas, Media, Consumer Durables, Infra, PSE
- **Sector filter:** applies to any index. It uses NSE's "Industry" classification, so you can pick, for example, *NIFTY 500 → Capital Goods + Healthcare*.

## Free data sources (no API keys)
| What | Source |
|---|---|
| Daily OHLC (split-adjusted) | Yahoo Finance chart endpoint, `query1/2.finance.yahoo.com/v8/finance/chart/<SYMBOL>.NS` |
| Index constituents and industry | NSE archive CSVs, `archives.nseindia.com/content/indices/ind_nifty500list.csv` etc. |

Yahoo is unofficial and can rate-limit. The app caches candles in Postgres, so each stock is downloaded once and then only the last few days are refreshed (every 2 hours). To switch to an official free feed later, replace `src/lib/yahoo.ts`. Broker APIs such as Upstox, Angel One SmartAPI and Dhan give free historical candles with an account.

## Daily alerts on Telegram (runs without the app open)
`GET /api/cron/daily` ([src/lib/daily-check.ts](src/lib/daily-check.ts)) scans every stock strategy on its own list, each with its own ₹5L account (SMA bounce on NIFTY 50, 52-week high on NIFTY 500; `STOCK_PLANS` in [src/components/presets.ts](src/components/presets.ts)), shows each strategy's free money from the journal and marks which signals it can still afford, saves signals in the `signals` table, closes journal trades whose stop loss or target was touched, and sends a Telegram message.

| Mode | When | What it does |
|---|---|---|
| `mode=close` (default) | Vercel Cron, daily 11:00 UTC (16:30–17:29 IST on Hobby) | Final stock signals, crypto signals, pre-close signals confirmed / dropped, journal stop / target check. Always sends a summary, so no message means something broke |
| `mode=preclose` | External scheduler, 15:20 IST Mon–Fri | Stocks only, today's unfinished candle: buy alerts for the 3:15–3:25 PM entry the backtest uses. Silent when there is nothing. Skipped outside 3:00–3:30 PM IST |
| `mode=test` | By hand | Sends a test message |

Every call needs the header `Authorization: Bearer <CRON_SECRET>` (Vercel Cron sends it automatically). The route skips the app password.

Setup:
1. In Telegram, message **@BotFather**, send `/newbot`, and copy the token. Open your new bot and press **Start**.
2. Open `https://api.telegram.org/bot<TOKEN>/getUpdates` and copy `"chat":{"id":…}`.
3. Vercel → Settings → Environment Variables: `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `CRON_SECRET` (a long random string, e.g. `openssl rand -hex 32`). Redeploy. (`ALERT_INDEX` is no longer used: each strategy has its own list.)
4. Test: `curl -H "Authorization: Bearer $CRON_SECRET" "https://<your-app>/api/cron/daily?mode=test"`.
5. Pre-close alerts: on cron-job.org (free), create a job for `https://<your-app>/api/cron/daily?mode=preclose`, schedule 15:20 Mon–Fri, time zone Asia/Kolkata, request header `Authorization: Bearer <CRON_SECRET>`.

## Paper trading: swing strategies (automatic)
Each swing strategy trades its own paper account, never pooled and never written into the trade journal ([src/lib/paper.ts](src/lib/paper.ts), [src/lib/paper-trading.ts](src/lib/paper-trading.ts)):
- **SMA bounce** on NIFTY 50 and **52-week high** on NIFTY 500: ₹5L each, "Your rules" (₹5,000 risk per trade, at most ₹1L per stock, 0.25% charges, new buys only while NIFTY is above its 50-SMA).
- **Crypto 20-day breakout** (long and short): $1,000, "Your crypto rules" (5×, half at 1:2, rest trails the 20-EMA, funding included).
- **How trades are decided:** the evening job (`mode=close`) replays the real engine from go-live (`PAPER_START`, 9 Dec 2026) to the last finished candle with the account's real capital limit. Entry at the signal candle's close, the strategy's stop loss and target, sizing, position limits, partial booking, trailing and charges are exactly the backtest's. A late or missed run only delays the alert, never changes the result. Account settings are the Dashboard's (`STOCK_PLANS`, `RULE_PRESETS`, `CRYPTO_PRESETS` in [src/components/presets.ts](src/components/presets.ts), via [src/lib/plans.ts](src/lib/plans.ts)).
- Stored in `paper_trades`; new trades are reported as paper BUYs, new sales as paper SELLs in the evening Telegram summary, with each account's open positions, cash, equity, net P&L and return. A trade the replay no longer produces (data revised) is kept and flagged, never deleted. Stock accounts are not replayed on weekends.
- **Paper page** (`/paper`): per account capital, cash, equity, net P&L, return, win rate, P&L curve, open positions (last close, unrealised P&L) and closed trades.

## NIFTY options momentum: live paper trading
Your rules, paper-traded on NSE's free option chain ([src/engine/options-momentum.ts](src/engine/options-momentum.ts), [src/lib/options-paper.ts](src/lib/options-paper.ts)):
- **9:20 AM**: per side (CE, PE), the option with premium ₹50–75 closest to ₹62.50, on the nearest expiry after today (a contract expiring today, even one moved earlier by a holiday, is skipped).
- **Entry**: stop-limit BUY at 9:20 premium × 1.5, limit 2% above the trigger, DAY order. One entry per side per day, no re-entry.
- **Exit**: SL-M at 50% of the actual buy price, otherwise 9:25 AM on the next trading day. No target.
- **Paper costs**: 1 lot (65), slippage on each side (default 0.5% of the price, choose 0.1–1.0%), brokerage per order (default ₹20, choose ₹0/5/10/20), plus the fixed STT 0.1% on the sell, exchange, SEBI, stamp duty, GST. Brokerage and slippage are chosen on the Options page (shared with the spread tab, saved in `app_state`, also used by the Telegram alerts and evening summary) and every trade, past ones included, is recomputed from the traded prices ([src/engine/option-costs.ts](src/engine/option-costs.ts)). Rows keep fills at the default 0.5% slippage; stop levels and exit times stay as traded.
- Trades are stored in `option_paper`. Telegram: 9:20 picks, each paper buy, stop loss and 9:25 exit. The evening summary shows the day and the running total.
- **Options page** (`/options`): today's picks and open trades, plus the full report: period and CE/PE filters, net/gross/charges, win rate, profit factor, drawdown, streaks, trigger hit rate, return on capital, running P&L chart, month / side / exit / weekday tables, and every trade step by step with its charges (CSV download).
- NSE is only called while there is something to do (the 9:20 pick, a waiting order or an open trade); cookies and the expiry list are reused between minutes.
- **Exact times, even if a check is late:** the pick uses NSE's 9:20:00 prices and the exit the 9:25:00 price, and triggers and stop losses are replayed from NSE's intraday price history (a trade about every 10 seconds). A late or missed check only delays the Telegram alert, not the paper result. If a whole day's checks are missed, that day cannot be rebuilt (NSE keeps only today's history).

Backup: a GitHub Actions workflow ([.github/workflows/options-backup.yml](.github/workflows/options-backup.yml), repo secret `CRON_SECRET`) calls `?by=github` every 5 minutes in market hours, and warns on Telegram if cron-job.org stops calling; the evening summary reports the day's calls. `?repick=1` redoes today's pick at the 9:20:00 prices.

Setup: on cron-job.org, create a job for `https://<your-app>/api/cron/options`, every minute, hours 9–15, Mon–Fri, time zone Asia/Kolkata, header `Authorization: Bearer <CRON_SECRET>`. It does nothing outside 9:15–15:35, on weekends and on NSE holidays. `?check=1` tests the NSE connection at any time (no trades, no messages).

## NIFTY overnight spread (hedged option selling): live paper trading
Researched Dec 2026 (Black-Scholes + India VIX model, 2024–26: about +₹2.2L on 1 lot, 59% winners, worst trade −₹9.6k; nearest weekly expiry only, next-week and monthly lost money). Paper-traded by the same minute checks ([src/engine/options-spread.ts](src/engine/options-spread.ts), [src/lib/options-spread.ts](src/lib/options-spread.ts)):
- **3:25 PM**: NIFTY at 3:25 (Yahoo 1-minute) vs NSE's previous close. Up day: SELL the ATM PE, BUY the PE 200 points lower. Down day: SELL the ATM CE, BUY the CE 200 points higher. ATM = NIFTY rounded to 50. Nearest expiry after today. Entry window 3:25–3:35; prices are NSE's 3:25:00 trades.
- **9:20 AM next trading day**: both legs closed at NSE's 9:20:00 prices. No stop loss; the bought option caps the loss at (200 − credit) × 65.
- 1 lot (65), slippage per order in points (default 0.5, choose 0.1–1.0 on the Options page), brokerage per order (default ₹20; 4 orders) + all charges. Stored fills use 0.5 point; the page and Telegram recompute every trade at the chosen settings. Stored in `option_spread`. Telegram at entry and exit; the evening summary shows the day and the running total. Second tab on the Options page.

## Run it
```bash
npm install
cp .env.example .env.local   # DATABASE_URL (optional; without it the cache is in memory)
npm run db:up                # Postgres on localhost:5433 (Docker)
npm run db:push              # create tables (re-run after pulling schema changes)
npm run dev                  # http://localhost:3000
npm test                     # engine + strategy unit tests
npx tsx scripts/research-protection.ts   # re-run the protection research (needs cached data)
```

## Other files
- `src/lib/candles.ts`: candle cache (Postgres or memory)
- `src/lib/yahoo.ts`, `src/lib/nse.ts`: data sources
- `src/app/api/*`: `scan`, `backtest`, `backtest/runs`, `candles/[symbol]`, `indices`
- Pages: `/` scanner, `/backtest`, `/history`, `/chart/[symbol]`
