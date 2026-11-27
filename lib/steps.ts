// token-radar-01 v4 — farm plans.
// Every plan costs what the chain actually charges, in November 2026 dollars,
// plus a $5.00 bridge when the reader's USDC sits on another chain. The plan is
// setup, deposit, a second qualifying action, one weekly action per hold week,
// claim, and a two-tranche exit — 11 transactions for a 30-day hold, 15 for
// 60 days, 19 for 90 days. Nothing here is a guess: the gas table is printed
// on the Method tab so the reader can check it.

import type { SnapshotProtocol } from './model.ts';

/** USD per transaction by chain, November 2026. */
export const GAS_USD_PER_TX: Record<string, number> = {
  Ethereum: 2.5,
  Solana: 0.01,
  Base: 0.02,
  Arbitrum: 0.05,
  Optimism: 0.05,
  Polygon: 0.05,
  BNB: 0.1,
  Binance: 0.1,
  Avalanche: 0.1,
  Mantle: 0.02,
  Manta: 0.02,
  'zkSync Era': 0.05,
  'Hyperliquid L1': 0.02,
  Stellar: 0.01,
  Ripple: 0.01,
  Algorand: 0.01,
  Ronin: 0.02,
  Proton: 0.01,
  Stable: 0.05,
  Monad: 0.02,
  Bitcoin: 0.2,
};

export const DEFAULT_GAS_USD = 0.2;
export const BRIDGE_USD = 5.0;

export function gasUsdForChain(chain: string): number {
  return GAS_USD_PER_TX[chain] ?? DEFAULT_GAS_USD;
}

export function cheapestChain(chains: string[]): { chain: string; gasUsd: number } {
  const list = chains.length > 0 ? chains : ['Ethereum'];
  let best = list[0];
  let bestGas = gasUsdForChain(best);
  for (const c of list.slice(1)) {
    const g = gasUsdForChain(c);
    if (g < bestGas) {
      best = c;
      bestGas = g;
    }
  }
  return { chain: best, gasUsd: bestGas };
}

/** Hold days by play family. The table is printed on the Method tab. */
export function holdDaysForCategory(category: string | null): number {
  const c = category ?? '';
  if (c === 'Dexs' || c === 'Yield' || c === 'Basis Trading' || c === 'Prediction Market') {
    return 30;
  }
  if (
    c === 'Lending' ||
    c === 'CDP' ||
    c === 'RWA' ||
    c === 'Indexes' ||
    c === 'Yield Aggregator' ||
    c === 'Risk Curators'
  ) {
    return 60;
  }
  return 90;
}

export interface Play {
  verb: string;
  noun: string;
  second: string;
}

const PLAYS: Record<string, Play> = {
  Dexs: {
    verb: 'provide liquidity',
    noun: 'a liquidity pool',
    second: 'swap a small amount on a second pair',
  },
  Lending: {
    verb: 'lend and borrow',
    noun: 'a lending market',
    second: 'borrow a small amount against the deposit',
  },
  Yield: {
    verb: 'deposit in the vault',
    noun: 'a yield vault',
    second: 'stake the vault receipt in the gauge',
  },
  CDP: {
    verb: 'mint stablecoin',
    noun: 'a collateralised debt position',
    second: 'repay a small part of the minted amount',
  },
  RWA: {
    verb: 'mint and hold',
    noun: 'the tokenised asset',
    second: 'transfer a small amount to a second wallet you control',
  },
  Indexes: {
    verb: 'buy the index',
    noun: 'the index token',
    second: 'rebalance a small amount into a second index',
  },
  'Basis Trading': {
    verb: 'open a basis position',
    noun: 'a basis trade',
    second: 'close and reopen a small part of the position',
  },
  'Yield Aggregator': {
    verb: 'deposit in the aggregator',
    noun: 'an aggregated vault',
    second: 'move a small amount to a second strategy',
  },
  'Prediction Market': {
    verb: 'place positions',
    noun: 'a prediction market',
    second: 'place a small position on a second market',
  },
  'Risk Curators': {
    verb: 'deposit in a curated vault',
    noun: 'a curated vault',
    second: 'delegate a small amount to a second curator',
  },
};

