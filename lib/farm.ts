// Token Radar radar-4: farm economics and farm steps, from the snapshot's own
// figures (TVL, age, chains) and the model's fitted values. No hardcoded names.

import type { Proto } from './model.ts';
import { ageDays } from './model.ts';

export interface FarmEcon {
  planUsd: number;
  holdDays: number;
  gasUsd: number;
  gasWords: string;
  poolDropUsd: number;
  share: number;
  expectedDropUsd: number;
  capitalChargeUsd: number;
  netUsd: number;
  hours: number;
  perHourUsd: number;
  verdict: 'FARM' | 'MARGINAL' | 'SKIP';
}

const GAS_PER_TX: Record<string, number> = {
  Ethereum: 6.5,
  Solana: 0.01,
  BSC: 0.3,
  BNB: 0.3,
  Binance: 0.3,
  Avalanche: 0.6,
  Polygon: 0.12,
  Fantom: 0.25,
  Gnosis: 0.25,
  xDai: 0.25,
  Celo: 0.25,
  Moonbeam: 0.25,
  Base: 0.2,
  Arbitrum: 0.2,
  Optimism: 0.2,
  Blast: 0.2,
  Linea: 0.2,
  Scroll: 0.2,
  Mantle: 0.2,
  Mode: 0.2,
  zkSync: 0.2,
  'zkSync Era': 0.2,
  Taiko: 0.2,
  Fraxtal: 0.2,
};

export function gasPerTx(chain: string): number {
  return GAS_PER_TX[chain] ?? 1.0;
}

export function gasWords(gasUsd: number): string {
  if (gasUsd >= 5) return '$4–$9';
  if (gasUsd >= 0.5) return '$0.50–$2';
  if (gasUsd >= 0.2) return '$0.15–$0.50';
  if (gasUsd >= 0.1) return '$0.05–$0.20';
  return 'about $0.01';
}

export function planSizeUsd(tvlUsd: number): number {
  if (tvlUsd >= 5e9) return 500;
  if (tvlUsd >= 1e9) return 250;
  if (tvlUsd >= 1e8) return 100;
  return 50;
}

