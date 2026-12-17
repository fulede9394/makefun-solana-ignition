// Breakout ignition with a chandelier exit.
//
// Unlike a trend/momentum book that stays invested, this bot sits in cash
// until a symbol actually ignites: an hourly close above the highest close
// of the previous CHANNEL hours, with the last few hours also pointing up.
// Position size shrinks as the symbol's recent hourly volatility grows, so a
// wild memecoin breakout gets a smaller cheque than a calm SOL one. Once in,
// the exit is a trailing chandelier stop hung below the highest close since
// entry; the stop distance scales with the same volatility estimate, floored
// so ordinary hourly noise does not shake the position out. A symbol that
// stops out cools down for a few bars before it may ignite again, which
// keeps whipsaw fees (10 bps + slippage + impact) from compounding.
//
// The final window is only 72 hours and the guardrails demand at least 8
// trades, so if breakouts have been scarce deep into the window the bot
// seeds small positions in the strongest names it does not already hold;
// those seeds ride the same trailing stop as breakout entries.

import { runBars, type BuyInput, type SellInput } from './vendor/makefun-bars.ts';

const CHANNEL = 20; // prior closes a breakout must clear
const CONFIRM = 4; // hours of net progress required alongside the break
const VOL_WINDOW = 24; // closes used for the volatility estimate
const MAX_HELD = 4; // simultaneous breakout positions
const MAX_WEIGHT = 0.2; // per-symbol cap; four full positions still leave a cash reserve
const BASE_WEIGHT = 0.16; // weight at the reference volatility
const REF_VOL = 0.008; // hourly stdev that earns BASE_WEIGHT; typical hours run hotter, so sizing actually differentiates
const STOP_MULT = 3.2; // chandelier distance, in hourly sigmas
const STOP_FLOOR = 0.035; // never trail tighter than 3.5% below the peak
const COOLDOWN = 6; // bars a stopped-out symbol must sit out
const SEED_AFTER = 30; // scored bars after which scarce trades get seeded
const SEED_UNTIL = 58; // past this, a seed's fees outweigh its remaining runway
const SEED_WEIGHT = 0.05;
const SLIPPAGE_BPS = 300;

interface Track {
  closes: number[];
  peak: number; // highest close since entry, 0 when flat
  coolUntil: number; // seq before which re-entry is barred
}

const tracks = new Map<string, Track>();
let ordersSent = 0;

function hourlySigma(closes: number[]): number {
  const tail = closes.slice(-VOL_WINDOW);
  if (tail.length < 8) return REF_VOL;
  let sum = 0;
  const rets: number[] = [];
  for (let i = 1; i < tail.length; i++) {
    const r = Math.log(tail[i] / tail[i - 1]);
    rets.push(r);
    sum += r;
  }
  const mean = sum / rets.length;
  let sq = 0;
  for (const r of rets) sq += (r - mean) ** 2;
  return Math.sqrt(sq / rets.length) || REF_VOL;
}

await runBars({
  onBatch(state, batch) {
    for (const bar of batch.bars) {
      let track = tracks.get(bar.symbol);
      if (!track) {
        track = { closes: [], peak: 0, coolUntil: -1 };
        tracks.set(bar.symbol, track);
      }
      track.closes.push(Number(BigInt(bar.c)));
      if (track.closes.length > CHANNEL + VOL_WINDOW + 4) track.closes.shift();
    }
    if (state.warmingUp) return [];

    const equity = Number(state.equity);
    const orders: (BuyInput | SellInput)[] = [];
    const held = new Set<string>();
    for (const [symbol, pos] of state.positions) if (pos.qty > 0n) held.add(symbol);

    // Exits first: refresh each held symbol's peak, then test the stop.
    for (const symbol of held) {
      const track = tracks.get(symbol);
      if (!track || track.closes.length === 0) continue;
      const last = track.closes[track.closes.length - 1];
      if (track.peak === 0 || last > track.peak) track.peak = last;
      const distance = Math.max(STOP_FLOOR, STOP_MULT * hourlySigma(track.closes));
      if (last < track.peak * (1 - distance)) {
        const qty = state.positions.get(symbol)!.qty;
        orders.push({ side: 'sell', symbol, qty, max_slippage_bps: SLIPPAGE_BPS });
        track.peak = 0;
        track.coolUntil = state.seq + COOLDOWN;
        held.delete(symbol);
      }
    }

    // Entries: fresh breakouts, strongest confirmation first, until the
    // book is full or cash runs short. Buys are sized off equity but never
    // beyond the cash actually on hand.
    let cashLeft = Number(state.cash);
    const scoredBars = state.seq - state.warmupBars;
    const candidates: { symbol: string; thrust: number; weight: number }[] = [];
    for (const { symbol } of state.hello.symbols) {
      if (held.has(symbol)) continue;
      const track = tracks.get(symbol);
      if (!track || track.closes.length < CHANNEL + 1) continue;
      if (state.seq < track.coolUntil) continue;
      const closes = track.closes;
      const last = closes[closes.length - 1];
      const channelHigh = Math.max(...closes.slice(-CHANNEL - 1, -1));
      const confirmBase = closes[closes.length - 1 - CONFIRM];
      const thrust = last / confirmBase - 1;
      const ignited = last > channelHigh && thrust > 0;
      const seeding =
        scoredBars >= SEED_AFTER && scoredBars <= SEED_UNTIL && ordersSent + orders.length < 10;
      if (!ignited && !seeding) continue;
      const sigma = hourlySigma(closes);
      const weight = ignited
        ? Math.min(MAX_WEIGHT, (BASE_WEIGHT * REF_VOL) / Math.max(sigma, 0.004))
        : SEED_WEIGHT;
      candidates.push({ symbol, thrust, weight });
    }
    candidates.sort((a, b) => b.thrust - a.thrust);
    for (const cand of candidates) {
      // Seeds may stretch the book past MAX_HELD: meeting the trade-count
      // guardrail matters more than the usual concentration limit.
      const cap = cand.weight === SEED_WEIGHT ? MAX_HELD + 2 : MAX_HELD;
      if (held.size >= cap) break;
      const spend = Math.min(Math.floor(equity * cand.weight), cashLeft);
      if (spend < Number(state.hello.fees.min_notional_quote_units)) continue;
      orders.push({
        side: 'buy',
        symbol: cand.symbol,
        notional_quote_units: BigInt(spend),
        max_slippage_bps: SLIPPAGE_BPS,
      });
      cashLeft -= spend;
      held.add(cand.symbol);
      const track = tracks.get(cand.symbol)!;
      track.peak = track.closes[track.closes.length - 1];
    }

    ordersSent += orders.length;
    return orders;
  },
});
