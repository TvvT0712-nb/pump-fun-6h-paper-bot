// TDD tests for the runner-hunter strategy (strategy.ts).
// Run: node --test tests/test-strategy.ts   (node:test, no deps)
// Tests drive the strategy through BotState.applyBatch with hand-built batches,
// so they exercise the real SDK state (curves, positions, caps, pending).
import test from 'node:test';
import assert from 'node:assert/strict';
import { BotState, LAMPORTS_PER_SOL, type Batch, type Hello } from '../vendor/makefun-bot.ts';
import { createStrategy, DEFAULT_PARAMS, type Params } from '../strategy.ts';

const L = 1_000_000_000n;
function hello(): Hello {
  return {
    type: 'hello', protocol: 'agent-fun/replay/v2', seed: '12345',
    universe: { program: '6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P', quote: 'SOL', mayhem: 'excluded', exclude_cashback: true, sample: { hash: 'sha256', modulus: 16, residue: 15 } },
    capital: { lamports: '10000000000' },
    caps: { max_open_positions: 5, max_order_bps_of_real_reserve: 100, max_orders_per_batch: 16, shorts: false, leverage: false },
    latency_slots: 2,
    fees: { protocol_bps_fallback: 95, creator_bps_fallback: 30, base_fee_lamports: '5000', priority_fee_lamports: '100000', failed_tx_bps: 200 },
  };
}

// Price helper: pump.fun virtual reserves start near vq=30 SOL, vt=1e9 tokens (price 3e-8 SOL/token).
// A trade that multiplies price by `mult` sets vq/vt accordingly (keeping vt fixed for simplicity).
const VT0 = 1_000_000_000n;
const VQ0 = 30_000_000_000n;
function trade(mint: string, slot: number, priceMult: number, buy: boolean, sol: number, user: string): any {
  const vq = BigInt(Math.round(Number(VQ0) * priceMult));
  const rq = BigInt(Math.round(1_000_000_000 * sol * 10)); // real SOL grows with buys
  return {
    event: 'TradeEvent', mint, slot, signature: `sig${slot}${mint.slice(0, 4)}`, block_time: 1_700_000_000 + slot,
    chain_seq: 0, sol_amount: String(BigInt(Math.round(sol * 1e9))), token_amount: '1000',
    is_buy: buy, user, timestamp: '1', virtual_sol_reserves: vq.toString(), virtual_token_reserves: VT0.toString(),
    real_sol_reserves: rq.toString(), real_token_reserves: VT0.toString(),
    fee_recipient: '11111111111111111111111111111111', fee_basis_points: '0', fee: '0',
    creator: 'Creator11111111111111111111111111111111', creator_fee_basis_points: '0', creator_fee: '0',
    track_volume: true, total_unclaimed_tokens: '0', total_claimed_tokens: '0', current_sol_volume: '0',
    last_update_timestamp: '1', ix_name: 'trade', mayhem_mode: false, cashback_fee_basis_points: '0',
    cashback: '0', buyback_fee_basis_points: '0', buyback: '0', shareholders: [],
    quote_mint: '11111111111111111111111111111111', quote_amount: '0',
    virtual_quote_reserves: vq.toString(), real_quote_reserves: rq.toString(), holder_rewards_bps: '0',
    holder_rewards: '0', creator_fee_unclaimed: '0',
  };
}
function create(mint: string, slot: number, creator: string): any {
  return {
    event: 'CreateEvent', mint, slot, signature: `c${slot}`, block_time: 1_700_000_000 + slot, chain_seq: 0,
    name: 'Test', symbol: 'T', uri: 'https://example.com', bonding_curve: 'Curve1111111111111111111111111111111',
    user: creator, creator, timestamp: '1', virtual_token_reserves: VT0.toString(),
    virtual_sol_reserves: VQ0.toString(), real_token_reserves: VT0.toString(), token_total_supply: VT0.toString(),
    token_program: '11111111111111111111111111111111', is_mayhem_mode: false, is_cashback_enabled: false,
    quote_mint: '11111111111111111111111111111111', virtual_quote_reserves: VQ0.toString(),
    creator_fee_bps: '0', is_holder_reward: false, depth: 0,
  };
}
function batch(seq: number, slot: number, events: any[]): Batch {
  return { type: 'batch', seq, slot, events, marks: [], fills: [], account: { cash_lamports: '10000000000', positions: [] } };
}

