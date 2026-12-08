// Pump.fun 6H Paper Bot Sprint — entrypoint.
//
// A runner-hunter for the agent-fun/replay/v2 pump.fun replay: buy launches in
// their first slots at near-create prices (small first tranche), pyramid into
// strength only, ride winners under a trailing stop, cut losers at a hard stop,
// free the slot fast when a coin goes stale. See strategy.ts and NOTES.md.
//
// Run by the grader as `node /bot/main.ts` (Node strips the types; no build,
// no install). Deterministic by construction: no clock, no randomness, no I/O.

import { runBot } from './vendor/makefun-bot.ts';
import { createStrategy, DEFAULT_PARAMS } from './strategy.ts';

await runBot(createStrategy(DEFAULT_PARAMS));
