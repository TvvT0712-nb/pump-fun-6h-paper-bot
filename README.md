# Pump.fun 6H Paper Bot Sprint

[![make.fun](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8.svg)](https://make.fun/competitions/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8)
[![rank](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8/TvvT0712-nb/pump-fun-6h-paper-bot/rank.svg)](https://make.fun/competitions/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8)
[![reward](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8/TvvT0712-nb/pump-fun-6h-paper-bot/reward.svg)](https://make.fun/competitions/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8)

A deterministic paper-trading bot for the [Pump.fun 6H Paper Bot Sprint](https://make.fun/competitions/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8)
on make.fun (`pumpfun-replay/v2`, 10 SOL paper money, ranked by net PnL).

## Strategy: runner-hunter

Pump.fun coins are a fat-tail market: ~12% of coins peak ≥3x from their first
trade and ~4% peak ≥10x, while the median coin ends below its start. The money
is in the tail, and the tail is only catchable at launch prices — by the time a
+50% spike is visible, the move is mostly over (after a spike, −20% arrives
before +100% in 47–100% of cases).

- **Buy the launch, not the spike.** Enter within the first 5 slots at
  near-create prices, in a small first tranche (0.02 SOL), only when the
  creator has not sold, there are no sells yet, and the creator's own buy is
  small (≤0.5 SOL — big dev buys are a strong negative signal).
- **Pyramid into strength only.** Add up to 1.5 SOL per position in 0.3 SOL
  steps, each only after the price has risen another 20% above the last buy.
- **Let winners run.** No fixed take-profit: ride under a trailing stop
  (arms at +20%, exits on a 35% pullback from the peak value).
- **Cut losers fast.** Hard stop at −25% of cost, and a 120-slot maximum hold
  (waived while the position is up ≥20%) to free the slot for the next launch.
- **Tight slippage on buys (5%)** so a fill that jumps far past the decision
  price is refused instead of chasing the top.

## Results (dev window, local sim)

| window | net PnL | coins | max DD |
|---|---|---|---|
| Q1 (6h) | −0.28 SOL | 41+ | |
| Q2 (6h) | −0.58 SOL | 41+ | |
| Q3 (6h) | +1.28 SOL | 41+ | |
| Q4 (6h) | +3.06 SOL | 41+ | |
| full 24h | **+3.86 SOL** | 231 | 0.105 |

Mean +0.87 SOL per 6h window across four fail-key draws; still +2.62 SOL at
2x fees. Beats every kit pilot on the same window (sniper −0.49, reversion
−4.02, momentum −9.39, equal-weight −0.02, hold-cash 0.00).

## Layout

- `main.ts` — entrypoint (`node /bot/main.ts`)
- `strategy.ts` — the strategy (own code, written from scratch in-session)
- `vendor/makefun-bot.ts` — the kit's `sdk/ts/makefun-bot.ts`, vendored byte
  for byte
- `tests/test-strategy.ts` — unit tests (`node --test tests/test-strategy.ts`)
- `NOTES.md` — research notes: data findings, sweep history, winning bar

## License

MIT — see `LICENSE`.
