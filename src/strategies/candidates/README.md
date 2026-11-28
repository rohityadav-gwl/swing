# Candidate strategies (not registered in the app)

Tested in `scripts/research-strategies.ts` (see `docs/research-strategies.md`) and **not** added to the app:

- `rsi2-pullback`: negative expectancy in 2017–22 and on the Smallcap 250 holdout when used with a 1:2 target.
- `inside-bar`: positive in all three tests, but profitable in only 5 of 10 years.
- `ema20-pullback`: positive in all three tests, but profitable in only 6 of 10 years, and no better than `sma-bounce`, which it largely duplicates.

To try one in the app anyway, import it in `src/strategies/index.ts` and add it to `STRATEGIES`.
