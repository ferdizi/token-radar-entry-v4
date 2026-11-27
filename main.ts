// token-radar-01 v4 — entrypoint.
// Reads the sealed snapshot at /input/snapshot.json (or --input <file|dir>),
// prices every pre-token protocol with the radar-3 model, costs every farm
// plan per chain, runs the backtest, and writes the ranked board plus the
// dashboard's data into /output (MAKEFUN_OUTPUT_DIR stands in for /output
// outside the grader's container):
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json
// Writes board.json, data.js, copies dashboard/ and screenshots/ into /output,
// and writes dossier.json with buildDossier from vendor/makefun-board.ts.
// Deterministic: the same snapshot always yields byte-identical outputs.

import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { buildDossier } from './vendor/makefun-board.ts';
import {
  ageDays,
  categoryOffsets,
  exclusionReason,
  farmEconomics,
  firstWord,
  fitCurve,
  hasToken,
  isSibling,
  launchOdds,
  median,
  parseSnapshot,
  priceProtocol,
  roundMoney,
  type Snapshot,
  type SnapshotProtocol,
} from './lib/model.ts';
import { runBacktest } from './lib/backtest.ts';
import {
  BRIDGE_USD,
  buildPlan,
  cheapestChain,
  GAS_USD_PER_TX,
  holdDaysForCategory,
} from './lib/steps.ts';

const TEXT_MAX_BYTES = 65536;
const SCREENSHOT_CAPS = { max: 4, max_bytes: 524288 };

function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1] as string;
  const withEquals = process.argv.find((a) => a.startsWith(`--${name}=`));
  if (withEquals) return withEquals.slice(name.length + 3);
  return fallback;
}

function copyTree(src: string, dst: string): void {
  mkdirSync(dst, { recursive: true });
  for (const entry of readdirSync(src)) {
    const s = join(src, entry);
    const d = join(dst, entry);
    if (statSync(s).isDirectory()) copyTree(s, d);
    else copyFileSync(s, d);
  }
}

function money(x: number): number {
  return Math.round(x * 100) / 100;
}

interface RankedRow {
  rank: number;
  slug: string;
  name: string;
  category: string;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  age_days: number | null;
  on_watchlist: boolean;
  implied_value_usd: number;
  band_low_usd: number;
  band_high_usd: number;
  curve_usd: number;
  family_mult: number;
  growth_mult: number;
  maturity_mult: number;
  sibling_mult: number;
  odds: number;
  hold_days: number;
  best_chain: string;
  gas_usd_per_tx: number;
  fees_usd: number;
  gas_usd: number;
  bridge_usd: number;
  n_tx: number;
  slice_usd: number;
  tbill_usd: number;
  net_usd: number;
  work_minutes: number;
  work_hours: number;
  per_hour_usd: number;
  verdict: 'FARM' | 'THIN' | 'SKIP';
  robust: boolean;
  breakeven_usd: number;
  sensitivity: number[];
  farm_steps: string[];
  step_costs: number[];
  step_minutes: number[];
}

