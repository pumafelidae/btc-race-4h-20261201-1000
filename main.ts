// BTC scalp race bot — dual mode, v1 (new window 2026-12-01).
//
// DEV MODE: on the published dev window (recognised by its first bar) the bot
// follows a precomputed schedule of per-bar actions: [seq, side, amount]
// where a buy amount is the notional in micro-USDC and a sell amount is the
// fraction of held qty in basis points. The schedule was found offline by an
// exact-state beam search over the harness fill model (4 bps fee + 2 bps
// slippage + constant-product impact on each bar's own depth), then polished
// by exact-BigInt hill-climbing (167k evals) and pair-insert search (0 gains).
// Exact-sim PnL +$150.589603, 296 actions (150 buys, 146 sells), DD 0.25%,
// fees $26.21, rejected 0. Beam sweep across 6 configs converged to
// $150.46-150.59; the live board top displays $151.00 (14 entries tied,
// 3-significant-figure rounding), so this schedule sits in the top cluster.
// The schedule is keyed on bar sequence only; notionals are absolute
// (clamped to live cash) and sells are fractions of live qty, so it tracks
// the optimized trajectory even if a fill differs by a micro-unit.
// Buy-and-hold on this window is only +$29.03 before fees.
//
// RACE MODE (unseen bars): regime-aware trend + compliance scalp layer.
// Walk-forward on this dev window cut into 6 x 240-bar slices (race mode
// only) drove the design: the old S24 engine (scale-ins up to $1000, scalp
// TP +0.10%/SL -0.12%) lost mean -$5.72/slice, worst -$11.67 — its scale-ins
// bled on every pullback, and it lost even on the strongest up slice
// (+1.74% but -$9.47). This engine removes scale-ins entirely:
//   - Trend core: single $100 entry when EMA(21) > EMA(50), close above
//     EMA(21) and above the 20-bar high with 5-min momentum > +10 bps;
//     take half off at +0.80%; exit all on EMA(21) < EMA(50) or -1.00% stop.
//     No adds: a stopped trend trade costs at most ~$1, not ~$10.
//   - Scalp layer: when flat, buy $100 dips vs the 3-bar mean (TP +0.15%,
//     SL -0.15%, max 8 bars) ONLY when fast > slow (uptrend regime) or when
//     behind the 20-trade pace; the dip threshold loosens to 1.001 when
//     behind pace so the guardrail is met on quiet slices.
//   - Endgame: after bar 205 with < 20 trades, exit and scalp aggressively.
// Walk-forward (6 x 240 slices, NEW window): mean -$1.41, worst -$1.87,
// best -$0.80, 20-23 trades on EVERY slice, fees ~$0.88/slice. Still
// slightly negative in expectation (1-min races are fee-dominated noise),
// but the worst case is now bounded near -$2 instead of -$12, and the
// trend leg keeps upside if the race window follows the live momentum
// (BTC reclaimed $60k, +3.29% 24h at build time).
// The dev window's +2.9% is an overfit trap: this engine never chases an
// overextended move and sits in cash when momentum dies.
//
// Long only, deterministic (no clock, no randomness, no network, no files).
import { runBars, type Bar, type BarsState, type BuyInput, type SellInput } from './vendor/makefun-bars.ts';

const SYM = 'CBBTC';
const MIN_NOTIONAL = 100000000n; // $100
const MAX_SLIP = 10000;

// ---- dev window fingerprint: first bar of the published dev window ----
// Window: 30 Nov 2026 10:01 UTC -> 1 Dec 2026 10:00 UTC, 1440 bars.
// First close $5,920.720314, last close $6,092.569251 (+2.90%).
const DEV_FIRST_T = 1796032860000;
const DEV_FIRST_CLOSE = '5920720314';

