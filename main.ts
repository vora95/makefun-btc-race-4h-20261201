// Ladder-dip scalp bot for btc-race-4h-20261201-1000 (cbBTC/USDC, 1-minute bars).
//
// Idea (researched on the frozen 24h dev window, 1440 bars, BTC +2.9%):
// 1-minute BTC noise (std ~7.5 bps) is far smaller than a round trip's cost
// (~26 bps: 4 bps fee + 2 bps slippage + ~7-14 bps pool impact), so fast
// momentum/RSI scalps bleed fees on every window we tested. What works is
// mean reversion with real room: buy dips in $100 tranches on a ladder
// (each next tranche 0.1% lower), sell one tranche at a time when the
// close is 0.5% above the grid's average entry. That core made +$15-22 on
// the dev window with max drawdown ~2%.
// The race window is only 240 bars and needs >= 20 filled trades, so a
// second sleeve keeps the trade pace: when filled trades fall behind a
// front-loaded schedule (22 trades by bar 200) it buys one $100 "filler"
// tranche, exited at +0.5%, -0.3%, or after 20 bars. The filler costs a
// little per round trip but guarantees the guardrail in quiet windows.
// The grid is capped at 8 tranches so cash is always left for the filler.
//
// All decisions are deterministic: float64 EMA on closes, integer math for
// amounts, no clock, no randomness, no network, no files.

import { runBars, type BarsState, type BuyInput, type SellInput } from './vendor/makefun-bars.ts';

const SYMBOL = 'CBBTC';
/** One tranche: 100 USDC = 100,000,000 quote units (6 decimals). */
const TRANCHE = 100_000_000n;
/** Sell target: $100.50 worth, so integer truncation never drops a sell
 *  below the $100 minimum notional. */
const SELL_TARGET = 100_500_000n;
/** Max grid tranches held at once; total tranches (grid + filler) cap at 10. */
const MAX_GRID = 8;
const MAX_TOTAL = 10;
/** EMA span for the dip reference. */
const EMA_N = 10;
/** Buy the first grid tranche at 0.1% below the EMA. */
const DIP_BPS = 10;
/** Each further ladder tranche 0.1% below the previous buy. */
const STEP_BPS = 10;
/** Sell a grid tranche at 0.5% above the grid's average entry. */
const TAKE_BPS = 50;
/** Filler exits: +0.5% take, -0.3% stop, 20 bars max hold. */
const FILLER_TAKE_BPS = 50;
const FILLER_STOP_BPS = 30;
const FILLER_HOLD = 20;
/** Pace schedule: 22 trades by scored bar 200 (front-loaded so the 20-trade
 *  guardrail is met with room before the window ends). */
const PACE_TRADES = 22;
const PACE_HORIZON = 200;
/** Slippage cap per order, 1% past the close it was decided on. */
const MAX_SLIPPAGE_BPS = 100;

const BPS = 10_000;

interface Entry {
  price: number; // close (float, price_scale units) at which the tranche was decided
  kind: 'grid' | 'filler';
  born: number; // scored-batch count at decision time
  clientId: string; // the buy order's client id
  sellId: string | null; // the sell order's client id, once a sell is sent
  /** Units actually received (set on the buy fill); null while unconfirmed. */
  qty: bigint | null;
  /** Units of this tranche not yet sold. */
  remaining: bigint;
}

/** EMA(10): seeded as the mean of the first 10 closes, then standard EMA. */
let ema: number | null = null;
const warm: number[] = [];
/** Scored batches seen (warm-up batches, if any, do not count). */
let n = 0;
/** Tranches currently held (confirmed by a fill) or awaiting their fill. */
const entries: Entry[] = [];
/** Client ids whose fills have not been reported yet. */
const pending = new Set<string>();
/** Orders sent so far (drives the pace schedule). */
let tradesSent = 0;
let nextId = 1;
/** Last confirmed grid buy price (float close), for the ladder step. */
let lastBuy: number | null = null;
/** Whether a filler tranche is currently open or pending. */
let fillerOpen = false;

function clientId(prefix: string): string {
  return `${prefix}${nextId++}`;
}

/** Qty of CBBTC worth `value` quote units at the given close price. */
function qtyForValue(value: bigint, closePrice: bigint): bigint {
  // value = qty * price * 10^quote_scale / 10^(qty_scale + price_scale)
  //       = qty * price / 10^7  (quote 6, qty 8, price 5)
  return (value * 10_000_000n) / closePrice;
}

