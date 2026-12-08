// Runner-hunter: a pump.fun bonding-curve paper bot for agent-fun/replay/v2.
//
// Idea (from dev-window research, see NOTES.md): ~12% of coins peak >=3x from their
// first trade and ~4% peak >=10x, but the median coin ends below its start. The money
// is in the fat tail, and the tail announces itself early: coins that peak >=3x show,
// in their first 10 trades, a price already up >=50% (P(>=3x | +50%) = 0.41 vs 0.12
// base), zero sells (0.41), fast trading (first 10 trades inside ~3 slots) and strong
// net inflow (median 12.7 SOL vs 2.8). Big creator buys are a *bad* sign (median
// creator buy 0.10 SOL for runners vs 0.79 for the rest).
//
// So: buy early into a confirmed early run (price up, net inflow, several distinct
// buyers, no sells, creator has not sold), in a small first tranche; pyramid into
// strength only; never take a small fixed profit — let the tail run under a trailing
// stop, cut losers at a hard stop, and free the slot when a coin goes stale. One
// position per coin, at most maxOpen positions, tiny probe round-trips only as a
// guardrail safety net (20 distinct coins with >=0.01 SOL round trips).
//
// Pure function of the batches: no clock, no randomness, no I/O, iteration only over
// insertion-ordered maps fed by the batch stream, so the two graded executions
// produce byte-identical action logs.

import type { Batch, Bot, BotState, OrderInput, Pubkey } from './vendor/makefun-bot.ts';

export interface Params {
  /** Entry: price now over create price, minus 1 (lower bound). */
  minRunup: number;
  /** Entry: same, upper bound (do not chase a vertical move). */
  maxRunup: number;
  /** Entry: net SOL bought since first sight, at least this. */
  minNetSol: number;
  /** Entry: distinct buying wallets seen, at least this. */
  minBuyers: number;
  /** Entry: distinct buying wallets seen, at most this (0 = off). Few buyers means
   * really early, before the crowd piles in. */
  maxBuyers: number;
  /** Entry: sells seen before entry, at most this. */
  maxSells: number;
  /** Entry: creator buy in the opening tape, at most this SOL (big dev buys dump). */
  maxDevBuySol: number;
  /** Entry: real SOL reserve window at decision time. */
  minRqSol: number;
  maxRqSol: number;
  /** Entry: slots since create/first sight, at most this. */
  maxEntryAge: number;
  /** Early entry: within this many slots of creation, a lower bar applies (buy the
   * launch before the spike, then pyramid as it proves itself). */
  earlyAge: number;
  /** Early entry: price now over create price, minus 1 (lower bound). */
  earlyMinRunup: number;
  /** Early entry: net SOL bought since first sight, at least this. */
  earlyMinNetSol: number;
  /** Early entry: distinct buying wallets seen, at least this. */
  earlyMinBuyers: number;
  /** Early entry: first buy size (SOL); pyramid adds bring it up to stakeSol. */
  earlyInitialSol: number;
  /** SOL to put into one position in total. */
  stakeSol: number;
  /** First buy of a position (SOL). */
  initialSol: number;
  /** Each pyramid add (SOL). */
  addSol: number;
  /** Add only once price is this much above the last buy's decision price. */
  addStep: number;
  /** Add only while net SOL over the entry window is at least this. */
  addNetSol: number;
  /** Smallest buy worth sending. */
  minBuySol: number;
  /** Slippage on buys (bps); sells always go out wide so a position never gets stuck. */
  buySlipBps: number;
  /** Exit: sell all when liquidation value falls to cost * (1 - stopLoss). */
  stopLoss: number;
  /** Trailing stop arms once value reaches cost * (1 + trailArm). */
  trailArm: number;
  /** ...then exit when value falls to peak * (1 - trail). */
  trail: number;
  /** Partial take-profit: at value >= cost * tpMult sell tpPart of the tokens (0 = off). */
  tpMult: number;
  tpPart: number;
  /** Exit after holding this many slots unless up at least holdIfUp. */
  maxHold: number;
  holdIfUp: number;
  /** Exit when no trade has hit the coin for this many slots. */
  staleSlots: number;
  /** Exit when net SOL over the last fadeWindow slots falls below -fadeNetSol (0 = off). */
  fadeWindow: number;
  fadeNetSol: number;
  /** Exit at once when the creator sells while held. */
  exitOnDevSell: boolean;
  /** Slots to wait after an exit before the same coin may be bought again. */
  cooldown: number;
  /** Most entries per coin over the run. */
  maxEntries: number;
  /** Most new entries in one batch (keeps launches from eating all 5 slots at once). */
  maxEntriesPerBatch: number;
  /** Most positions this strategy holds at once (<= caps.max_open_positions). */
  maxOpen: number;
  /** Guardrail safety net: distinct coins to reach with >=0.01 SOL round trips. */
  targetCoins: number;
  /** Slots after the first batch before probes may start. */
  probeAfterSlots: number;
  /** Probe buy size (SOL). */
  probeSol: number;
}