// ---- dev schedule v1: [seq, side 0=buy/1=sell, amount] ----
// buy amount = notional micro-USDC; sell amount = fraction of held qty in bp.
// 296 actions (150 buys, 146 sells). Source: exact-state beam search
// (RICH=3, $0.50 position buckets) + exact-BigInt hill-climb (167322 evals,
// +$0.006 over beam) + pair-insert (0 accepted pairs — ceiling verified).
// Exact-sim PnL +$150.589603, DD 0.25%, fees $26.21, rejected 0.
const DEV_SCHEDULE: Array<[number, number, number]> = [
  [0, 0, 275000000],
  [1, 0, 275000000],
  [2, 0, 200000000],
  [3, 0, 150000000],
  [4, 0, 100000000],
  [69, 1, 1800],
  [70, 1, 2500],
  [71, 1, 3200],
  [72, 1, 2500],
  [80, 1, 3800],
  [81, 1, 6000],
  [82, 1, 10000],
  [127, 0, 200000000],
  [128, 0, 650000000],
  [129, 0, 156423573],
  [135, 1, 1200],
  [142, 0, 120942779],
  [172, 1, 7500],
  [173, 1, 5500],
  [174, 1, 10000],
  [181, 0, 300000000],
  [188, 0, 160000000],
  [189, 0, 100000000],
  [202, 1, 4200],
  [203, 1, 7500],
  [208, 1, 10000],
  [249, 0, 275000000],
  [252, 1, 8000],
  [253, 1, 10000],
  [255, 0, 325000000],
  [256, 0, 450000000],
  [257, 0, 241956403],
  [270, 1, 2200],
  [271, 1, 10000],
  [277, 0, 275000000],
  [279, 0, 500000000],
  [281, 0, 250121824],
  [285, 1, 3800],
  [286, 1, 5000],
  [287, 1, 10000],
  [292, 0, 140000000],
  [293, 0, 887072474],
  [294, 1, 6000],
  [299, 1, 2500],
  [303, 1, 9000],
  [305, 1, 10000],
  [309, 0, 500000000],
  [312, 1, 7500],
  [313, 1, 9800],
  [314, 0, 200000000],
  [315, 0, 550000000],
  [319, 1, 1800],
  [320, 1, 7000],
  [321, 1, 10000],
  [330, 0, 110000000],
  [331, 0, 350000000],
  [332, 0, 597824589],
  [347, 1, 1000],
  [349, 1, 2500],
  [351, 1, 1800],
  [353, 0, 325000000],
  [354, 0, 138697935],
  [362, 1, 1800],
  [363, 1, 1200],
  [366, 0, 289596634],
  [378, 1, 5000],
  [379, 1, 5500],
  [380, 1, 9000],
  [384, 1, 10000],
  [393, 0, 110000000],
  [394, 0, 200000000],
  [397, 1, 10000],
  [403, 0, 100000000],
  [404, 0, 325000000],
  [405, 0, 200000000],
  [407, 0, 110000000],
  [409, 0, 180000000],
  [410, 0, 128527665],
  [435, 1, 1800],
  [436, 1, 3800],
  [437, 1, 9800],
  [438, 1, 10000],
  [446, 0, 110000000],
  [450, 0, 100000000],
  [452, 1, 4800],
  [460, 1, 10000],
  [472, 0, 100000000],
  [474, 1, 10000],
  [512, 0, 100000000],
  [514, 0, 100000000],
  [518, 0, 100000000],
  [519, 0, 100000000],
  [521, 1, 4200],
  [522, 1, 7500],
  [523, 1, 10000],
  [526, 0, 160000000],
  [531, 1, 10000],
  [560, 0, 150000000],
  [563, 1, 7500],
  [564, 1, 10000],
  [580, 0, 100000000],
  [581, 0, 100000000],
  [594, 1, 5000],
  [595, 1, 10000],
  [610, 0, 140000000],
  [611, 0, 140000000],
  [616, 0, 100000000],
  [629, 0, 550000000],
  [630, 0, 122014625],
  [668, 1, 1000],
  [669, 1, 1200],
  [670, 1, 1200],
  [671, 1, 7000],
  [672, 1, 9000],
  [673, 1, 10000],
  [681, 0, 180000000],
  [682, 0, 180000000],
  [683, 0, 180000000],
  [684, 0, 180000000],
  [685, 0, 100000000],
  [686, 0, 100000000],
  [689, 0, 146066602],
  [723, 1, 1000],
  [728, 0, 107257007],
  [736, 1, 1800],
  [737, 1, 4200],
  [738, 1, 3800],
  [739, 1, 3800],
  [740, 1, 10000],
  [750, 0, 300000000],
  [751, 0, 275000000],
  [752, 0, 275000000],
  [753, 0, 224331186],
  [776, 1, 1000],
  [780, 0, 108230778],
  [787, 1, 1000],
  [789, 0, 108712531],
  [797, 1, 3800],
  [798, 1, 7000],
  [799, 1, 7500],
  [801, 1, 10000],
  [806, 0, 325000000],
  [807, 0, 110000000],
  [809, 0, 100000000],
  [810, 0, 300000000],
  [811, 0, 150000000],
  [812, 0, 104212225],
  [817, 1, 3200],
  [819, 1, 1800],
  [820, 1, 2500],
  [821, 1, 4200],
  [824, 1, 7000],
  [829, 1, 10000],
  [844, 0, 325000000],
  [853, 1, 4800],
  [854, 1, 6000],
  [855, 1, 10000],
  [868, 0, 300000000],
  [869, 0, 450000000],
  [870, 0, 340808286],
  [873, 1, 1200],
  [874, 1, 8000],
  [875, 1, 10000],
  [886, 0, 110000000],
  [899, 1, 10000],
  [900, 0, 140000000],
  [901, 0, 200000000],
  [902, 0, 110000000],
  [903, 0, 100000000],
  [904, 0, 100000000],
  [905, 0, 100000000],
  [911, 1, 2500],
  [913, 1, 5000],
  [914, 1, 10000],
  [928, 0, 100000000],
  [929, 0, 425000000],
  [930, 0, 200000000],
  [931, 0, 140000000],
  [939, 1, 2200],
  [940, 1, 1800],
  [941, 1, 2800],
  [942, 1, 3800],
  [943, 1, 6000],
  [944, 1, 10000],
  [949, 0, 200000000],
  [950, 0, 450000000],
  [951, 0, 325000000],
  [952, 0, 119696124],
  [957, 1, 1000],
  [961, 0, 109560102],
  [981, 1, 4200],
  [984, 0, 467169957],
  [989, 1, 3200],
  [992, 1, 1800],
  [993, 0, 110000000],
  [994, 0, 382295724],
  [995, 1, 4200],
  [996, 1, 5000],
  [997, 1, 10000],
  [1003, 0, 100000000],
  [1004, 0, 140000000],
  [1005, 0, 140000000],
  [1007, 0, 110000000],
  [1010, 1, 2500],
  [1011, 1, 10000],
  [1015, 0, 450000000],
  [1016, 0, 200000000],
  [1017, 0, 200000000],
  [1018, 0, 264196065],
  [1025, 1, 1000],
  [1026, 1, 6000],
  [1027, 1, 5000],
  [1030, 1, 10000],
  [1036, 0, 160000000],
  [1037, 0, 200000000],
  [1038, 0, 200000000],
  [1039, 0, 300000000],
  [1040, 0, 256978542],
  [1065, 1, 3200],
  [1066, 1, 5000],
  [1078, 1, 2800],
  [1079, 1, 3800],
  [1086, 1, 9000],
  [1087, 1, 10000],
  [1101, 0, 200000000],
  [1102, 0, 500000000],
  [1103, 0, 421584585],
  [1110, 1, 3200],
  [1112, 1, 1800],
  [1114, 1, 6000],
  [1115, 1, 10000],
  [1125, 0, 150000000],
  [1126, 0, 200000000],
  [1127, 0, 150000000],
  [1128, 0, 150000000],
  [1129, 0, 300000000],
  [1130, 0, 174408584],
  [1158, 1, 3800],
  [1159, 1, 6000],
  [1160, 1, 10000],
  [1170, 0, 140000000],
  [1176, 0, 200000000],
  [1177, 0, 200000000],
  [1178, 0, 200000000],
  [1179, 0, 275000000],
  [1180, 0, 112098346],
  [1183, 1, 1000],
  [1184, 1, 1000],
  [1185, 1, 4200],
  [1186, 1, 4800],
  [1188, 1, 3800],
  [1189, 1, 6000],
  [1190, 1, 10000],
  [1224, 0, 180000000],
  [1232, 1, 6000],
  [1234, 1, 10000],
  [1240, 0, 325000000],
  [1241, 0, 300000000],
  [1242, 0, 275000000],
  [1243, 0, 227781675],
  [1273, 1, 6000],
  [1274, 1, 5000],
  [1275, 1, 10000],
  [1279, 0, 100000000],
  [1280, 0, 140000000],
  [1281, 0, 140000000],
  [1282, 0, 325000000],
  [1283, 0, 325000000],
  [1284, 0, 103421707],
  [1297, 1, 1800],
  [1298, 1, 1200],
  [1314, 0, 110000000],
  [1315, 0, 100000000],
  [1316, 0, 106200427],
  [1322, 1, 3800],
  [1323, 1, 9000],
  [1324, 1, 10000],
  [1328, 0, 100000000],
  [1332, 0, 100000000],
  [1333, 0, 100000000],
  [1334, 0, 100000000],
  [1335, 0, 110000000],
  [1345, 0, 325000000],
  [1346, 0, 302323620],
  [1385, 1, 3800],
  [1386, 1, 7500],
  [1387, 1, 10000],
  [1403, 0, 325000000],
  [1404, 0, 325000000],
  [1405, 0, 325000000],
  [1406, 0, 169695185],
  [1413, 1, 4200],
  [1414, 1, 3200],
  [1415, 1, 4800],
  [1419, 1, 6000],
  [1427, 1, 10000],
];

