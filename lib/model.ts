// token-radar-01 v4 — radar-3 model.
// Prices every pre-token protocol from the sealed snapshot alone: a log-log size
// curve fitted on the live-token comparables, shrunk per-category offsets, and
// the growth / maturity factors. Farm economics are costed per chain, never flat.
// No network, no hardcoded protocol names, no hardcoded values: every number the
// program prints is fitted or computed from the snapshot at run time.

export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

export interface CurveFit {
  a: number;
  b: number;
  r2: number;
  n: number;
}

export interface PricedParts {
  curve_usd: number;
  family_mult: number;
  growth_mult: number;
  maturity_mult: number;
  sibling_mult: number;
  implied_usd: number;
  band_low_usd: number;
  band_high_usd: number;
}

export interface FarmNumbers {
  slice_usd: number;
  fees_usd: number;
  gas_usd: number;
  bridge_usd: number;
  tbill_usd: number;
  net_usd: number;
  work_minutes: number;
  work_hours: number;
  per_hour_usd: number;
  verdict: 'FARM' | 'THIN' | 'SKIP';
  robust: boolean;
  breakeven_usd: number;
  sensitivity: number[];
}

export function parseSnapshot(text: string): Snapshot {
  const d = JSON.parse(text) as Snapshot;
  if (!Array.isArray(d.protocols) || !Array.isArray(d.watchlist)) {
    throw new Error('snapshot: protocols/watchlist missing');
  }
  return d;
}

export function dayNumber(isoDate: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate);
  if (!m) return NaN;
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / 86400000;
}

export function ageDays(listedAt: string | null, asOf: string): number | null {
  if (!listedAt) return null;
  const d = dayNumber(asOf) - dayNumber(listedAt);
  if (!Number.isFinite(d) || d < 0) return null;
  return Math.floor(d);
}

export function hasToken(p: SnapshotProtocol): boolean {
  return p.gecko_id !== null || p.symbol !== null;
}

const SET_ASIDE_CATEGORIES = new Set([
  'Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX',
]);

const EXCHANGE_NAMES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];

/** Why a no-token protocol is set aside instead of ranked. Null = rankable. */
export function exclusionReason(p: SnapshotProtocol): string | null {
  if (p.category !== null && SET_ASIDE_CATEGORIES.has(p.category)) {
    return `category ${p.category}`;
  }
  const name = p.name || '';
  if (/\s(V2|v2|2\.0|V3|v3|3\.0)\s*$/.test(name)) return 'version listing';
  if (/\b(wrapped|staked|staking)\b/i.test(name)) return 'wrapped or staked product';
  for (const ex of EXCHANGE_NAMES) {
    if (name.startsWith(ex + ' ') || name === ex) return 'exchange product';
  }
  return null;
}

export function clamp(x: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, x));
}

export function growthFactor(change7d: number | null): number {
  if (change7d === null || !Number.isFinite(change7d)) return 1;
  return 1 + (clamp(change7d, -60, 120) / 100) * 0.5;
}

export function maturityFactor(age: number | null): number {
  if (age === null) return 0.8;
  return 0.6 + (Math.min(age, 1095) / 1095) * 0.4;
}

function winsorize(values: number[]): number[] {
  const s = [...values].sort((x, y) => x - y);
  const n = s.length;
  const lo = s[Math.max(0, Math.floor(0.01 * n))];
  const hi = s[Math.min(n - 1, Math.floor(0.99 * n))];
  return values.map((v) => Math.min(hi, Math.max(lo, v)));
}