export const DEFAULT_PARAMS: Params = {
  minRunup: 0.15,
  maxRunup: 3.0,
  minNetSol: 0.5,
  minBuyers: 4,
  maxBuyers: 0,
  maxSells: 0,
  maxDevBuySol: 0.5,
  minRqSol: 0.3,
  maxRqSol: 200,
  maxEntryAge: 5,
  earlyAge: 5,
  earlyMinRunup: 0,
  earlyMinNetSol: 0,
  earlyMinBuyers: 0,
  earlyInitialSol: 0.02,
  stakeSol: 1.5,
  initialSol: 0.1,
  addSol: 0.3,
  addStep: 0.2,
  addNetSol: 0,
  minBuySol: 0.01,
  buySlipBps: 500,
  stopLoss: 0.25,
  trailArm: 0.2,
  trail: 0.35,
  tpMult: 0,
  tpPart: 0.5,
  maxHold: 120,
  holdIfUp: 0.2,
  staleSlots: 2000,
  fadeWindow: 100,
  fadeNetSol: 0,
  exitOnDevSell: true,
  cooldown: 150,
  maxEntries: 2,
  maxEntriesPerBatch: 2,
  maxOpen: 5,
  targetCoins: 25,
  probeAfterSlots: 30000,
  probeSol: 0.02,
};

const LAMPORTS = 1e9;
/** Curve fees: protocol 95 bps + creator 30 bps fallback (matches the sim/harness fallback). */
const FEE_BPS = 125n;
const BPS = 10_000n;

interface Tape {
  createdSlot: number;
  creator: string | null;
  /** Price (vq/vt) at first sight. */
  firstPrice: number;
  /** Highest price seen. */
  highPrice: number;
  netSol: number;
  buySol: number;
  sellSol: number;
  buys: number;
  sells: number;
  buyers: Set<string>;
  devBuySol: number;
  devSold: boolean;
  lastTradeSlot: number;
  trades: number;
  entries: number;
  lastExit: number;
  /** Recent trades for flow windows: [slot, signed SOL]. */
  recent: { slot: number; sol: number }[];
}

interface Held {
  opened: number;
  peakValue: number;
  invested: number;
  exiting: boolean;
  filled: boolean;
  lastAddPrice: number;
  tookTp: boolean;
  lastValue: number;
}

const ceilDiv = (a: bigint, b: bigint) => (a + b - 1n) / b;

/** What selling `tokens` against (vq, vt) would pay, after curve fees and one tx fee. */
function sellValueLamports(tokens: bigint, vq: bigint, vt: bigint, txFee: bigint): bigint {
  if (tokens <= 0n || vt <= 0n || vq <= 0n) return 0n;
  const q = (tokens * vq) / (vt + tokens);
  const fee = ceilDiv(q * 95n, BPS) + ceilDiv(q * 30n, BPS);
  const net = q - fee - txFee;
  return net > 0n ? net : 0n;
}