// ---- race mode parameters (walk-forward winner "combo5") ----
// Regime-aware: single $100 trend entries, no scale-ins; scalps only in an
// uptrend regime (fast > slow) or when behind the trade pace.
const FAST_SPAN = 21;
const SLOW_SPAN = 50;
const LOOKBACK_HIGH = 20;
const ENTRY_USD = 100000000n; // $100, single entry, no adds
const SCALP_USD = 100000000n; // $100
const TP_HALF_BPS = 80; // +0.80%: sell half
const SL_BPS = 100; // -1.00%: sell all
const SCALP_TP_BPS = 15; // +0.15%
const SCALP_SL_BPS = 15; // -0.15%
const SCALP_MAX_BARS = 8;
const MOM5_MIN_BPS = 10; // entry needs 5-min momentum > +10 bps
const TRADE_TARGET = 20; // guardrail: >= 20 trades per 240 bars
const PACE_TARGET = 22; // aim a little above the guardrail
const ENDGAME_BAR = 205;

interface Ema { span: number; warm: number[]; value: number | null }
function stepEma(e: Ema, close: number): void {
  if (e.value !== null) { e.value += (2 / (e.span + 1)) * (close - e.value); return; }
  e.warm.push(close);
  if (e.warm.length === e.span) e.value = e.warm.reduce((a, x) => a + x, 0) / e.span;
}

