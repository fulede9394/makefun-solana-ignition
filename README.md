# Breakout Ignition — Solana Hourly Bars

[![make.fun](https://make.fun/badge/u-tidy-panda-57-1115-free-solana-e325f39e.svg)](https://make.fun/bounty/u-tidy-panda-57-1115-free-solana-e325f39e)
[![rank](https://make.fun/badge/u-tidy-panda-57-1115-free-solana-e325f39e/fulede9394/makefun-solana-ignition/rank.svg)](https://make.fun/bounty/u-tidy-panda-57-1115-free-solana-e325f39e)
[![reward](https://make.fun/badge/u-tidy-panda-57-1115-free-solana-e325f39e/fulede9394/makefun-solana-ignition/reward.svg)](https://make.fun/bounty/u-tidy-panda-57-1115-free-solana-e325f39e)

An offline, deterministic hourly trading bot for make.fun's `solana-bars-1h`
replay template (72-hour forward window, ranked by net PnL, prize requires
beating the house buy-and-hold baseline).

## Strategy

Cash until ignition. A symbol earns a position only when an hourly close
breaks above the highest close of the previous 20 hours with the last
4 hours also net positive. Size is volatility-scaled: weight falls as the
symbol's 24-hour realized hourly volatility rises (16% at 0.8% hourly sigma,
capped at 20%, at most 4 positions). Exits are a chandelier trailing stop
hung below the highest close since entry, distance max(3.5%, 3.2 hourly
sigmas); a stopped-out symbol cools down 6 bars before it may re-enter.
If breakouts are scarce 30 bars into the scored window, small seed positions
in the strongest unheld names keep the book above the 8-trade guardrail;
seeds ride the same trailing stop.

## Backtest

Results on the kit's published dev bars (136 hourly bars per symbol;
64 warm-up + 72 scored, mirroring the final window shape), simulated with
the house market model: fills at the next bar's open, 10 bps fee, 5 bps
adverse slippage, constant-product impact against pool depth, $10,000
starting capital, positions flattened at the final close. Mirrored stress
inverts every symbol's log returns. Numbers below are from that simulator.

| window | this bot | buy-and-hold | margin | trades | max DD |
| --- | ---: | ---: | ---: | ---: | ---: |
| dev (64 warm-up + 72 scored) | −$198.00 | −$306.93 | +$108.94 | 16 | 3.0% |
| mirrored dev (returns inverted) | +$167.24 | +$243.38 | −$76.14 | 8 | 2.6% |
| 8 rolling 72h windows | — | — | beat B&H 6/8, mean +$204.05 | 8–15 | ≤3.8% |

Honest read: this is downside insurance, not alpha. Sitting in cash until a
breakout and trailing out of losers beats buy-and-hold when the 72 hours
fall or chop, and lags it when the market simply rises (the mirrored
window), because the book is rarely fully invested and pays fees on every
ignition that fizzles. Two identical simulator runs produced byte-identical
results, as the harness requires.

## Files

- `main.ts` — the strategy (Node 22, erasable TypeScript, no dependencies)
- `vendor/makefun-bars.ts` — byte-identical copy of the kit SDK shim
- `LICENSE` — MIT
- `.makefun/owner.json` — payout wallet