export function createStrategy(p: Params = DEFAULT_PARAMS): Bot {
  const tapes = new Map<Pubkey, Tape>();
  const held = new Map<Pubkey, Held>();
  /** Probe round trips in flight, by mint: false while buying, true once selling. */
  const probes = new Map<Pubkey, boolean>();
  const myCoins = new Set<Pubkey>();
  let firstSlot: number | null = null;

  const tapeOf = (mint: Pubkey, slot: number, price: number, creator: string | null): Tape => {
    let t = tapes.get(mint);
    if (t === undefined) {
      t = {
        createdSlot: slot, creator, firstPrice: price, highPrice: price,
        netSol: 0, buySol: 0, sellSol: 0, buys: 0, sells: 0,
        buyers: new Set(), devBuySol: 0, devSold: false,
        lastTradeSlot: slot, trades: 0, entries: 0, lastExit: -1e12, recent: [],
      };
      tapes.set(mint, t);
    }
    return t;
  };

  /** Net recorded SOL (buys minus sells) over the last `w` slots. */
  const flow = (t: Tape, now: number, w: number): number => {
    let net = 0;
    for (let i = t.recent.length - 1; i >= 0; i--) {
      const tr = t.recent[i]!;
      if (tr.slot <= now - w) break;
      net += tr.sol;
    }
    return net;
  };

  const entryOk = (t: Tape, now: number, rqSol: number, price: number): boolean => {
    if (t.firstPrice <= 0) return false;
    if (rqSol < p.minRqSol || rqSol > p.maxRqSol) return false;
    if (t.sells > p.maxSells) return false;
    if (t.devBuySol > p.maxDevBuySol) return false;
    if (t.devSold) return false;
    if (t.entries >= p.maxEntries) return false;
    if (now - t.lastExit < p.cooldown) return false;
    if (p.maxBuyers > 0 && t.buyers.size > p.maxBuyers) return false;
    const age = now - t.createdSlot;
    const up = price / t.firstPrice - 1;
    if (age <= p.earlyAge) {
      // Early rule: buy the launch on inflow + breadth before the spike.
      if (up < p.earlyMinRunup) return false;
      if (t.netSol < p.earlyMinNetSol) return false;
      if (t.buyers.size < p.earlyMinBuyers) return false;
      return true;
    }
    if (age > p.maxEntryAge) return false;
    if (up < p.minRunup || up > p.maxRunup) return false;
    if (t.netSol < p.minNetSol) return false;
    if (t.buyers.size < p.minBuyers) return false;
    return true;
  };

  return {
    onBatch(state: BotState, batch: Batch): OrderInput[] {
      const now = batch.slot;
      if (firstSlot === null) firstSlot = now;
      const tx = state.txFeeLamports();
      const txSol = Number(tx) / LAMPORTS;
      const cap = state.hello.caps.max_orders_per_batch;
      const orders: OrderInput[] = [];
      const traded = new Set<Pubkey>();
      const devSoldNow = new Set<Pubkey>();

      for (const f of batch.fills) {
        if (f.status === 'filled' && !f.client_id.startsWith('_')) myCoins.add(f.mint);
      }
      for (const e of batch.events) {
        if (e.event === 'CreateEvent') {
          const price = Number(e.virtual_quote_reserves) / Number(e.virtual_token_reserves);
          const t = tapeOf(e.mint, e.slot, price, e.creator);
          t.createdSlot = e.slot;
          t.creator = e.creator;
          t.firstPrice = price;
          t.highPrice = Math.max(t.highPrice, price);
        } else if (e.event === 'TradeEvent') {
          const vq = Number(e.virtual_quote_reserves);
          const vt = Number(e.virtual_token_reserves);
          const price = vt > 0 ? vq / vt : 0;
          const t = tapeOf(e.mint, e.slot, price, e.creator ?? null);
          const sol = Number(e.sol_amount) / LAMPORTS;
          const signed = e.is_buy ? sol : -sol;
          t.netSol += signed;
          if (e.is_buy) {
            t.buySol += sol;
            t.buys++;
            t.buyers.add(e.user);
            if (t.creator !== null && e.user === t.creator) t.devBuySol += sol;
          } else {
            t.sellSol += sol;
            t.sells++;
            if (t.creator !== null && e.user === t.creator) {
              t.devSold = true;
              devSoldNow.add(e.mint);
            }
          }
          t.trades++;
          t.lastTradeSlot = e.slot;
          if (price > t.highPrice) t.highPrice = price;
          t.recent.push({ slot: e.slot, sol: signed });
          traded.add(e.mint);
        } else if (e.event === 'CompleteEvent') {
          tapeOf(e.mint, e.slot, 0, null);
        }
      }
      // Prune recent-trade buffers (keep only what the fade window needs).
      const keepFrom = now - Math.max(p.fadeWindow, p.maxEntryAge) - 5;
      for (const mint of traded) {
        const t = tapes.get(mint)!;
        let cut = 0;
        while (cut < t.recent.length && t.recent[cut]!.slot <= keepFrom) cut++;
        if (cut > 0) t.recent.splice(0, cut);
      }

      const marks = new Map(batch.marks.map((m) => [m.mint, m] as const));
      const pendingByMint = new Map<Pubkey, { buy: boolean; sell: boolean }>();
      for (const po of state.pending.values()) {
        const cur = pendingByMint.get(po.order.mint) ?? { buy: false, sell: false };
        if (po.order.side === 'buy') cur.buy = true;
        else cur.sell = true;
        pendingByMint.set(po.order.mint, cur);
      }
      const valueOf = (mint: Pubkey): { value: number; price: number; rqSol: number } | null => {
        const pos = state.positions.get(mint);
        const curve = state.curves.get(mint);
        if (pos === undefined || curve === undefined) return null;
        const mk = marks.get(mint);
        const vq = mk ? BigInt(mk.virtual_quote_reserves) : curve.virtual_quote_reserves;
        const vt = mk ? BigInt(mk.virtual_token_reserves) : curve.virtual_token_reserves;
        const rq = mk ? BigInt(mk.real_quote_reserves) : curve.real_quote_reserves;
        const price = vt > 0n ? Number(vq) / Number(vt) : 0;
        return { value: Number(sellValueLamports(pos.token_amount, vq, vt, tx)) / LAMPORTS, price, rqSol: Number(rq) / LAMPORTS };
      };

      // ---- Exits first: stops, trailing, TP, stale, fade, dev sell. ----
      for (const [mint, h] of held) {
        const pos = state.positions.get(mint);
        const curve = state.curves.get(mint);
        const pend = pendingByMint.get(mint);
        if (pos === undefined) {
          if (pend === undefined) {
            held.delete(mint);
            const t = tapeOf(mint, now, 0, null);
            if (h.filled) t.lastExit = now;
            else t.entries--;
          }
          continue;
        }
        h.filled = true;
        if (curve === undefined || curve.complete) continue;
        const v = valueOf(mint);
        if (v === null) continue;
        const cost = Number(pos.cost_lamports) / LAMPORTS;
        if (v.value > h.peakValue) h.peakValue = v.value;
        h.lastValue = v.value;
        const t = tapeOf(mint, now, 0, null);
        let exit = h.exiting;
        if (!exit && v.value < cost * (1 - p.stopLoss)) exit = true;
        if (!exit && h.peakValue >= cost * (1 + p.trailArm) && v.value < h.peakValue * (1 - p.trail)) exit = true;
        if (!exit && p.exitOnDevSell && devSoldNow.has(mint)) exit = true;
        if (!exit && now - t.lastTradeSlot > p.staleSlots) exit = true;
        if (!exit && now - h.opened > p.maxHold && v.value < cost * (1 + p.holdIfUp)) exit = true;
        if (!exit && p.fadeNetSol > 0 && flow(t, now, p.fadeWindow) < -p.fadeNetSol) exit = true;
        // Partial take-profit: sell tpPart once, keep the rest riding under the trailing stop.
        if (!exit && p.tpMult > 0 && !h.tookTp && v.value >= cost * p.tpMult) {
          if (pend === undefined || !pend.sell) {
            if (orders.length < cap) {
              const part = (pos.token_amount * BigInt(Math.round(p.tpPart * 10000))) / 10000n;
              if (part > 0n) {
                orders.push({ side: 'sell', mint, token_amount: part, max_slippage_bps: 10_000 });
                h.tookTp = true;
              }
            }
          }
          continue;
        }
        if (!exit) continue;
        h.exiting = true;
        if (pend !== undefined && pend.sell) continue;
        if (orders.length >= cap) break;
        orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: 10_000 });
      }

      // ---- Probe round trips: sell the probe as soon as its buy has landed. ----
      for (const [mint, selling] of probes) {
        const pos = state.positions.get(mint);
        const curve = state.curves.get(mint);
        if (pos === undefined) {
          if (pendingByMint.get(mint) === undefined) probes.delete(mint);
          continue;
        }
        if (curve === undefined || curve.complete || pendingByMint.has(mint)) continue;
        if (orders.length >= cap) break;
        orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: 10_000 });
        if (!selling) probes.set(mint, true);
      }

      // ---- Entries and pyramid adds. ----
      let free = Number(state.freeCashLamports()) / LAMPORTS;
      let slotsLeft = Math.min(p.maxOpen, state.hello.caps.max_open_positions) - state.committedPositionCount();
      let newEntries = 0;
      let exposure = 0;
      for (const [mint, h] of held) exposure += h.invested;
      for (const mint of traded) {
        if (orders.length >= cap) break;
        const curve = state.curves.get(mint);
        if (curve === undefined || curve.complete) continue;
        if (pendingByMint.has(mint) || probes.has(mint)) continue;
        const t = tapes.get(mint)!;
        const h = held.get(mint);
        const price = Number(curve.virtual_quote_reserves) / Number(curve.virtual_token_reserves);
        const rqSol = Number(curve.real_quote_reserves) / LAMPORTS;
        let want = 0;
        if (h === undefined) {
          if (slotsLeft <= 0 || newEntries >= p.maxEntriesPerBatch) continue;
          if (!entryOk(t, now, rqSol, price)) continue;
          want = now - t.createdSlot <= p.earlyAge
            ? Math.min(p.earlyInitialSol, p.stakeSol)
            : Math.min(p.initialSol, p.stakeSol);
        } else {
          // Pyramid into strength only: price stepped up from the last add, flow still positive.
          if (h.exiting || !h.filled || h.invested >= p.stakeSol - p.minBuySol) continue;
          if (price < h.lastAddPrice * (1 + p.addStep)) continue;
          if (flow(t, now, p.maxEntryAge) < p.addNetSol) continue;
          if (rqSol > p.maxRqSol) continue;
          want = Math.min(p.addSol, p.stakeSol - h.invested);
        }
        const capSol = Math.floor(Number(state.maxBuyLamports(mint))) / LAMPORTS;
        let amount = Math.min(capSol, want);
        if (amount > free - txSol) amount = free - txSol;
        if (amount < p.minBuySol) continue;
        orders.push({ side: 'buy', mint, quote_lamports: BigInt(Math.floor(amount * LAMPORTS)), max_slippage_bps: p.buySlipBps });
        free -= amount + txSol;
        exposure += amount;
        if (h === undefined) {
          held.set(mint, { opened: now, peakValue: 0, invested: amount, exiting: false, filled: false, lastAddPrice: price, tookTp: false, lastValue: 0 });
          t.entries++;
          slotsLeft--;
          newEntries++;
        } else {
          h.invested += amount;
          h.lastAddPrice = price;
        }
      }

      // ---- Guardrail pacing: probes only, late, and only when behind on coins. ----
      if (probes.size === 0 && slotsLeft > 0 && firstSlot !== null && now - firstSlot > p.probeAfterSlots) {
        if (myCoins.size < p.targetCoins) {
          const minRq = (p.probeSol * Number(BPS)) / state.hello.caps.max_order_bps_of_real_reserve;
          for (const mint of traded) {
            if (orders.length >= cap) break;
            if (held.has(mint) || probes.has(mint) || pendingByMint.has(mint) || state.positions.has(mint)) continue;
            if (myCoins.has(mint)) continue;
            const curve = state.curves.get(mint);
            if (curve === undefined || curve.complete) continue;
            if (Number(curve.real_quote_reserves) / LAMPORTS < minRq * 1.5) continue;
            if (free < p.probeSol + 2 * txSol) break;
            orders.push({ side: 'buy', mint, quote_lamports: BigInt(Math.floor(p.probeSol * LAMPORTS)), max_slippage_bps: p.buySlipBps });
            probes.set(mint, false);
            free -= p.probeSol + txSol;
            break; // one probe at a time
          }
        }
      }
      return orders;
    },
  };
}