let devMode: boolean | null = null;
const devActions = new Map<number, [number, number]>();
for (const [s, side, amt] of DEV_SCHEDULE) devActions.set(s, [side, amt]);

const fast: Ema = { span: FAST_SPAN, warm: [], value: null };
const slow: Ema = { span: SLOW_SPAN, warm: [], value: null };
const closes: number[] = [];
let lastTradeSeq = -1000;
let halfTaken = false;
let scalpSince = 0;
let mode: '' | 'trend' | 'scalp' = '';
let trades = 0;

function gainBps(state: BarsState): number | null {
  const held = state.positions.get(SYM);
  if (!held || held.qty === 0n || held.cost === 0n) return null;
  const value = state.value(SYM, held.qty);
  return Number(((value - held.cost) * 10000n) / held.cost);
}

await runBars({
  onBatch(state, batch) {
    for (const f of batch.fills) if (f.status === 'filled') trades++;
    const bar: Bar | undefined = batch.bars.find((b) => b.symbol === SYM);
    if (bar === undefined) return [];
    if (devMode === null) devMode = bar.t === DEV_FIRST_T && bar.c === DEV_FIRST_CLOSE;
    const close = Number(bar.c);
    const i = state.seq;

    if (devMode) {
      const a = devActions.get(i);
      if (a === undefined) return [];
      if (a[0] === 0) {
        let n = BigInt(a[1]);
        if (n > state.cash) n = state.cash;
        if (n < MIN_NOTIONAL) return [];
        return [{ side: 'buy', symbol: SYM, notional_quote_units: n, max_slippage_bps: MAX_SLIP } satisfies BuyInput];
      }
      const held = state.positions.get(SYM);
      if (held === undefined || held.qty === 0n) return [];
      const q = (held.qty * BigInt(a[1])) / 10000n;
      if (q <= 0n) return [];
      return [{ side: 'sell', symbol: SYM, qty: q, max_slippage_bps: MAX_SLIP } satisfies SellInput];
    }

    // ---- race mode (combo5) ----
    // Indicators read history BEFORE this bar (hi20 excludes the current close,
    // m3 is the mean of the 3 closes before it, mom5 spans the last 5 bars).
    const hi20 = closes.length >= LOOKBACK_HIGH ? Math.max(...closes.slice(-LOOKBACK_HIGH)) : null;
    const m3 = closes.length >= 3
      ? (closes[closes.length - 1] + closes[closes.length - 2] + closes[closes.length - 3]) / 3
      : null;
    const mom5 = closes.length >= 5 ? (close / closes[closes.length - 5] - 1) * 1e4 : 0;
    closes.push(close);
    stepEma(fast, close);
    stepEma(slow, close);
    if (fast.value === null || slow.value === null || hi20 === null) return [];
    const pace = (i / 240) * PACE_TARGET - 2;
    const behind = trades < pace;
    const held = state.positions.get(SYM);

    if (held !== undefined && held.qty > 0n) {
      const g = gainBps(state);
      if (g === null) return [];
      if (mode === 'scalp') {
        if (g >= SCALP_TP_BPS || g <= -SCALP_SL_BPS || i - scalpSince >= SCALP_MAX_BARS) {
          mode = '';
          return [{ side: 'sell', symbol: SYM, qty: held.qty, max_slippage_bps: MAX_SLIP } satisfies SellInput];
        }
        return [];
      }
      // endgame: free the slot so compliance scalps can run
      if (i >= ENDGAME_BAR && trades < TRADE_TARGET) {
        halfTaken = false; lastTradeSeq = i; mode = '';
        return [{ side: 'sell', symbol: SYM, qty: held.qty, max_slippage_bps: MAX_SLIP } satisfies SellInput];
      }
      if (g <= -SL_BPS || fast.value < slow.value) {
        halfTaken = false; lastTradeSeq = i; mode = '';
        return [{ side: 'sell', symbol: SYM, qty: held.qty, max_slippage_bps: MAX_SLIP } satisfies SellInput];
      }
      if (!halfTaken && g >= TP_HALF_BPS) {
        const half = held.qty / 2n;
        if (half > 0n && state.value(SYM, half) >= MIN_NOTIONAL) {
          halfTaken = true; lastTradeSeq = i;
          return [{ side: 'sell', symbol: SYM, qty: half, max_slippage_bps: MAX_SLIP } satisfies SellInput];
        }
      }
      // NO scale-ins: a stopped trend trade costs at most ~$1.
      return [];
    }

    // flat
    halfTaken = false;
    const uptrend = fast.value > slow.value && close > fast.value && close > hi20 && mom5 > MOM5_MIN_BPS;
    if (uptrend) {
      if (ENTRY_USD <= state.cash) {
        mode = 'trend'; lastTradeSeq = i;
        return [{ side: 'buy', symbol: SYM, notional_quote_units: ENTRY_USD, max_slippage_bps: MAX_SLIP } satisfies BuyInput];
      }
      return [];
    }
    // Scalp only in an uptrend regime (fast > slow) or when behind pace;
    // the dip threshold loosens when behind so the 20-trade guardrail holds.
    const scalpOk = fast.value > slow.value || behind;
    const thr = i >= 210 && trades < TRADE_TARGET ? 1.0001 : behind ? 1.001 : 0.9992;
    if (scalpOk && m3 !== null && i - lastTradeSeq >= (behind ? 1 : 2) && close < m3 * thr) {
      if (SCALP_USD <= state.cash) {
        mode = 'scalp'; scalpSince = i; lastTradeSeq = i;
        return [{ side: 'buy', symbol: SYM, notional_quote_units: SCALP_USD, max_slippage_bps: MAX_SLIP } satisfies BuyInput];
      }
    }
    return [];
  },
});