export function holdDays(age: number | null): number {
  if (age === null) return 45;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

export function farmEcon(p: Proto, asOf: string, impliedUsd: number): FarmEcon {
  const plan = planSizeUsd(p.tvl_usd);
  const hold = holdDays(ageDays(p, asOf));
  const gas = 6 * gasPerTx(p.chains[0] ?? '');
  const poolDrop = 0.05 * impliedUsd;
  const share = Math.min(plan / (0.02 * p.tvl_usd), 0.005);
  const expectedDrop = 0.05 * impliedUsd * share;
  const charge = plan * 0.02 * (hold / 365);
  const net = expectedDrop - gas - charge;
  const hours = 0.5 + 0.17 * Math.ceil(hold / 7) + 0.25;
  const perHour = net / hours;
  const verdict: FarmEcon['verdict'] = net > 0 && perHour >= 10 ? 'FARM' : net > 0 ? 'MARGINAL' : 'SKIP';
  return {
    planUsd: plan,
    holdDays: hold,
    gasUsd: gas,
    gasWords: gasWords(gas),
    poolDropUsd: poolDrop,
    share,
    expectedDropUsd: expectedDrop,
    capitalChargeUsd: charge,
    netUsd: net,
    hours,
    perHourUsd: perHour,
    verdict,
  };
}

// ---------------------------------------------------------------- farm steps

type Branch =
  | 'lend' | 'dex' | 'yield' | 'curator' | 'perp' | 'bridge' | 'ls' | 'rwa'
  | 'stable' | 'prediction' | 'launchpad' | 'insurance' | 'payment' | 'nft'
  | 'governance' | 'locker' | 'index' | 'default';

export function branchOf(category: string | null): Branch {
  const c = (category ?? '').toLowerCase();
  if (c.includes('index')) return 'index';
  if (c.includes('lending') || c.includes('cdp') || c.includes('collateral')) return 'lend';
  if (c.includes('dex')) return 'dex';
  if (c.includes('yield aggregator') || c === 'yield' || c.includes('leveraged farm') || c === 'farm') return 'yield';
  if (c.includes('liquidity manager') || c.includes('curator') || c.includes('allocator') || c.includes('risk')) return 'curator';
  if (c.includes('perpetual') || c.includes('derivative') || c.includes('options') || c.includes('basis trad') || c.includes('synthetic')) return 'perp';
  if (c.includes('bridge') || c.includes('cross chain')) return 'bridge';
  if (c.includes('liquid staking') || c.includes('restak') || c.includes('staking pool') || c === 'restaking') return 'ls';
  if (c.includes('rwa')) return 'rwa';
  if (c.includes('stable') || c.includes('dual-token')) return 'stable';
  if (c.includes('prediction')) return 'prediction';
  if (c.includes('launchpad')) return 'launchpad';
  if (c.includes('insurance')) return 'insurance';
  if (c.includes('payment')) return 'payment';
  if (c.includes('nft')) return 'nft';
  if (c.includes('governance')) return 'governance';
  if (c.includes('locker')) return 'locker';
  return 'default';
}

export const MAIN_ACTION: Record<Branch, string> = {
  lend: 'Supply USDC to the lending market, borrow $20 against the deposit, and repay the loan within a week so the position records both a supply and a borrow.',
  dex: 'Provide liquidity in the largest USDC pool on the protocol, and leave the position open so it earns fees and records a real LP position.',
  yield: 'Deposit into the highest-TVL vault on the protocol and hold the vault shares for the whole farm.',
  curator: 'Deposit into a vault the curator manages and hold the shares while the curator allocates them.',
  perp: 'Add margin, open one small long and one small short, and close both positions the same day.',
  bridge: 'Bridge USDC into the protocol’s chain, then use the bridged funds inside the app.',
  ls: 'Stake the chain’s staking asset through the protocol and hold the receipt token it issues.',
  rwa: 'Mint the yield-bearing asset the protocol issues and hold it for the whole farm.',
  stable: 'Mint the stablecoin, or provide liquidity to the protocol’s main pool, and hold the position.',
  prediction: 'Fund the account and place one small position on a market.',
  launchpad: 'Stake in the launch pool and join one live sale.',
  insurance: 'Buy cover for a position you already hold, and keep the policy active.',
  payment: 'Load the account with USDC and make one real purchase or transfer.',
  nft: 'List an item for sale, or buy the cheapest item in the collection.',
  governance: 'Deposit into the incentive vault and cast one vote.',
  locker: 'Lock USDC in the locker and hold the receipt it issues.',
  index: 'Buy the index token and hold it for the whole farm.',
  default: 'Deposit USDC into the protocol and hold the position for the whole farm.',
};

export const WEEKLY_ACTION: Record<Branch, string> = {
  lend: 'Once a week, adjust the supply, borrow, repay a little, or vote, so the position stays active.',
  dex: 'Once a week, add or remove a little liquidity, or make one small swap.',
  yield: 'Once a week, add or remove a little liquidity, or make one small swap.',
  curator: 'Once a week, add or remove a little from a vault, or vote once on a curator proposal.',
  perp: 'Once a week, open and close a small hedge, or add a little margin.',
  bridge: 'Once a week, bridge a small amount, or use the bridged funds inside the app.',
  ls: 'Once a week, stake a little more, or use the receipt token in DeFi.',
  rwa: 'Once a week, make one qualifying action: a deposit, a borrow, a swap, or a vote.',
  stable: 'Once a week, make one qualifying action: a deposit, a borrow, a swap, or a vote.',
  prediction: 'Once a week, place one small position on a new market.',
  launchpad: 'Once a week, check for a live sale and join one if it is open.',
  insurance: 'Once a week, make one qualifying action: a deposit, a borrow, a swap, or a vote.',
  payment: 'Once a week, make one qualifying action: a deposit, a borrow, a swap, or a vote.',
  nft: 'Once a week, make one qualifying action: a deposit, a borrow, a swap, or a vote.',
  governance: 'Once a week, make one qualifying action: a deposit, a borrow, a swap, or a vote.',
  locker: 'Once a week, make one qualifying action: a deposit, a borrow, a swap, or a vote.',
  index: 'Once a week, make one qualifying action: a deposit, a borrow, a swap, or a vote.',
  default: 'Once a week, make one qualifying action: a deposit, a borrow, a swap, or a vote.',
};

export const BRANCH_LABELS: Record<Branch, string> = {
  lend: 'Lending / CDP / collateral',
  dex: 'DEX',
  yield: 'Yield aggregator / yield / leveraged farming',
  curator: 'Liquidity manager / curator / allocator / risk',
  perp: 'Perpetual / derivatives / options / basis trading',
  bridge: 'Bridge / cross-chain',
  ls: 'Liquid staking / restaking / staking pool',
  rwa: 'Real-world assets',
  stable: 'Stablecoin / algo-stable / dual-token',
  prediction: 'Prediction market',
  launchpad: 'Launchpad',
  insurance: 'Insurance',
  payment: 'Payments',
  nft: 'NFT marketplace',
  governance: 'Governance incentives',
  locker: 'Token locker',
  index: 'Index',
  default: 'Anything else',
};

export type { Branch };

const money = (n: number): string =>
  n >= 1000 ? `$${n.toLocaleString('en-US', { maximumFractionDigits: 0 })}` : `$${n.toFixed(2)}`;
const moneySigned = (n: number): string => (n < 0 ? `−${money(-n)}` : money(n));

export function farmSteps(p: Proto, econ: FarmEcon, impliedUsd: number): string[] {
  const branch = branchOf(p.category);
  const multi = p.chains.length > 1;
  const step = (text: string, cost: string, time: string): string => `${text} Cost: ${cost}. Time: ${time}.`;
  const steps: string[] = [
    step(
      'Open a fresh wallet that you use only for this farm, and write its seed phrase on paper kept offline, never in a chat, a file, or a screenshot.',
      '$0',
      '10 minutes',
    ),
    step(MAIN_ACTION[branch], `$${econ.planUsd} deposit`, '20 minutes'),
    step(WEEKLY_ACTION[branch], `${econ.gasWords} in gas each week`, '10 minutes a week'),
    step(
      `Hold the position for at least ${econ.holdDays} days, and do not close it early: the farm only counts if the position is still open at the end.`,
      '$0 while holding',
      `${econ.holdDays} days`,
    ),
    multi
      ? step(
          'Repeat the main position once on the protocol’s second chain with $25, so the farm covers two chains.',
          '$25 deposit',
          '15 minutes',
        )
      : step(
          'Check the protocol’s official points or rewards page, and claim only from links the protocol itself publishes.',
          '$0',
          '15 minutes',
        ),
    step(
      `Verdict ${econ.verdict}: expected net ${moneySigned(econ.netUsd)} at ${moneySigned(econ.perHourUsd)}/hour on an implied value of ${money(impliedUsd)}. Write the dates, amounts, and transaction hashes in a farm log.`,
      '$0',
      '10 minutes',
    ),
  ];
  for (const s of steps) {
    const t = s.trim();
    if (t.length < 20 || t.length > 600) throw new Error(`farm step length ${t.length}: ${t.slice(0, 60)}`);
  }
  return steps;
}

export { money, moneySigned };