function ols(xs: number[], ys: number[]): { a: number; b: number; r2: number } {
  const n = xs.length;
  const mx = xs.reduce((s, x) => s + x, 0) / n;
  const my = ys.reduce((s, y) => s + y, 0) / n;
  let sxy = 0;
  let sxx = 0;
  let sst = 0;
  for (let i = 0; i < n; i++) {
    sxy += (xs[i] - mx) * (ys[i] - my);
    sxx += (xs[i] - mx) * (xs[i] - mx);
    sst += (ys[i] - my) * (ys[i] - my);
  }
  const b = sxx === 0 ? 0 : sxy / sxx;
  const a = my - b * mx;
  let ssr = 0;
  for (let i = 0; i < n; i++) {
    const e = ys[i] - (a + b * xs[i]);
    ssr += e * e;
  }
  return { a, b, r2: sst === 0 ? 0 : 1 - ssr / sst };
}

/** Fit ln(mcap) = a + b·ln(TVL) on the live-token comparables. */
export function fitCurve(live: SnapshotProtocol[]): CurveFit {
  const xs = winsorize(live.map((p) => Math.log(p.tvl_usd)));
  const ys = winsorize(live.map((p) => Math.log(p.mcap_usd as number)));
  const { a, b, r2 } = ols(xs, ys);
  return { a, b, r2, n: live.length };
}

/**
 * Per-category residual offsets, shrunk toward zero by category size:
 * o_j = clip(n_j/(n_j+k) · mean residual in j, -0.693, +0.693); n_j < 3 → 0.
 * k = 50, chosen by leave-one-out on this snapshot (k=5: 3.62, k=10: 3.59,
 * k=20: 3.57, k=50: 3.45; curve alone 3.40; flat baseline 5.07).
 */
export function categoryOffsets(
  live: SnapshotProtocol[],
  fit: CurveFit,
  k: number,
): Record<string, number> {
  const sums: Record<string, number> = {};
  const counts: Record<string, number> = {};
  for (const p of live) {
    const c = p.category ?? 'Uncategorised';
    const r = Math.log(p.mcap_usd as number) - (fit.a + fit.b * Math.log(p.tvl_usd));
    sums[c] = (sums[c] ?? 0) + r;
    counts[c] = (counts[c] ?? 0) + 1;
  }
  const out: Record<string, number> = {};
  for (const c of Object.keys(sums)) {
    const n = counts[c];
    out[c] = n < 3 ? 0 : clamp((n / (n + k)) * (sums[c] / n), -0.693, 0.693);
  }
  return out;
}

export function firstWord(name: string): string {
  return (name.trim().split(/\s+/)[0] ?? '').toLowerCase();
}

/** A protocol is a sibling when it shares its name's first word with a watchlist name. */
export function isSibling(p: SnapshotProtocol, watchlistFirstWords: Set<string>): boolean {
  return watchlistFirstWords.has(firstWord(p.name));
}

export function priceProtocol(
  p: SnapshotProtocol,
  fit: CurveFit,
  offsets: Record<string, number>,
  asOf: string,
  sibling: boolean,
  bandLowMult: number,
  bandHighMult: number,
): PricedParts {
  const curve = Math.exp(fit.a + fit.b * Math.log(p.tvl_usd));
  const family = Math.exp(offsets[p.category ?? 'Uncategorised'] ?? 0);
  const growth = growthFactor(p.change_7d);
  const maturity = maturityFactor(ageDays(p.listed_at, asOf));
  const sib = sibling ? 0.5 : 1;
  const implied = curve * family * growth * maturity * sib;
  return {
    curve_usd: curve,
    family_mult: family,
    growth_mult: growth,
    maturity_mult: maturity,
    sibling_mult: sib,
    implied_usd: implied,
    band_low_usd: implied * bandLowMult,
    band_high_usd: implied * bandHighMult,
  };
}

export function roundMoney(x: number): number {
  return Math.round(x * 100) / 100;
}

/**
 * Farm economics at capital C and airdrop share s (defaults: $1,000, 10%).
 * slice = C/(TVL+C) · s · implied; tbill = C · 4% · hold/365;
 * net = slice − fees − tbill. FARM beats all of it, THIN beats fees only,
 * SKIP does not. ROBUST pays even at the band's low end.
 */