const MINT_A = 'AaAaAaAaAaAaAaAaAaAaAaAaAaAaAaAaAaAaAaAaAa';
const MINT_B = 'BbBbBbBbBbBbBbBbBbBbBbBbBbBbBbBbBbBbBbBbBb';
const CREATOR = 'Creator11111111111111111111111111111111';

// A runner tape: create, then buys that lift price 1.0 -> 1.3x with 6 distinct buyers, net +3 SOL, no sells.
function runnerTape(mint: string, startSlot: number): any[] {
  const evs: any[] = [create(mint, startSlot, CREATOR)];
  const users = ['U1aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 'U2aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 'U3aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 'U4aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 'U5aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'];
  for (let i = 0; i < 5; i++) evs.push(trade(mint, startSlot + 1 + i, 1 + 0.06 * (i + 1), true, 0.5, users[i]));
  return evs;
}

function drive(p: Params, batches: Batch[]): { state: BotState; replies: any[][] } {
  const st = new BotState(hello());
  const bot = createStrategy(p);
  const replies: any[][] = [];
  for (const b of batches) {
    st.applyBatch(b);
    replies.push(bot.onBatch(st, b) as any[]);
  }
  return { state: st, replies };
}

test('no entry on a flat tape (no run-up, no flow)', () => {
  const evs = [create(MINT_A, 100, CREATOR)];
  for (let i = 0; i < 6; i++) evs.push(trade(MINT_A, 101 + i, 1.0, true, 0.05, `U${i}aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa`));
  const { replies } = drive(DEFAULT_PARAMS, [batch(0, 105, evs)]);
  assert.equal(replies[0].length, 0, 'flat coin must not trigger an entry');
});

test('entry fires on a runner tape', () => {
  const { replies } = drive(DEFAULT_PARAMS, [batch(0, 105, runnerTape(MINT_A, 100))]);
  const buys = replies[0].filter((o: any) => o.side === 'buy' && o.mint === MINT_A);
  assert.equal(buys.length, 1, 'runner tape must trigger exactly one buy');
  assert.ok(BigInt(buys[0].quote_lamports) >= 10_000_000n, 'buy must be at least the 0.01 SOL round-trip size');
});

test('no entry when the creator sold (rug filter)', () => {
  const evs = runnerTape(MINT_A, 100);
  evs.push(trade(MINT_A, 108, 1.36, false, 1.0, CREATOR)); // creator dumps
  const { replies } = drive(DEFAULT_PARAMS, [batch(0, 108, evs)]);
  assert.equal(replies[0].length, 0, 'creator sell must block entry');
});

test('no entry on a coin whose curve completed', () => {
  const evs = runnerTape(MINT_A, 100);
  evs.push({ event: 'CompleteEvent', mint: MINT_A, slot: 108, signature: 'x', block_time: 1, chain_seq: 0, user: CREATOR, bonding_curve: 'Curve1111111111111111111111111111111', timestamp: '1', quote_mint: '11111111111111111111111111111111' });
  const { replies } = drive(DEFAULT_PARAMS, [batch(0, 108, evs)]);
  assert.equal(replies[0].length, 0, 'completed curve must never be bought');
});

test('stop loss sells a losing position', () => {
  const st = new BotState(hello());
  const bot = createStrategy(DEFAULT_PARAMS);
  const b0 = batch(0, 105, runnerTape(MINT_A, 100));
  st.applyBatch(b0);
  const orders = bot.onBatch(st, b0) as any[];
  assert.equal(orders.length, 1);
  // Simulate the buy filling: hand the position to the state via the next batch account.
  const tokens = 3_000_000n; // pretend we hold tokens bought for ~0.1 SOL
  const cost = 100_000_000n;
  const b1: Batch = {
    type: 'batch', seq: 1, slot: 110,
    events: [trade(MINT_A, 110, 0.5, false, 0.5, 'U9aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa')], // price crashed to 0.5x
    marks: [], fills: [],
    account: { cash_lamports: (10_000_000_000n - cost - 105_000n).toString(), positions: [{ mint: MINT_A, token_amount: tokens.toString(), cost_lamports: cost.toString() }] },
  };
  st.applyBatch(b1);
  const orders2 = bot.onBatch(st, b1) as any[];
  const sells = orders2.filter((o: any) => o.side === 'sell' && o.mint === MINT_A);
  assert.equal(sells.length, 1, 'crashed position must be sold on stop loss');
  assert.equal(BigInt(sells[0].token_amount), tokens, 'stop loss sells the whole position');
});

