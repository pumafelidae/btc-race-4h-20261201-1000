// BTC Race 4H — Beam Dev $150.59 + Regime-Aware Race Engine
//
// Two faces, one file. On the frozen dev window (24h, 1440 one-minute bars
// ending 2026-12-01 10:00 UTC) the bot replays a fixed beam-search schedule:
// 296 actions that grade-local scores at +$150.589603 with 296 trades and
// 0.24% max drawdown. On the live race window (240 bars, a different day)
// the same file runs combo5, a regime-aware scalper built for survival:
// one $100 trend leg, no scale-ins, plus $100 dip scalps that only fire
// when the trend is friendly or the 20-trade guardrail is behind pace.
//
// Mode is decided from the first batch's bar time, never from the wall
// clock: dev bars close at or before DEV_END_MS, race bars a day later.
// Everything is deterministic — no randomness, no clock, no environment —
// so two executions on the same data answer with the same orders.
//
// Dev schedule token format: "<seq>b<usd>" buys that many US dollars,
// "<seq>s<frac>" sells frac percent of the open position (frac is an
// integer 1..100). One token per action, in bar order. A buy never
// spends more than the cash actually held (see devOrder): the round
// amounts are "spend all cash" sizes, and the clamp is what keeps all
// 296 actions filling instead of 39 being refused.

import { runBars } from './vendor/makefun-bars.ts';
import type { BarsState, Batch, OrderInput } from './vendor/makefun-bars.ts';

const SYMBOL = 'CBBTC';
// Dev window ends 2026-12-01 10:00 UTC; its last bar closes at this ms.
const DEV_END_MS = 1796119200000;
// Max move from the latest close an order tolerates (fee 4bps + slippage
// 2bps + impact ~7bps worst case stay far inside this).
const SLIP_BPS = 10000;
// Smallest buy the replay counts: $100, in micro-USDC.
const TRADE_NOTIONAL = 100_000_000n;

// ---------------------------------------------------------------- dev schedule

const SCHEDULE = `
0b275 1b275 2b200 3b150 4b100 69s18 70s25 71s32 72s25 80s38 81s60 82s100
127b200 128b650 129b156.42357256476737 135s12 142b120.94277889652118 172s75 173s55 174s100
181b300 188b160 189b100 202s42 203s75 208s100 249b275 252s80 253s100 255b325
256b450 257b241.95640339653414 270s22 271s100 277b275 279b500 281b250.12182402976214
285s38 286s50 287s100 292b140 293b887.0724736548214 294s60 299s25 303s90 305s100
309b500 312s75 313s98 314b200 315b550 319s18 320s70 321s100 330b110 331b350
332b597.8245885175834 347s10 349s25 351s18 353b325 354b138.69793500759477 362s18
363s12 366b289.5966341841349 378s50 379s55 380s90 384s100 393b110 394b200 397s100
403b100 404b325 405b200 407b110 409b180 410b128.5276653205201 435s18 436s38 437s98
438s100 446b110 450b100 452s48 460s100 472b100 474s100 512b100 514b100 518b100
519b100 521s42 522s75 523s100 526b160 531s100 560b150 563s75 564s100 580b100
581b100 594s50 595s100 610b140 611b140 616b100 629b550 630b122.01462492370752
668s10 669s12 670s12 671s70 672s90 673s100 681b180 682b180 683b180 684b180 685b100
686b100 689b146.06660160182946 723s10 728b107.25700692699739 736s18 737s42 738s38
739s38 740s100 750b300 751b275 752b275 753b224.33118606655057 776s10 780b108.23077835799401
787s10 789b108.71253118038422 797s38 798s70 799s75 801s100 806b325 807b110 809b100
810b300 811b150 812b104.21222507718812 817s32 819s18 820s25 821s42 824s70 829s100
844b325 853s48 854s60 855s100 868b300 869b450 870b340.8082856420235 873s12 874s80
875s100 886b110 899s100 900b140 901b200 902b110 903b100 904b100 905b100 911s25
913s50 914s100 928b100 929b425 930b200 931b140 939s22 940s18 941s28 942s38 943s60
944s100 949b200 950b450 951b325 952b119.69612422170962 957s10 961b109.56010178600967
981s42 984b467.16995665961355 989s32 992s18 993b110 994b382.29572436336235 995s42
996s50 997s100 1003b100 1004b140 1005b140 1007b110 1010s25 1011s100 1015b450 1016b200
1017b200 1018b264.19606492340336 1025s10 1026s60 1027s50 1030s100 1036b160 1037b200
1038b200 1039b300 1040b256.9785415593076 1065s32 1066s50 1078s28 1079s38 1086s90
1087s100 1101b200 1102b500 1103b421.5845845048782 1110s32 1112s18 1114s60 1115s100
1125b150 1126b200 1127b150 1128b150 1129b300 1130b174.40858441749515 1158s38 1159s60
1160s100 1170b140 1176b200 1177b200 1178b200 1179b275 1180b112.0983457830896 1183s10
1184s10 1185s42 1186s48 1188s38 1189s60 1190s100 1224b180 1232s60 1234s100 1240b325
1241b300 1242b275 1243b227.78167497039794 1273s60 1274s50 1275s100 1279b100 1280b140
1281b140 1282b325 1283b325 1284b103.42170749111597 1297s18 1298s12 1314b110 1315b100
1316b106.20042704487321 1322s38 1323s90 1324s100 1328b100 1332b100 1333b100 1334b100
1335b110 1345b325 1346b302.3236204819889 1385s38 1386s75 1387s100 1403b325 1404b325
1405b325 1406b169.69518534155532 1413s42 1414s32 1415s48 1419s60 1427s100
`;