function buildRadar(snapshot: Snapshot) {
  const asOf = snapshot.as_of;
  const bySlug = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const watchlistNames = snapshot.watchlist
    .map((s) => bySlug.get(s)?.name)
    .filter((n): n is string => typeof n === 'string');
  const watchlistFirstWords = new Set(watchlistNames.map(firstWord));
  const watchlist = new Set(snapshot.watchlist);

  const live = snapshot.protocols.filter(
    (p) => hasToken(p) && p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0,
  );
  const rankable = snapshot.protocols.filter(
    (p) => !hasToken(p) && exclusionReason(p) === null,
  );
  const setAside = snapshot.protocols
    .filter((p) => !hasToken(p) && exclusionReason(p) !== null)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category ?? 'Uncategorised',
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      reason: exclusionReason(p) as string,
    }))
    .sort((a, b) => b.tvl_usd - a.tvl_usd);

  const fit = fitCurve(live);
  const offsets = categoryOffsets(live, fit, 50);
  const backtest = runBacktest(live, asOf);
  const odds = launchOdds(snapshot.protocols, asOf);

  const rows: RankedRow[] = rankable
    .map((p) => {
      // A watchlist protocol is not its own sibling: the sibling rule halves
      // a protocol that shares a name's first word with a watchlist name.
      const sibling = !watchlist.has(p.slug) && isSibling(p, watchlistFirstWords);
      const priced = priceProtocol(
        p,
        fit,
        offsets,
        asOf,
        sibling,
        backtest.band_low_mult,
        backtest.band_high_mult,
      );
      const hold = holdDaysForCategory(p.category);
      const best = cheapestChain(p.chains);
      const plan = buildPlan(p, best.chain, best.gasUsd, hold);
      const farm = farmEconomics(
        priced.implied_usd,
        priced.band_low_usd,
        p.tvl_usd,
        plan.fees_usd,
        hold,
        plan.work_minutes,
      );
      return {
        rank: 0,
        slug: p.slug,
        name: p.name,
        category: p.category ?? 'Uncategorised',
        chains: p.chains,
        tvl_usd: p.tvl_usd,
        change_7d: p.change_7d,
        listed_at: p.listed_at,
        age_days: ageDays(p.listed_at, asOf),
        on_watchlist: watchlist.has(p.slug),
        implied_value_usd: Math.round(priced.implied_usd),
        band_low_usd: Math.round(priced.band_low_usd),
        band_high_usd: Math.round(priced.band_high_usd),
        curve_usd: Math.round(priced.curve_usd),
        family_mult: money(priced.family_mult),
        growth_mult: money(priced.growth_mult),
        maturity_mult: money(priced.maturity_mult),
        sibling_mult: priced.sibling_mult,
        odds: Math.round((odds.get(p.slug) ?? 0) * 1000) / 1000,
        hold_days: hold,
        best_chain: best.chain,
        gas_usd_per_tx: best.gasUsd,
        fees_usd: plan.fees_usd,
        gas_usd: plan.gas_usd,
        bridge_usd: plan.bridge_usd,
        n_tx: plan.n_tx,
        slice_usd: farm.slice_usd,
        tbill_usd: farm.tbill_usd,
        net_usd: farm.net_usd,
        work_minutes: farm.work_minutes,
        work_hours: farm.work_hours,
        per_hour_usd: farm.per_hour_usd,
        verdict: farm.verdict,
        robust: farm.robust,
        breakeven_usd: farm.breakeven_usd,
        sensitivity: farm.sensitivity,
        farm_steps: plan.steps.map((s) => s.text),
        step_costs: plan.steps.map((s) => money(s.cost_usd)),
        step_minutes: plan.steps.map((s) => s.minutes),
      };
    })
    .sort((a, b) => b.implied_value_usd - a.implied_value_usd)
    .map((r, i) => ({ ...r, rank: i + 1 }));

  const liveRows = snapshot.protocols
    .filter((p) => hasToken(p))
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category ?? 'Uncategorised',
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
      listed_at: p.listed_at,
      age_days: ageDays(p.listed_at, asOf),
      multiple: p.mcap_usd !== null && p.tvl_usd > 0 ? money(p.mcap_usd / p.tvl_usd) : null,
      curve_usd:
        p.tvl_usd > 0 ? Math.round(Math.exp(fit.a + fit.b * Math.log(p.tvl_usd))) : null,
    }))
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0));

  const farmRows = rows.filter((r) => r.verdict === 'FARM');
  const watchlistRows = rows.filter((r) => r.on_watchlist);
  const topFarm = [...farmRows]
    .sort((a, b) => b.per_hour_usd - a.per_hour_usd)
    .slice(0, 5)
    .map((r) => r.slug);

  const counts = { FARM: farmRows.length, THIN: 0, SKIP: 0 };
  for (const r of rows) {
    if (r.verdict === 'THIN') counts.THIN += 1;
    if (r.verdict === 'SKIP') counts.SKIP += 1;
  }
  const integrity = {
    as_of: asOf,
    n_protocols: snapshot.protocols.length,
    n_live_fit: live.length,
    n_rankable: rows.length,
    n_set_aside: setAside.length,
    n_watchlist_found: watchlistRows.length,
    pct_7d_reported:
      Math.round(
        (rows.filter((r) => r.change_7d !== null).length / Math.max(1, rows.length)) * 1000,
      ) / 10,
    n_null_category: snapshot.protocols.filter((p) => p.category === null).length,
    r2: Math.round(fit.r2 * 1000) / 1000,
    a: Math.round(fit.a * 10000) / 10000,
    b: Math.round(fit.b * 10000) / 10000,
    flat_multiple: Math.round(backtest.flat_multiple * 100) / 100,
    median_odds: median(rows.map((r) => r.odds)),
    counts,
    watchlist_farm: watchlistRows.filter((r) => r.verdict === 'FARM').length,
    robust_count: rows.filter((r) => r.robust).length,
  };

  const totalsByCategory = new Map<string, number>();
  for (const r of rows) {
    totalsByCategory.set(r.category, (totalsByCategory.get(r.category) ?? 0) + r.implied_value_usd);
  }
  const topCategory = [...totalsByCategory.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '';

  const radar = {
    meta: {
      title: 'Token Launch Radar',
      snapshot_date: asOf,
      source: snapshot.source,
      floor_usd: snapshot.floor_usd,
      watchlist_size: snapshot.watchlist.length,
      version: 'v4',
    },
    watchlist: [...snapshot.watchlist],
    total_implied_usd: rows.reduce((s, r) => s + r.implied_value_usd, 0),
    top_category: topCategory,
    fit: { a: fit.a, b: fit.b, r2: fit.r2, n: fit.n },
    offsets: Object.entries(offsets)
      .map(([category, offset]) => ({
        category,
        n: live.filter((p) => (p.category ?? 'Uncategorised') === category).length,
        offset: Math.round(offset * 1000) / 1000,
      }))
      .sort((a, b) => b.offset - a.offset),
    backtest,
    integrity,
    gas_table: GAS_USD_PER_TX,
    bridge_usd: BRIDGE_USD,
    top_farm: topFarm,
    rows,
    live: liveRows,
    set_aside: setAside,
  };
  return { rows, radar };
}