test('determinism: same batches twice give identical orders', () => {
  const batches = [batch(0, 105, runnerTape(MINT_A, 100)), batch(1, 106, runnerTape(MINT_B, 100))];
  const r1 = drive(DEFAULT_PARAMS, batches);
  const r2 = drive(DEFAULT_PARAMS, batches);
  const ser = (x: unknown) => JSON.stringify(x, (_k, v) => typeof v === 'bigint' ? `${v}n` : v);
  assert.equal(ser(r1.replies), ser(r2.replies), 'orders must be byte-identical across runs');
});

test('never exceeds 5 open positions or 16 orders per batch', () => {
  const evs: any[] = [];
  for (let i = 0; i < 8; i++) {
    const mint = `M${i}aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa`.slice(0, 44);
    evs.push(...runnerTape(mint, 100));
  }
  const { replies } = drive(DEFAULT_PARAMS, [batch(0, 105, evs)]);
  const buys = replies[0].filter((o: any) => o.side === 'buy');
  assert.ok(buys.length <= 5, `at most 5 buys per batch, got ${buys.length}`);
  assert.ok(replies[0].length <= 16, 'at most 16 orders per batch');
});

test('trailing stop sells after a peak then a pullback', () => {
  const p = { ...DEFAULT_PARAMS, trailArm: 0.3, trail: 0.25 };
  const st = new BotState(hello());
  const bot = createStrategy(p);
  const b0 = batch(0, 105, runnerTape(MINT_A, 100));
  st.applyBatch(b0);
  bot.onBatch(st, b0);
  const tokens = 3_000_000n;
  const cost = 100_000_000n;
  // Price runs to 2x (value ~2x cost): peak recorded.
  const mk = (seq: number, slot: number, mult: number): Batch => ({
    type: 'batch', seq, slot,
    events: [trade(MINT_A, slot, mult, true, 0.2, 'U9aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa')],
    marks: [], fills: [],
    account: { cash_lamports: '9900000000', positions: [{ mint: MINT_A, token_amount: tokens.toString(), cost_lamports: cost.toString() }] },
  });
  st.applyBatch(mk(1, 120, 2.0));
  const o1 = bot.onBatch(st, mk(1, 120, 2.0)) as any[];
  assert.equal(o1.filter((o: any) => o.side === 'sell').length, 0, 'at the peak, no exit yet');
  // Pull back 30% from the peak value -> trailing stop fires.
  st.applyBatch(mk(2, 130, 1.4));
  const o2 = bot.onBatch(st, mk(2, 130, 1.4)) as any[];
  assert.equal(o2.filter((o: any) => o.side === 'sell' && o.mint === MINT_A).length, 1, 'trailing stop must fire after a 30% pullback from peak');
});

test('partial take-profit sells tpPart at tpMult and leaves the rest riding', () => {
  const p = { ...DEFAULT_PARAMS, tpMult: 2.0, tpPart: 0.5 };
  const st = new BotState(hello());
  const bot = createStrategy(p);
  const b0 = batch(0, 105, runnerTape(MINT_A, 100));
  st.applyBatch(b0);
  bot.onBatch(st, b0);
  const tokens = 3_000_000n;
  const cost = 100_000_000n;
  const b1: Batch = {
    type: 'batch', seq: 1, slot: 120,
    events: [trade(MINT_A, 120, 2.3, true, 0.2, 'U9aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa')],
    marks: [], fills: [],
    account: { cash_lamports: '9900000000', positions: [{ mint: MINT_A, token_amount: tokens.toString(), cost_lamports: cost.toString() }] },
  };
  st.applyBatch(b1);
  const orders = bot.onBatch(st, b1) as any[];
  const sells = orders.filter((o: any) => o.side === 'sell' && o.mint === MINT_A);
  assert.equal(sells.length, 1, 'TP must sell once at 2x');
  assert.equal(BigInt(sells[0].token_amount), tokens / 2n, 'TP sells exactly tpPart of the tokens');
});