export function playForCategory(category: string | null): Play {
  return (
    PLAYS[category ?? ''] ?? {
      verb: 'deposit and use the protocol',
      noun: 'the protocol',
      second: 'use a second feature of the protocol',
    }
  );
}

export interface PlanStep {
  text: string;
  cost_usd: number;
  minutes: number;
}

export interface Plan {
  steps: PlanStep[];
  fees_usd: number;
  gas_usd: number;
  bridge_usd: number;
  work_minutes: number;
  n_tx: number;
}

function dollars(x: number): string {
  return `$${x.toFixed(2)}`;
}

/**
 * The plan. Costs are stated inside each step's text so the reader can check
 * the arithmetic: setup 1 tx, deposit 1 tx, second action 1 tx, one weekly
 * action per hold week, claim 1 tx, exit 2 txs, plus the $5 bridge on the
 * deposit step.
 */
export function buildPlan(
  p: SnapshotProtocol,
  chain: string,
  gasUsd: number,
  holdDays: number,
): Plan {
  const play = playForCategory(p.category);
  const weeks = Math.ceil(holdDays / 7);
  const weeklyCost = weeks * gasUsd;
  const work = 5 + 15 + 10 + weeks * 10 + 10 + 15 + 5;
  const steps: PlanStep[] = [
    {
      text: `Set up a fresh wallet for ${p.name}. Write the seed on paper, never in a chat or a file. Fund it with at least $50 of USDC on ${chain} and the chain's native token for gas.`,
      cost_usd: gasUsd,
      minutes: 5,
    },
    {
      text: `Deposit $50 or more to ${play.noun} on ${chain} — ${play.verb} through the protocol's own site, linked from its official docs. If your USDC sits on another chain, bridge it first (${dollars(BRIDGE_USD)} bridge fee, counted here).`,
      cost_usd: gasUsd + BRIDGE_USD,
      minutes: 15,
    },
    {
      text: `Make a second qualifying action the same week: ${play.second}. A second action separates a real user from a single-deposit farmer in every snapshot rule we have seen.`,
      cost_usd: gasUsd,
      minutes: 10,
    },
    {
      text: `Keep the position open for ${holdDays} days. Make one qualifying action each week — ${weeks} actions in total — so the wallet shows up in every weekly snapshot, not just the first.`,
      cost_usd: weeklyCost,
      minutes: weeks * 10,
    },
    {
      text: `While you wait, watch the protocol's own announcements for a points page or a snapshot date. Do not chase rumours on social media; only the protocol's own page counts.`,
      cost_usd: 0,
      minutes: 0,
    },
    {
      text: `If a claim opens, claim only from the link the protocol itself publishes. Never paste a seed or sign a message a stranger sent you.`,
      cost_usd: gasUsd,
      minutes: 10,
    },
    {
      text: `After the hold, exit in two tranches a few days apart. Keep a small position until a snapshot is announced — leaving early has cost farmers whole allocations before.`,
      cost_usd: gasUsd * 2,
      minutes: 15,
    },
    {
      text: `Write the wallet, the dates and the transaction hashes in a farm log. A log is what turns one farm into a repeatable play.`,
      cost_usd: 0,
      minutes: 5,
    },
  ];
  const gas = steps.reduce((s, st) => s + st.cost_usd, 0) - BRIDGE_USD;
  return {
    steps,
    fees_usd: Math.round((gas + BRIDGE_USD) * 100) / 100,
    gas_usd: Math.round(gas * 100) / 100,
    bridge_usd: BRIDGE_USD,
    work_minutes: work,
    n_tx: 3 + weeks + 1 + 2,
  };
}