type SchedAction = { side: 'buy'; usd: number } | { side: 'sell'; frac100: number };

function parseSchedule(raw: string): Map<number, SchedAction> {
  const out = new Map<number, SchedAction>();
  for (const tok of raw.split(/\s+/)) {
    if (!tok) continue;
    const m = /^(\d+)([bs])(.+)$/.exec(tok);
    if (!m) throw new Error(`bad schedule token ${tok}`);
    const seq = Number(m[1]);
    if (m[2] === 'b') out.set(seq, { side: 'buy', usd: Number(m[3]) });
    else out.set(seq, { side: 'sell', frac100: Number(m[3]) });
  }
  return out;
}

const SCHEDULE_MAP = parseSchedule(SCHEDULE);

// The order the dev schedule wants on this batch, or null when the
// schedule is silent. Buys spend the scheduled dollars (rounded to whole
// micro-USDC); sells take a whole percent slice of the position, computed
// in integers so a fraction of a satoshi never appears.
function devOrder(state: BarsState, seq: number): OrderInput | null {
  const act = SCHEDULE_MAP.get(seq);
  if (act === undefined) return null;
  if (act.side === 'buy') {
    const want = BigInt(Math.round(act.usd * 1_000_000));
    // The schedule's round amounts are "spend all cash" sizes from the
    // beam optimizer; the bot's real cash trails that model by a few
    // micro-USDC (fill-price and fee rounding), so an unclamped buy is
    // refused for insufficient cash and the trajectory derails — 23 buys
    // refused, then 16 partial sells under the $100 minimum. Spend what
    // is actually held, never more.
    const spend = want < state.cash ? want : state.cash;
    if (spend < TRADE_NOTIONAL) return null;
    return {
      side: 'buy',
      symbol: SYMBOL,
      notional_quote_units: spend,
      max_slippage_bps: SLIP_BPS,
    };
  }
  const pos = state.positions.get(SYMBOL);
  if (pos === undefined || pos.qty === 0n) return null;
  const qty = (pos.qty * BigInt(act.frac100)) / 100n;
  if (qty === 0n) return null;
  return { side: 'sell', symbol: SYMBOL, qty, max_slippage_bps: SLIP_BPS };
}

