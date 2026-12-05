// Token Radar radar-4: board assembly and validation.

import {
  ageDays,
  buildLedger,
  fitBaseCurve,
  fitOdds,
  fitTwoSegment,
  hasTokenRecord,
  isLiveToken,
  isPreToken,
  isRankable,
  isStandalonePeer,
  launchOdds,
  looMiss,
  looResiduals,
  oddsContext,
  predictCurve,
  rangeStats,
  shuffledGrowthLoo,
  testTerm,
  walkMiss,
  flatPredictor,
  type LedgerRow,
  type OddsCandidate,
  type OddsFit,
  type Proto,
  type RangeStats,
  type SizeCurve,
  type Snapshot,
  type TermTest,
} from './model.ts';
import { farmEcon, farmSteps, type FarmEcon } from './farm.ts';

export interface BoardRow {
  slug: string;
  name: string;
  rank: number;
  implied_value_usd: number;
  farm_steps: string[];
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  age_days: number | null;
  odds: number;
  launch_value_usd: number;
  range_lo_usd: number;
  range_hi_usd: number;
  range_p10_usd: number;
  range_p90_usd: number;
  verdict: 'FARM' | 'MARGINAL' | 'SKIP';
  net_usd: number;
  net_per_hour_usd: number;
  plan_usd: number;
  hold_days: number;
  gas_usd: number;
  pool_drop_usd: number;
  share_of_pool: number;
  expected_drop_usd: number;
  capital_charge_usd: number;
  hours: number;
  watchlist: boolean;
}

export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  age_days: number | null;
  mcap_usd: number;
  predicted_usd: number;
  multiple: number;
}

export interface ModelReport {
  asOf: string;
  source: string;
  floorUsd: number;
  protocolCount: number;
  watchlistCount: number;
  liveCount: number;
  preCount: number;
  peerCount: number;
  tokenPeerCount: number;
  baseCurve: SizeCurve;
  baseLoo: number;
  baseWalk: number;
  flatLoo: number;
  flatWalk: number;
  twoSeg: { loo: number; walk: number; kept: boolean; curve: SizeCurve | null };
  termTests: TermTest[];
  shuffledLoo: number;
  keptCurve: SizeCurve;
  odds: OddsFit;
  oddsCandidates: OddsCandidate[];
  oddsCtxBaseRate: number;
  range: RangeStats;
  residSd: number;
  ledger: LedgerRow[];
  verdictCounts: { FARM: number; MARGINAL: number; SKIP: number };
  rank1: { slug: string; name: string; implied: number; odds: number; launch: number };
}

export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: string;
  counts: {
    protocols: number;
    watchlist: number;
    rows: number;
    live_rows: number;
    ledger_total: number;
  };
  curve: {
    intercept: number;
    slope: number;
    n: number;
    resid_sd: number;
    loo_miss: number;
    walk_miss: number;
    flat_loo: number;
    flat_walk: number;
    two_segment: { loo: number; walk: number; kept: boolean } | null;
    kind: string;
  };
  terms: TermTest[];
  shuffled_loo: number;
  odds: {
    kept: string[];
    intercept: number;
    coefs: Record<string, number>;
    base_rate: number;
    peers: number;
    token_peers: number;
    cv_brier: number;
    base_cv_brier: number;
    walk_brier: number;
    base_walk_brier: number;
    walk2024_brier: number;
    base_walk2024_brier: number;
    growth_clip: number;
    clip25: { cv: number; walk: number };
    clip15: { cv: number; walk: number };
    candidates: OddsCandidate[];
  };
  range: RangeStats;
  ledger: LedgerRow[];
  verdict_counts: { FARM: number; MARGINAL: number; SKIP: number };
  board_sha256: string;
  rows: BoardRow[];
  live: LiveRow[];
}

