# Strategy notes — btc-race-4h-20261201-1000

## Dev window facts (frozen 24h, 1440 one-minute bars, dataset eba532f5…)

- BTC +2.90% over the window (59,207 → 60,926). 1-minute return std 7.5 bps.
- Only 14 bars moved more than 26 bps in a minute — a full-size round trip
  costs ~26 bps (4 bps fee + 2 bps slippage + ~7–14 bps pool impact), so
  single-bar scalps cannot pay.
- Lag-1 return autocorrelation +0.11 (slight momentum at 1 minute).

## What was tested (Python backtester replicating the harness fill model:
## fill at next bar's open, 4 bps fee, 2 bps slippage, constant-product
## impact against the bar's open depth; final flatten at last close)

| Idea | Dev PnL | Trades | Verdict |
| --- | --- | --- | --- |
| Buy & hold | +25.32 | 1 | fails 20-trade guardrail |
| EMA cross 5/13, 8/21 (various take/stop) | −65 to −132 | 56–90 | whipsaw + fees |
| RSI(7/14) 30/70, 40/60 | −68 to −218 | 49–167 | fees dominate |
| Trough buy (k-bar low) / peak sell | −83 to −262 | 49–173 | fees dominate |
| Dip vs EMA, full size, take 0.5–0.8% | +10 to +18 | 4–13 | profitable, too few trades |
| Grid $100 tranches, avg-entry take 0.5% | +22.01 | 105 | core; worst 240-bar block 9 trades |
| Grid + pace filler (FINAL) | +15.12 | 78 | all 21 sliding 240-bar windows ≥22 trades |

## Final parameters

- EMA(10), seeded as mean of first 10 closes.
- Grid: first buy at close ≤ EMA × 0.999; ladder step 0.1% down; max 8
  tranches of $100; sell oldest tranche at close ≥ avg entry × 1.005.
- Filler: pace target 22 trades by scored bar 200; one $100 tranche at a
  time; exit +0.5% / −0.3% / 20 bars. Total tranches capped at 10 so the
  filler always has cash.
- Max slippage 100 bps per order.

## Sliding-window robustness (fresh 240-bar windows, step 60, 21 windows)

- Min trades 22, mean trades 27.1, 0 windows under 20 trades.
- Mean PnL +0.07, min PnL −10.05 (down windows: price −1.1% to −1.4%;
  the grid buys dips into the fall and the window ends before recovery).
- Max drawdown on the full dev window 2.11% (guardrail 25%).

## Rejected

- Stop-loss (0.5–0.8%) and max-hold on the grid: full-dev PnL collapsed
  to +0.16 / +3.42 — stops realise the dips the grid is built to ride out.
- Regime filter (buy only when EMA10 ≥ EMA60): full-dev PnL +3.52 — the
  early down-drift dips are where the profit comes from once price recovers.
- Per-tranche take-profit (sell each tranche at its own +0.5%): +11.28 —
  the first (highest) tranche waits too long; average-entry sells cycle
  faster.
- Filler entry gated on a micro-dip: fewer trades / worse mean PnL.