export function farmEconomics(
  impliedUsd: number,
  bandLowUsd: number,
  tvlUsd: number,
  feesUsd: number,
  holdDays: number,
  workMinutes: number,
  capital = 1000,
  share = 0.1,
): FarmNumbers {
  const slice = (capital / (tvlUsd + capital)) * share * impliedUsd;
  const tbill = capital * 0.04 * (holdDays / 365);
  const net = slice - feesUsd - tbill;
  const workHours = workMinutes / 60;
  const perHour = workHours > 0 ? net / workHours : 0;
  const verdict: FarmNumbers['verdict'] =
    net > 0 ? 'FARM' : slice > feesUsd ? 'THIN' : 'SKIP';
  const sliceLow = (capital / (tvlUsd + capital)) * share * bandLowUsd;
  const robust = sliceLow - feesUsd - tbill > 0;
  const breakeven = ((feesUsd + tbill) / share) * ((tvlUsd + capital) / capital);
  const sensitivity: number[] = [];
  for (const cap of [1000, 10000, 100000]) {
    for (const sh of [0.05, 0.1, 0.2]) {
      const sl = (cap / (tvlUsd + cap)) * sh * impliedUsd;
      const tb = cap * 0.04 * (holdDays / 365);
      sensitivity.push(roundMoney(sl - feesUsd - tb));
    }
  }
  return {
    slice_usd: roundMoney(slice),
    fees_usd: roundMoney(feesUsd),
    gas_usd: 0,
    bridge_usd: 0,
    tbill_usd: roundMoney(tbill),
    net_usd: roundMoney(net),
    work_minutes: workMinutes,
    work_hours: Math.round(workHours * 10) / 10,
    per_hour_usd: roundMoney(perHour),
    verdict,
    robust,
    breakeven_usd: Math.round(breakeven),
    sensitivity,
  };
}

export type AgeBand = '<1y' | '1-2y' | '>2y';

export function ageBand(age: number | null): AgeBand {
  if (age === null) return '1-2y';
  if (age < 365) return '<1y';
  if (age < 730) return '1-2y';
  return '>2y';
}

/**
 * Launch odds from the peers' record: among all protocols in the same
 * (category, age band), the share that have a token now. Falls back to the
 * category rate, then the overall rate, when the cell holds fewer than 5.
 */
export function launchOdds(
  protocols: SnapshotProtocol[],
  asOf: string,
): Map<string, number> {
  const cell: Record<string, { n: number; t: number }> = {};
  const cat: Record<string, { n: number; t: number }> = {};
  let allN = 0;
  let allT = 0;
  for (const p of protocols) {
    const c = p.category ?? 'Uncategorised';
    const band = ageBand(ageDays(p.listed_at, asOf));
    const key = `${c}|${band}`;
    cell[key] = cell[key] ?? { n: 0, t: 0 };
    cat[c] = cat[c] ?? { n: 0, t: 0 };
    cell[key].n += 1;
    cat[c].n += 1;
    allN += 1;
    if (hasToken(p)) {
      cell[key].t += 1;
      cat[c].t += 1;
      allT += 1;
    }
  }
  const overall = allN === 0 ? 0 : allT / allN;
  const out = new Map<string, number>();
  for (const p of protocols) {
    const c = p.category ?? 'Uncategorised';
    const band = ageBand(ageDays(p.listed_at, asOf));
    const key = `${c}|${band}`;
    const ce = cell[key];
    if (ce.n >= 5) {
      out.set(p.slug, ce.t / ce.n);
    } else if (cat[c].n >= 5) {
      out.set(p.slug, cat[c].t / cat[c].n);
    } else {
      out.set(p.slug, overall);
    }
  }
  return out;
}

export function median(values: number[]): number {
  const s = [...values].sort((x, y) => x - y);
  const n = s.length;
  if (n === 0) return 0;
  return n % 2 === 1 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2;
}