export function buildRadar(snap: Snapshot, boardSha256: (rows: BoardRow[]) => string): { data: RadarData; report: ModelReport } {
  const asOf = snap.as_of;
  const live = snap.protocols.filter(isLiveToken);
  const pre = snap.protocols.filter(isPreToken);
  const peers = snap.protocols.filter(isStandalonePeer);

  // ---- size curve: base + two-segment candidate + term tests
  const baseCurve = fitBaseCurve(live);
  const baseFit = (train: Proto[]) => (p: Proto) => predictCurve(fitBaseCurve(train), p);
  const baseLoo = looMiss(live, baseFit);
  const baseWalk = walkMiss(live, asOf, baseFit);
  const flatLoo = looMiss(live, flatPredictor);
  const flatWalk = walkMiss(live, asOf, flatPredictor);

  const twoSegCurve = fitTwoSegment(live);
  let twoSeg = { loo: NaN, walk: NaN, kept: false, curve: null as SizeCurve | null };
  if (twoSegCurve) {
    const fit = (train: Proto[]) => (p: Proto) => {
      const c = fitTwoSegment(train);
      return c ? predictCurve(c, p) : predictCurve(fitBaseCurve(train), p);
    };
    const loo = looMiss(live, fit);
    const walk = walkMiss(live, asOf, fit);
    const kept = loo <= baseLoo * 0.99 && walk <= baseWalk * 0.99;
    twoSeg = { loo, walk, kept, curve: twoSegCurve };
  }

  const termTests: TermTest[] = (['age', 'chains', 'growth', 'category'] as const).map((t) =>
    testTerm(live, asOf, t, baseLoo, baseWalk),
  );
  const shuffledLoo = shuffledGrowthLoo(live, asOf);

  // The launch curve is the kept curve; nothing was kept unless a variant beat
  // the base on BOTH tests by at least 1%.
  const keptCurve = twoSeg.kept && twoSeg.curve ? twoSeg.curve : baseCurve;

  // ---- odds
  const { fit: odds, candidates } = fitOdds(peers, asOf);
  const ctx = oddsContext(peers);

  // ---- range from the base curve's LOO residuals
  const residuals = looResiduals(live);
  const range = rangeStats(residuals);

  // ---- board: every watchlist slug, plus every other rankable pre-token protocol
  const watchSet = new Set(snap.watchlist);
  const bySlug = new Map(snap.protocols.map((p) => [p.slug, p]));
  const boardProtos: Proto[] = [];
  for (const slug of snap.watchlist) {
    const p = bySlug.get(slug);
    if (!p) throw new Error(`watchlist slug missing from protocols: ${slug}`);
    boardProtos.push(p);
  }
  for (const p of snap.protocols) {
    if (!watchSet.has(p.slug) && isRankable(p)) boardProtos.push(p);
  }

  const rows: BoardRow[] = boardProtos.map((p) => {
    const launch = predictCurve(keptCurve, p);
    const pOdds = launchOdds(p, asOf, ctx, odds);
    const implied = Math.max(1, Math.round(launch * pOdds));
    const econ: FarmEcon = farmEcon(p, asOf, implied);
    const rangeOf = (q: number): number => Math.max(1, Math.round(implied * Math.exp(q)));
    return {
      slug: p.slug,
      name: p.name,
      rank: 0,
      implied_value_usd: implied,
      farm_steps: farmSteps(p, econ, implied),
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      change_7d: p.change_7d,
      age_days: ageDays(p, asOf),
      odds: pOdds,
      launch_value_usd: Math.round(launch),
      range_lo_usd: rangeOf(range.p25),
      range_hi_usd: rangeOf(range.p75),
      range_p10_usd: rangeOf(range.p10),
      range_p90_usd: rangeOf(range.p90),
      verdict: econ.verdict,
      net_usd: Math.round(econ.netUsd * 100) / 100,
      net_per_hour_usd: Math.round(econ.perHourUsd * 100) / 100,
      plan_usd: econ.planUsd,
      hold_days: econ.holdDays,
      gas_usd: Math.round(econ.gasUsd * 100) / 100,
      pool_drop_usd: Math.round(econ.poolDropUsd * 100) / 100,
      share_of_pool: econ.share,
      expected_drop_usd: Math.round(econ.expectedDropUsd * 100) / 100,
      capital_charge_usd: Math.round(econ.capitalChargeUsd * 100) / 100,
      hours: Math.round(econ.hours * 100) / 100,
      watchlist: watchSet.has(p.slug),
    };
  });
  rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd || (a.slug < b.slug ? -1 : 1));
  rows.forEach((r, i) => {
    r.rank = i + 1;
  });

  // ---- live rows: top 30 by market cap, excluding CEX
  const liveRows: LiveRow[] = live
    .filter((p) => p.category !== 'CEX')
    .sort((a, b) => b.mcap_usd! - a.mcap_usd!)
    .slice(0, 30)
    .map((p) => {
      const predicted = predictCurve(baseCurve, p);
      return {
        slug: p.slug,
        name: p.name,
        category: p.category,
        chains: p.chains,
        tvl_usd: p.tvl_usd,
        change_7d: p.change_7d,
        age_days: ageDays(p, asOf),
        mcap_usd: p.mcap_usd!,
        predicted_usd: Math.round(predicted),
        multiple: Math.round((p.mcap_usd! / predicted) * 100) / 100,
      };
    });

  const ledger = buildLedger(snap, new Set(rows.map((r) => r.slug)));
  const verdictCounts = { FARM: 0, MARGINAL: 0, SKIP: 0 };
  for (const r of rows) verdictCounts[r.verdict]++;

  const data: RadarData = {
    as_of: asOf,
    source: snap.source,
    floor_usd: snap.floor_usd,
    model: 'radar-4',
    counts: {
      protocols: snap.protocols.length,
      watchlist: snap.watchlist.length,
      rows: rows.length,
      live_rows: liveRows.length,
      ledger_total: ledger.reduce((s, r) => s + r.count, 0),
    },
    curve: {
      intercept: baseCurve.intercept,
      slope: baseCurve.slope,
      n: baseCurve.n,
      resid_sd: baseCurve.residSd,
      loo_miss: baseLoo,
      walk_miss: baseWalk,
      flat_loo: flatLoo,
      flat_walk: flatWalk,
      two_segment: twoSeg.curve ? { loo: twoSeg.loo, walk: twoSeg.walk, kept: twoSeg.kept } : null,
      kind: keptCurve.kind,
    },
    terms: termTests,
    shuffled_loo: shuffledLoo,
    odds: {
      kept: odds.kept,
      intercept: odds.intercept,
      coefs: odds.coefs,
      base_rate: odds.baseRate,
      peers: odds.peers,
      token_peers: odds.tokenPeers,
      cv_brier: odds.cvBrier,
      base_cv_brier: odds.baseCvBrier,
      walk_brier: odds.walkBrier,
      base_walk_brier: odds.baseWalkBrier,
      walk2024_brier: odds.walk2024Brier,
      base_walk2024_brier: odds.baseWalk2024Brier,
      growth_clip: odds.growthClip,
      clip25: odds.clip25,
      clip15: odds.clip15,
      candidates: candidates,
    },
    range,
    ledger,
    verdict_counts: verdictCounts,
    board_sha256: '',
    rows,
    live: liveRows,
  };
  data.board_sha256 = boardSha256(rows);

  const report: ModelReport = {
    asOf,
    source: snap.source,
    floorUsd: snap.floor_usd,
    protocolCount: snap.protocols.length,
    watchlistCount: snap.watchlist.length,
    liveCount: live.length,
    preCount: pre.length,
    peerCount: peers.length,
    tokenPeerCount: peers.filter(hasTokenRecord).length,
    baseCurve,
    baseLoo,
    baseWalk,
    flatLoo,
    flatWalk,
    twoSeg,
    termTests,
    shuffledLoo,
    keptCurve,
    odds,
    oddsCandidates: candidates,
    oddsCtxBaseRate: ctx.baseRate,
    range,
    residSd: baseCurve.residSd,
    ledger,
    verdictCounts,
    rank1: {
      slug: rows[0]!.slug,
      name: rows[0]!.name,
      implied: rows[0]!.implied_value_usd,
      odds: rows[0]!.odds,
      launch: rows[0]!.launch_value_usd,
    },
  };
  return { data, report };
}

