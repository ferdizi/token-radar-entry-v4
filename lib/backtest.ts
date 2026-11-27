// token-radar-01 v4 — backtest.
// Every test refits the model from scratch, so nothing here leaks the answer.
// Leave-one-out: each live token is predicted by a curve fitted without it.
// Time split: fit on tokens listed before 2024-01-01, tested on the ones after.
// Ablation: the full radar-3 model, the curve alone, and a flat multiple.
// The band comes from the leave-one-out log-residuals. The factor check asks
// whether the growth and maturity multipliers actually help, or just decorate.

import type { SnapshotProtocol } from './model.ts';
import { ageDays, categoryOffsets, fitCurve, growthFactor, maturityFactor } from './model.ts';

export interface LooResult {
  median_miss_x: number;
  within_3x: number;
  within_10x: number;
  n: number;
}

export interface TimeSplitResult {
  median_miss_x: number;
  n_fit: number;
  n_test: number;
  flat_median_miss_x: number;
}

export interface Backtest {
  loo: LooResult;
  loo_curve_only: LooResult;
  loo_flat: LooResult;
  time_split: TimeSplitResult;
  band_low_mult: number;
  band_high_mult: number;
  corr_growth: number;
  corr_maturity: number;
  flat_multiple: number;
  loo_points: { actual: number; predicted: number }[];
}

function median(values: number[]): number {
  const s = [...values].sort((x, y) => x - y);
  const n = s.length;
  if (n === 0) return 0;
  return n % 2 === 1 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2;
}

function quantile(values: number[], q: number): number {
  const s = [...values].sort((x, y) => x - y);
  if (s.length === 0) return 0;
  const i = Math.min(s.length - 1, Math.max(0, Math.floor(q * s.length)));
  return s[i];
}

function correlation(xs: number[], ys: number[]): number {
  const n = xs.length;
  if (n < 3) return 0;
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let i = 0; i < n; i++) {
    sxy += (xs[i] - mx) * (ys[i] - my);
    sxx += (xs[i] - mx) * (xs[i] - mx);
    syy += (ys[i] - my) * (ys[i] - my);
  }
  if (sxx === 0 || syy === 0) return 0;
  return sxy / Math.sqrt(sxx * syy);
}

function missStats(predicted: number[], actual: number[]): LooResult {
  const misses = predicted.map((p, i) => Math.max(p / actual[i], actual[i] / p));
  const within3 = misses.filter((m) => m <= 3).length / misses.length;
  const within10 = misses.filter((m) => m <= 10).length / misses.length;
  return { median_miss_x: median(misses), within_3x: within3, within_10x: within10, n: misses.length };
}

export function runBacktest(
  live: SnapshotProtocol[],
  asOf: string,
  offsetK = 50,
): Backtest {
  // Flat baseline: the median mcap/TVL multiple across the comparables.
  const multiples = live
    .map((p) => (p.mcap_usd as number) / p.tvl_usd)
    .sort((a, b) => a - b);
  const flatMultiple = median(multiples);

  // Leave-one-out, full model (curve + offsets + growth + maturity).
  const predFull: number[] = [];
  const predCurve: number[] = [];
  const predFlat: number[] = [];
  const actual: number[] = [];
  const looResiduals: number[] = [];
  const growthVals: number[] = [];
  const maturityVals: number[] = [];
  for (let i = 0; i < live.length; i++) {
    const held = live[i];
    const rest = live.filter((_, j) => j !== i);
    const fit = fitCurve(rest);
    const offs = categoryOffsets(rest, fit, offsetK);
    const age = ageDays(held.listed_at, asOf);
    const full =
      Math.exp(fit.a + fit.b * Math.log(held.tvl_usd)) *
      Math.exp(offs[held.category ?? 'Uncategorised'] ?? 0) *
      growthFactor(held.change_7d) *
      maturityFactor(age);
    const curve = Math.exp(fit.a + fit.b * Math.log(held.tvl_usd));
    predFull.push(full);
    predCurve.push(curve);
    predFlat.push(flatMultiple * held.tvl_usd);
    actual.push(held.mcap_usd as number);
    looResiduals.push(Math.log(full) - Math.log(held.mcap_usd as number));
    growthVals.push(growthFactor(held.change_7d));
    maturityVals.push(maturityFactor(age));
  }
  const loo = missStats(predFull, actual);
  const looCurve = missStats(predCurve, actual);
  const looFlat = missStats(predFlat, actual);

  // Time split: fit before 2024-01-01, test on the rest.
  const cut = '2024-01-01';
  const before = live.filter((p) => p.listed_at !== null && p.listed_at < cut);
  const after = live.filter((p) => p.listed_at !== null && p.listed_at >= cut);
  let timeSplit: TimeSplitResult;
  if (before.length >= 10 && after.length >= 5) {
    const fit = fitCurve(before);
    const offs = categoryOffsets(before, fit, offsetK);
    const pred: number[] = [];
    const act: number[] = [];
    const predF: number[] = [];
    for (const p of after) {
      const age = ageDays(p.listed_at, asOf);
      pred.push(
        Math.exp(fit.a + fit.b * Math.log(p.tvl_usd)) *
          Math.exp(offs[p.category ?? 'Uncategorised'] ?? 0) *
          growthFactor(p.change_7d) *
          maturityFactor(age),
      );
      act.push(p.mcap_usd as number);
      predF.push(flatMultiple * p.tvl_usd);
    }
    const ms = missStats(pred, act);
    const mf = missStats(predF, act);
    timeSplit = {
      median_miss_x: ms.median_miss_x,
      n_fit: before.length,
      n_test: after.length,
      flat_median_miss_x: mf.median_miss_x,
    };
  } else {
    timeSplit = { median_miss_x: 0, n_fit: before.length, n_test: after.length, flat_median_miss_x: 0 };
  }

  const lo = quantile(looResiduals, 0.25);
  const hi = quantile(looResiduals, 0.75);
  return {
    loo,
    loo_curve_only: looCurve,
    loo_flat: looFlat,
    time_split: timeSplit,
    band_low_mult: Math.exp(lo),
    band_high_mult: Math.exp(hi),
    corr_growth: correlation(growthVals, looResiduals),
    corr_maturity: correlation(maturityVals, looResiduals),
    flat_multiple: flatMultiple,
    loo_points: actual.map((a, i) => ({
      actual: Math.round(a),
      predicted: Math.round(predFull[i]),
    })),
  };
}