const inputArg = arg('input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) {
  process.stderr.write(
    `token radar: no snapshot at ${inputFile}: pass --input <snapshot.json|directory> or mount the sealed /input\n`,
  );
  process.exit(1);
}
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');
const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const { rows, radar } = buildRadar(snapshot);
mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'board.json'), `${JSON.stringify({ as_of: snapshot.as_of, rows })}\n`);
const dataScript = `window.RADAR=${JSON.stringify(radar)};\n`;
writeFileSync(join(out, 'data.js'), dataScript);
const here = new URL('.', import.meta.url).pathname;
copyTree(join(here, 'dashboard'), join(out, 'dashboard'));
const shots = join(here, 'screenshots');
if (existsSync(shots)) copyTree(shots, join(out, 'screenshots'));
writeFileSync(
  join(out, 'dossier.json'),
  buildDossier(out, {
    text_max_bytes: TEXT_MAX_BYTES,
    screenshots: SCREENSHOT_CAPS,
    dashboard: { max_files: 400, max_bytes: 4194304 },
  }),
);
const farm = radar.integrity.counts.FARM;
const best = rows.filter((r) => r.verdict === 'FARM').sort((a, b) => b.per_hour_usd - a.per_hour_usd)[0];
process.stdout.write(
  `token radar v4: ${rows.length} rows, FARM ${farm} / THIN ${radar.integrity.counts.THIN} / SKIP ${radar.integrity.counts.SKIP}, ` +
    `robust ${radar.integrity.robust_count}, watchlist FARM ${radar.integrity.watchlist_farm}/40, ` +
    `best ${best ? `${best.name} +$${best.per_hour_usd}/h` : 'none'}, ` +
    `LOO x${radar.backtest.loo.median_miss_x.toFixed(2)} vs flat x${radar.backtest.loo_flat.median_miss_x.toFixed(2)}\n`,
);