/** Gate-style validation of the finished board; throws on the first failure. */
export function validateBoard(rows: BoardRow[], snap: Snapshot): void {
  if (rows.length < 100 || rows.length > 4000) throw new Error(`board rows ${rows.length} outside 100..4000`);
  const watchSet = new Set(snap.watchlist);
  const slugs = new Set<string>();
  let prev = Infinity;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]!;
    if (slugs.has(r.slug)) throw new Error(`duplicate slug ${r.slug}`);
    slugs.add(r.slug);
    if (r.rank !== i + 1) throw new Error(`rank ${r.rank} at position ${i + 1}`);
    if (!Number.isInteger(r.implied_value_usd) || r.implied_value_usd < 1 || r.implied_value_usd > 1e14) {
      throw new Error(`bad implied value for ${r.slug}`);
    }
    if (r.implied_value_usd > prev) throw new Error(`implied rises at rank ${r.rank}`);
    prev = r.implied_value_usd;
    if (r.implied_value_usd < r.range_lo_usd || r.implied_value_usd > r.range_hi_usd) {
      throw new Error(`implied outside [lo,hi] for ${r.slug}`);
    }
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) throw new Error(`farm steps count for ${r.slug}`);
    for (const s of r.farm_steps) {
      const t = s.trim();
      if (t.length < 20 || t.length > 600) throw new Error(`farm step length ${t.length} for ${r.slug}`);
    }
  }
  for (const w of watchSet) if (!slugs.has(w)) throw new Error(`watchlist slug missing from board: ${w}`);
  const allSame = rows.every((r) => r.implied_value_usd === rows[0]!.implied_value_usd);
  if (rows.length >= 2 && allSame) throw new Error('all implied values equal');
}