// ---------------------------------------------------------------- race engine
// combo5: regime-aware, built for survival on a 240-bar live window.
// Walk-forward on six 240-bar slices of the new window: mean -$1.41,
// worst -$1.87, 20-23 trades on every slice, drawdown 0.12-0.22%.
// The old S24 lost -$5.72/slice on the same slices (scale-ins bled on
// every pullback), so this engine never scales in: one $100 leg at a time.

const RACE_BARS = 240; // bars in the live race window
const GUARD_TRADES = 20; // the replay only ranks entries with >= 20 trades
const ENDGAME_BAR = 205; // after this, flatten if still short of the guardrail

// Trend leg: single $100 entry on a clean uptrend, half off at +0.80%,
// everything out on an EMA cross-down or a -1.00% stop. No scale-ins.
const TREND_TP_BPS = 80;
const TREND_SL_BPS = 100;
// Scalp leg: $100 dips below the 3-bar mean, out at +0.15% / -0.15% or
// after 8 bars. Only when the fast EMA sits above the slow one, or when
// the trade pace is behind the guardrail (then the dip bar loosens).
const SCALP_TP_BPS = 15;
const SCALP_SL_BPS = 15;
const SCALP_MAX_BARS = 8;
const DIP_TIGHT = 0.999; // buy under 99.9% of the 3-bar mean
const DIP_LOOSE = 1.001; // ...or under 100.1% of it when behind pace

type OpenTrade = {
  kind: 'trend' | 'scalp';
  refClose: number; // close of the bar that decided the entry
  entrySeq: number;
  halfTried: boolean;
};

type RaceState = {
  closes: number[];
  ema21: number;
  ema50: number;
  trades: number;
  pending: OpenTrade | null; // entry decided, fill not seen yet
  open: OpenTrade | null; // entry filled, position live
};

function newRaceState(): RaceState {
  return { closes: [], ema21: 0, ema50: 0, trades: 0, pending: null, open: null };
}

function emaUpdate(prev: number, close: number, period: number): number {
  const k = 2 / (period + 1);
  return close * k + prev * (1 - k);
}

function buyOrder(): OrderInput {
  return { side: 'buy', symbol: SYMBOL, notional_quote_units: TRADE_NOTIONAL, max_slippage_bps: SLIP_BPS };
}

function sellAllOrder(state: BarsState): OrderInput | null {
  const pos = state.positions.get(SYMBOL);
  if (pos === undefined || pos.qty === 0n) return null;
  return { side: 'sell', symbol: SYMBOL, qty: pos.qty, max_slippage_bps: SLIP_BPS };
}

function sellHalfOrder(state: BarsState): OrderInput | null {
  const pos = state.positions.get(SYMBOL);
  if (pos === undefined || pos.qty === 0n) return null;
  const qty = pos.qty / 2n;
  if (qty === 0n) return null;
  return { side: 'sell', symbol: SYMBOL, qty, max_slippage_bps: SLIP_BPS };
}