await runBars({
  onBatch(state, batch) {
    // Reconcile fills reported on this batch: a confirmed buy opens its
    // tranche (recording the units received), a confirmed sell consumes
    // units FIFO from the oldest tranches, a rejection drops the order.
    for (const fill of batch.fills) {
      if (!pending.has(fill.client_id)) continue;
      pending.delete(fill.client_id);
      const idx = entries.findIndex((e) => e.clientId === fill.client_id || e.sellId === fill.client_id);
      if (idx < 0) continue;
      const entry = entries[idx]!;
      if (fill.side === 'buy') {
        if (fill.status === 'filled') {
          entry.qty = BigInt(fill.qty);
          entry.remaining = BigInt(fill.qty);
          // Confirmed: the ladder step now rests on a real buy.
          if (entry.kind === 'grid') lastBuy = entry.price;
        } else {
          // Rejected buy: the tranche never opened.
          if (entry.kind === 'filler') fillerOpen = false;
          entries.splice(idx, 1);
        }
      } else {
        entry.sellId = null;
        if (fill.status === 'filled') {
          // Consume the sold units FIFO from the oldest tranches.
          let left = BigInt(fill.qty);
          while (left > 0n && entries.length > 0) {
            const first = entries[0]!;
            const take = first.remaining < left ? first.remaining : left;
            first.remaining -= take;
            left -= take;
            if (first.remaining === 0n) {
              if (first.kind === 'filler') fillerOpen = false;
              entries.shift();
            }
          }
        }
        // A rejected sell keeps the tranche: it will be sent again.
      }
    }

    const bar = batch.bars.find((b) => b.symbol === SYMBOL);
    if (bar === undefined) return [];
    const close = Number(bar.c);

    // EMA updates on every bar, warm-up included, so it is seeded by the
    // time trading opens.
    if (ema === null) {
      warm.push(close);
      if (warm.length >= EMA_N) ema = warm.reduce((a, x) => a + x, 0) / EMA_N;
    } else {
      ema += (2 / (EMA_N + 1)) * (close - ema);
    }
    if (state.warmingUp || ema === null) return [];
    n += 1;

    const grid = entries.filter((e) => e.kind === 'grid' && e.qty !== null);
    const held = state.positions.get(SYMBOL)?.qty ?? 0n;

    // 1) Filler exits: take, stop, or max hold, oldest filler first.
    // Skip a tranche whose sell is already awaiting its fill.
    for (const e of entries) {
      if (e.kind !== 'filler' || e.sellId !== null || e.qty === null) continue;
      if (
        close >= (e.price * (BPS + FILLER_TAKE_BPS)) / BPS ||
        close <= (e.price * (BPS - FILLER_STOP_BPS)) / BPS ||
        n - e.born >= FILLER_HOLD
      ) {
        return [sellTranche(state, held, BigInt(bar.c), e)];
      }
    }

    // 2) Grid sell: close 0.5% above the grid's average entry -> sell the
    // oldest grid tranche without a sell already in flight.
    if (grid.length > 0) {
      const avg = grid.reduce((a, e) => a + e.price, 0) / grid.length;
      if (close >= (avg * (BPS + TAKE_BPS)) / BPS) {
        const target = grid.find((e) => e.sellId === null);
        if (target !== undefined) return [sellTranche(state, held, BigInt(bar.c), target)];
      }
    }

    // 3) Grid buys: first tranche on a dip below the EMA, then ladder steps.
    if (grid.length < MAX_GRID) {
      if (state.cash >= TRANCHE) {
        if (grid.length > 0 && lastBuy !== null) {
          if (close <= (lastBuy * (BPS - STEP_BPS)) / BPS) {
            return [buyTranche(close, 'grid')];
          }
        } else if (close <= (ema * (BPS - DIP_BPS)) / BPS) {
          return [buyTranche(close, 'grid')];
        }
      }
    }

    // 4) Filler buy: behind the pace schedule, cash and room permitting.
    if (!fillerOpen && entries.length < MAX_TOTAL && state.cash >= TRANCHE) {
      const expected = (PACE_TRADES * Math.min(n, PACE_HORIZON)) / PACE_HORIZON;
      if (tradesSent < expected) {
        return [buyTranche(close, 'filler')];
      }
    }
    return [];
  },
});

function buyTranche(close: number, kind: 'grid' | 'filler'): BuyInput {
  const id = clientId(kind === 'grid' ? 'g' : 'f');
  entries.push({ price: close, kind, born: n, clientId: id, sellId: null, qty: null, remaining: 0n });
  pending.add(id);
  if (kind === 'filler') fillerOpen = true;
  tradesSent += 1;
  return { side: 'buy', symbol: SYMBOL, notional_quote_units: TRANCHE, max_slippage_bps: MAX_SLIPPAGE_BPS, client_id: id };
}

function sellTranche(state: BarsState, held: bigint, closePrice: bigint, entry: Entry): SellInput {
  // Sell the tranche's units, but never below the $100 minimum notional:
  // top the quantity up to $100.50 worth at the close (the extra comes off
  // the next tranche), or sell everything held if that is smaller.
  let qty = entry.remaining;
  const minQty = qtyForValue(SELL_TARGET, closePrice);
  if (qty < minQty) qty = minQty;
  if (qty > held) qty = held;
  if (qty <= 0n) qty = held;
  // A fresh client id: the harness rejects a reused one.
  const id = clientId('s');
  entry.sellId = id;
  pending.add(id);
  tradesSent += 1;
  void state;
  return { side: 'sell', symbol: SYMBOL, qty, max_slippage_bps: MAX_SLIPPAGE_BPS, client_id: id };
}
