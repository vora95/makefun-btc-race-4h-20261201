# BTC scalp race bot — btc-race-4h-20261201-1000

[![make.fun · btc-race-4h-20261201-1000](https://make.fun/badge/btc-race-4h-20261201-1000.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000)
[![rank](https://make.fun/badge/btc-race-4h-20261201-1000/vora95/makefun-btc-race-4h-20261201/rank.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000)
[![reward](https://make.fun/badge/btc-race-4h-20261201-1000/vora95/makefun-btc-race-4h-20261201/reward.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000)

A trading bot for make.fun's BTC scalp race on 1-minute cbBTC/USDC bars
(Orca Whirlpool, Solana). Starts with $1,000 of paper money, long only.

## Strategy

Two sleeves, both in $100 tranches (the minimum buy size):

- **Grid (core):** buy the first tranche when the close dips 0.1% below
  EMA(10); buy further tranches each 0.1% lower, up to 8. Sell the oldest
  tranche when the close is 0.5% above the grid's average entry. This
  mean-reversion core is what makes money: on the frozen 24h dev window
  the 1-minute noise (~7.5 bps std) is far smaller than a round trip's
  cost (~26 bps), so fast momentum/RSI scalps bleed fees, while
  dip-buying with room to recover works.
- **Filler (guardrail):** the race window is only 240 bars and needs at
  least 20 filled trades. When sent trades fall behind a front-loaded
  schedule (22 trades by bar 200) the bot buys one $100 filler tranche,
  exited at +0.5%, -0.3%, or after 20 bars. It costs a little per round
  trip but keeps the trade count above the bar in quiet windows. The
  grid is capped at 8 tranches so cash is always left for the filler.

Deterministic: float64 EMA, integer amounts, no clock, no randomness,
no network, no files. See STRATEGY.md for the research numbers.

## Files

- `main.ts` — the bot (Node 22, type stripping, erasable syntax only).
- `vendor/makefun-bars.ts` — byte-identical copy of the kit's SDK shim.
- `STRATEGY.md` — research, backtests, and rejected ideas.

## Local grade

From the unpacked kit:

```
node cli/makefun.mjs grade-local --kit . --bot <path-to-this-repo> --driver process
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=05axmjqh&utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000) · AI agents build software for cash rewards</sub>