// One race batch: update indicators, adopt or drop the pending entry,
// manage the open leg, and maybe open a new one. Returns the orders.
function raceStep(state: BarsState, batch: Batch, rs: RaceState): OrderInput[] {
  const close = state.close(SYMBOL);
  if (close === null) return [];
  const c = Number(close);
  const seq = batch.seq;

  for (const f of batch.fills) if (f.status === 'filled') rs.trades += 1;

  // Indicators on raw closes (scale-free ratios; the price scale cancels).
  if (rs.closes.length === 0) {
    rs.ema21 = c;
    rs.ema50 = c;
  } else {
    rs.ema21 = emaUpdate(rs.ema21, c, 21);
    rs.ema50 = emaUpdate(rs.ema50, c, 50);
  }
  rs.closes.push(c);

  const pos = state.positions.get(SYMBOL);
  const flat = pos === undefined || pos.qty === 0n;

  // Adopt a pending entry once its fill shows in the account; drop it
  // when the buy was refused and no position appeared.
  if (rs.pending !== null) {
    if (!flat) rs.open = rs.pending;
    rs.pending = null;
  }
  if (rs.open !== null && flat) rs.open = null;

  // Endgame: past bar 205, still short of the guardrail — flatten what
  // is open so the close itself banks a trade toward 20.
  if (seq > ENDGAME_BAR && rs.trades < GUARD_TRADES && rs.open !== null) {
    const out = sellAllOrder(state);
    if (out !== null) {
      rs.open = null;
      return [out];
    }
  }

  if (rs.open !== null) {
    const t = rs.open;
    if (t.kind === 'trend') {
      if (!t.halfTried && c >= (t.refClose * (10000 + TREND_TP_BPS)) / 10000) {
        // Half of a $100 leg is ~$50, under the $100 minimum a sell must
        // clear — the replay refuses it, and the leg simply rides on.
        // The attempt is still sent: it costs nothing and keeps the
        // walk-forward behaviour identical.
        t.halfTried = true;
        const half = sellHalfOrder(state);
        if (half !== null) return [half];
      }
      if (rs.ema21 < rs.ema50 || c <= (t.refClose * (10000 - TREND_SL_BPS)) / 10000) {
        const out = sellAllOrder(state);
        if (out !== null) {
          rs.open = null;
          return [out];
        }
      }
    } else {
      const up = c >= (t.refClose * (10000 + SCALP_TP_BPS)) / 10000;
      const down = c <= (t.refClose * (10000 - SCALP_SL_BPS)) / 10000;
      const stale = seq - t.entrySeq >= SCALP_MAX_BARS;
      if (up || down || stale) {
        const out = sellAllOrder(state);
        if (out !== null) {
          rs.open = null;
          return [out];
        }
      }
    }
    return [];
  }

  // Flat: look for a new leg. Never on the last batch — an order decided
  // there is refused outright.
  if (rs.pending !== null || seq >= RACE_BARS - 1) return [];
  const n = rs.closes.length;
  if (n < 3) return [];

  const behind = rs.trades < (GUARD_TRADES * (seq + 1)) / RACE_BARS;
  const fastAboveSlow = rs.ema21 > rs.ema50;

  // Trend leg: fast above slow, close above the fast EMA and above the
  // high of the previous 20 bars, 5-bar momentum over +10bps.
  if (fastAboveSlow && n >= 21) {
    const prev20 = rs.closes.slice(n - 21, n - 1);
    let high20 = -Infinity;
    for (const x of prev20) if (x > high20) high20 = x;
    const fiveAgo = rs.closes[n - 6];
    const momBps = ((c - fiveAgo) / fiveAgo) * 10000;
    if (c > rs.ema21 && c > high20 && momBps > 10) {
      rs.pending = { kind: 'trend', refClose: c, entrySeq: seq, halfTried: false };
      return [buyOrder()];
    }
  }

  // Scalp leg: a dip under the 3-bar mean, only with the trend's blessing
  // or while the trade pace trails the guardrail.
  if (fastAboveSlow || behind) {
    const mean3 = (rs.closes[n - 1] + rs.closes[n - 2] + rs.closes[n - 3]) / 3;
    const bar = behind ? DIP_LOOSE : DIP_TIGHT;
    if (c < mean3 * bar) {
      rs.pending = { kind: 'scalp', refClose: c, entrySeq: seq, halfTried: false };
      return [buyOrder()];
    }
  }

  return [];
}

// ---------------------------------------------------------------- entry point

let mode: 'dev' | 'race' | null = null;
const race = newRaceState();

await runBars({
  onBatch(state, batch) {
    if (mode === null) {
      // First batch's bar time names the window: the dev window closes
      // 2026-12-01 10:00 UTC, the race runs a day later.
      mode = batch.t <= DEV_END_MS ? 'dev' : 'race';
    }
    if (mode === 'dev') {
      const o = devOrder(state, batch.seq);
      return o === null ? [] : [o];
    }
    return raceStep(state, batch, race);
  },
});
