// Token Radar radar-4: model fitting, all derived from the snapshot alone.
// No hardcoded protocol names, no network, deterministic.

export interface Proto {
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
  protocols: Proto[];
  watchlist: string[];
}

// ---------------------------------------------------------------- helpers

export const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
export const sigmoid = (z: number): number => 1 / (1 + Math.exp(-z));
export const logit = (p: number): number => Math.log(clamp(p, 1e-9, 1 - 1e-9) / (1 - clamp(p, 1e-9, 1 - 1e-9)));
export const mean = (xs: number[]): number => xs.reduce((a, b) => a + b, 0) / xs.length;
export const median = (xs: number[]): number => quantile(xs, 0.5);

/** Linear-interpolation quantile (type 7) of a numeric array. */
export function quantile(xs: number[], p: number): number {
  const s = [...xs].sort((a, b) => a - b);
  if (s.length === 0) return NaN;
  const h = (s.length - 1) * p;
  const lo = Math.floor(h);
  const hi = Math.ceil(h);
  return s[lo]! + (h - lo) * (s[hi]! - s[lo]!);
}

/** Deterministic PRNG (mulberry32) for the shuffle negative control. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Age in whole days from listed_at to as_of; null when unlisted. */
export function ageDays(p: Proto, asOf: string): number | null {
  if (!p.listed_at) return null;
  return Math.max(0, Math.round((Date.parse(asOf) - Date.parse(p.listed_at)) / 86400000));
}

// ---------------------------------------------------------------- predicates

export const isPreToken = (p: Proto): boolean => p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
export const isLiveToken = (p: Proto): boolean => (p.mcap_usd ?? 0) > 0;
/** Records a token at all: a market-cap figure is present, even 0 or (one quirk) -1. */
export const hasTokenRecord = (p: Proto): boolean => p.mcap_usd !== null;

const VERSION_RE = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAPPED_RE = /\b(wrapped|staked|staking)\b/i;
const EXCHANGE_RE = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)/;
export const EXCLUDED_CATS = new Set([
  'Bridge', 'Canonical Bridge', 'Cross Chain Bridge',
  'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'Stablecoin Wrapper', 'CEX',
]);

export const hasVersionedName = (p: Proto): boolean => VERSION_RE.test(p.name);
export const hasWrappedWord = (p: Proto): boolean => WRAPPED_RE.test(p.name);
export const hasExchangePrefix = (p: Proto): boolean => EXCHANGE_RE.test(p.name);

export function isRankable(p: Proto): boolean {
  if (!isPreToken(p)) return false;
  if (p.category !== null && EXCLUDED_CATS.has(p.category)) return false;
  if (hasVersionedName(p) || hasWrappedWord(p) || hasExchangePrefix(p)) return false;
  return true;
}

/** The same exclusions without the pre-token condition: the odds model's peers. */
export function isStandalonePeer(p: Proto): boolean {
  if (p.category !== null && EXCLUDED_CATS.has(p.category)) return false;
  if (hasVersionedName(p) || hasWrappedWord(p) || hasExchangePrefix(p)) return false;
  return true;
}

// ---------------------------------------------------------------- OLS

/** Ordinary least squares via normal equations + Gauss-Jordan with partial pivoting. */
export function ols(design: number[][], y: number[]): number[] {
  const k = design[0]!.length;
  const a: number[][] = Array.from({ length: k }, () => new Array<number>(k).fill(0));
  const b: number[] = new Array<number>(k).fill(0);
  for (let r = 0; r < design.length; r++) {
    const row = design[r]!;
    for (let i = 0; i < k; i++) {
      b[i]! += row[i]! * y[r]!;
      for (let j = 0; j < k; j++) a[i]![j]! += row[i]! * row[j]!;
    }
  }
  // Gauss-Jordan on [A|b].
  const m: number[][] = a.map((row, i) => [...row, b[i]!]);
  for (let col = 0; col < k; col++) {
    let piv = col;
    for (let r = col + 1; r < k; r++) if (Math.abs(m[r]![col]!) > Math.abs(m[piv]![col]!)) piv = r;
    if (Math.abs(m[piv]![col]!) < 1e-12) throw new Error('ols: singular matrix');
    [m[col], m[piv]] = [m[piv]!, m[col]!];
    const d = m[col]![col]!;
    for (let j = col; j <= k; j++) m[col]![j]! /= d;
    for (let r = 0; r < k; r++) {
      if (r === col) continue;
      const f = m[r]![col]!;
      if (f === 0) continue;
      for (let j = col; j <= k; j++) m[r]![j]! -= f * m[col]![j]!;
    }
  }
  return m.map((row) => row[k]!);
}

// ---------------------------------------------------------------- size curve

export interface SizeCurve {
  kind: 'base' | 'two-segment';
  intercept: number;
  slope: number;
  segHi?: { intercept: number; slope: number; n: number };
  segLo?: { intercept: number; slope: number; n: number };
  n: number;
  residSd: number;
}

export function fitBaseCurve(live: Proto[]): SizeCurve {
  const design = live.map((p) => [1, Math.log(p.tvl_usd)]);
  const y = live.map((p) => Math.log(p.mcap_usd!));
  const [a, b] = ols(design, y);
  const resid = live.map((p) => Math.log(p.mcap_usd!) - (a + b * Math.log(p.tvl_usd)));
  const sd = Math.sqrt(resid.reduce((s, r) => s + r * r, 0) / Math.max(1, resid.length - 2));
  return { kind: 'base', intercept: a, slope: b, n: live.length, residSd: sd };
}

export function predictCurve(c: SizeCurve, p: Proto): number {
  if (c.kind === 'two-segment' && c.segHi && c.segLo) {
    const seg = p.tvl_usd >= 1e9 ? c.segHi : c.segLo;
    return Math.exp(seg.intercept + seg.slope * Math.log(p.tvl_usd));
  }
  return Math.exp(c.intercept + c.slope * Math.log(p.tvl_usd));
}

export function fitTwoSegment(live: Proto[]): SizeCurve | null {
  const hi = live.filter((p) => p.tvl_usd >= 1e9);
  const lo = live.filter((p) => p.tvl_usd < 1e9);
  if (hi.length < 3 || lo.length < 3) return null;
  const fit = (xs: Proto[]): { intercept: number; slope: number } => {
    const [a, b] = ols(
      xs.map((p) => [1, Math.log(p.tvl_usd)]),
      xs.map((p) => Math.log(p.mcap_usd!)),
    );
    return { intercept: a, slope: b };
  };
  const h = fit(hi);
  const l = fit(lo);
  const resid = live.map((p) => {
    const seg = p.tvl_usd >= 1e9 ? h : l;
    return Math.log(p.mcap_usd!) - (seg.intercept + seg.slope * Math.log(p.tvl_usd));
  });
  const sd = Math.sqrt(resid.reduce((s, r) => s + r * r, 0) / Math.max(1, resid.length - 4));
  return {
    kind: 'two-segment', intercept: h.intercept, slope: h.slope,
    segHi: { ...h, n: hi.length }, segLo: { ...l, n: lo.length },
    n: live.length, residSd: sd,
  };
}

/** Median miss = exp(median |log(actual/predicted)|). */
export function medianMiss(items: Proto[], predict: (p: Proto) => number): number {
  const errs = items.map((p) => Math.abs(Math.log(p.mcap_usd! / predict(p))));
  return Math.exp(median(errs));
}

/** Split by listed date: protocols with no listed date cannot be placed in a half, so they sit out. Older half trains, newer half tests. */
export function splitByListed<T extends Proto>(items: T[], asOf: string): { train: T[]; test: T[] } {
  const dated = items.filter((p) => p.listed_at !== null);
  const sorted = [...dated].sort((a, b) => {
    const da = a.listed_at!;
    const db = b.listed_at!;
    return da === db ? (a.slug < b.slug ? -1 : 1) : da < db ? -1 : 1;
  });
  const half = Math.floor(sorted.length / 2);
  return { train: sorted.slice(0, half), test: sorted.slice(half) };
}

export function looMiss(items: Proto[], fit: (train: Proto[]) => (p: Proto) => number): number {
  const errs: number[] = [];
  for (let i = 0; i < items.length; i++) {
    const train = items.filter((_, j) => j !== i);
    const predict = fit(train);
    errs.push(Math.abs(Math.log(items[i]!.mcap_usd! / predict(items[i]!))));
  }
  return Math.exp(median(errs));
}

export function walkMiss(items: Proto[], asOf: string, fit: (train: Proto[]) => (p: Proto) => number): number {
  const { train, test } = splitByListed(items, asOf);
  const predict = fit(train);
  return medianMiss(test, predict);
}

/** Flat baseline: median mcap/TVL. */
export function flatPredictor(train: Proto[]): (p: Proto) => number {
  const ratio = median(train.map((p) => p.mcap_usd! / p.tvl_usd));
  return (p: Proto) => p.tvl_usd * ratio;
}

// ---------------------------------------------------------------- size-curve terms

export type TermName = 'age' | 'chains' | 'growth' | 'category';

export function termValue(
  name: TermName,
  p: Proto,
  asOf: string,
  catMedians?: Map<string, number>,
): number {
  if (name === 'age') {
    const age = ageDays(p, asOf);
    return Math.log(Math.max(age ?? 365, 1) / 365);
  }
  if (name === 'chains') return Math.log(Math.max(p.chains.length, 1));
  if (name === 'growth') return clamp(p.change_7d ?? 0, -25, 25) / 100;
  // category: shrunk median residual of the category, from the training set only.
  if (!catMedians || p.category === null) return 0;
  return catMedians.get(p.category) ?? 0;
}

/** Shrunk median residuals per category, from a training set's base-curve residuals. */
export function categoryMedians(train: Proto[], base: SizeCurve): Map<string, number> {
  const byCat = new Map<string, number[]>();
  for (const p of train) {
    if (p.category === null) continue;
    const r = Math.log(p.mcap_usd!) - Math.log(predictCurve(base, p));
    const arr = byCat.get(p.category) ?? [];
    arr.push(r);
    byCat.set(p.category, arr);
  }
  const out = new Map<string, number>();
  for (const [cat, rs] of byCat) {
    const shrunk = median(rs) * (rs.length / (rs.length + 6));
    out.set(cat, clamp(shrunk, -0.8, 0.8));
  }
  return out;
}

export interface TermTest {
  name: string;
  loo: number;
  walk: number;
  baseLoo: number;
  baseWalk: number;
  coef: number;
  kept: boolean;
}

/** Fit a base curve + one extra term on a training set; returns a predictor. */
export function fitTermModel(train: Proto[], asOf: string, term: TermName): (p: Proto) => number {
  const [a, b, c] = fitTermCoefs(train, asOf, term);
  const base = fitBaseCurve(train);
  const medians = term === 'category' ? categoryMedians(train, base) : undefined;
  return (p: Proto) => Math.exp(a + b * Math.log(p.tvl_usd) + c * termValue(term, p, asOf, medians));
}

/** The OLS coefficients [intercept, log-TVL slope, term coefficient] of a term model. */
export function fitTermCoefs(train: Proto[], asOf: string, term: TermName): [number, number, number] {
  const base = fitBaseCurve(train);
  const medians = term === 'category' ? categoryMedians(train, base) : undefined;
  const design = train.map((p) => [1, Math.log(p.tvl_usd), termValue(term, p, asOf, medians)]);
  const y = train.map((p) => Math.log(p.mcap_usd!));
  const [a, b, c] = ols(design, y);
  return [a, b, c];
}

export function testTerm(live: Proto[], asOf: string, term: TermName, baseLoo: number, baseWalk: number): TermTest {
  const loo = looMiss(live, (train) => fitTermModel(train, asOf, term));
  const walk = walkMiss(live, asOf, (train) => fitTermModel(train, asOf, term));
  const kept = loo <= baseLoo * 0.99 && walk <= baseWalk * 0.99;
  const coef = fitTermCoefs(live, asOf, term)[2];
  return { name: term, loo, walk, baseLoo, baseWalk, coef, kept };
}

/** Negative control: another protocol's growth, shuffled with seed 42; LOO only. */
export function shuffledGrowthLoo(live: Proto[], asOf: string): number {
  const rng = mulberry32(42);
  const growths = live.map((p) => clamp(p.change_7d ?? 0, -25, 25) / 100);
  const shuffled = [...growths];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j]!, shuffled[i]!];
  }
  const bySlug = new Map(live.map((p, i) => [p.slug, shuffled[i]!]));
  const fit = (train: Proto[]): ((p: Proto) => number) => {
    const base = fitBaseCurve(train);
    const design = train.map((p) => [1, Math.log(p.tvl_usd), bySlug.get(p.slug)!]);
    const y = train.map((p) => Math.log(p.mcap_usd!));
    const [a, b, c] = ols(design, y);
    return (p: Proto) => Math.exp(a + b * Math.log(p.tvl_usd) + c * bySlug.get(p.slug)!);
  };
  return looMiss(live, fit);
}

// ---------------------------------------------------------------- odds model

export interface OddsFit {
  kept: string[];
  intercept: number;
  coefs: Record<string, number>;
  baseRate: number;
  peers: number;
  tokenPeers: number;
  cvBrier: number;
  baseCvBrier: number;
  walkBrier: number;
  baseWalkBrier: number;
  walk2024Brier: number;
  baseWalk2024Brier: number;
  growthClip: number;
  clip25: { cv: number; walk: number };
  clip15: { cv: number; walk: number };
}

export interface OddsCandidate {
  set: string[];
  cv: number;
  walk: number;
  walk2024: number;
  baseCv: number;
  baseWalk: number;
  baseWalk2024: number;
  beatsBoth: boolean;
  selected: boolean;
}

const ODDS_SETS: string[][] = [
  ['age'],
  ['age', 'growth'],
  ['age', 'tvl'],
  ['age', 'tvl', 'growth'],
  ['age', 'category'],
  ['age', 'tvl', 'category', 'growth'],
];

export interface OddsContext {
  baseRate: number;
  shares: Map<string, number>;
}

/** Category token shares shrunk toward the base rate (prior 8). A peer counts as a token peer when it records a market cap (mcap_usd !== null). */
export function oddsContext(peers: Proto[]): OddsContext {
  const tokenPeers = peers.filter(hasTokenRecord).length;
  const baseRate = tokenPeers / peers.length;
  const byCat = new Map<string, { n: number; t: number }>();
  for (const p of peers) {
    const key = p.category ?? '__none__';
    const e = byCat.get(key) ?? { n: 0, t: 0 };
    e.n++;
    if (hasTokenRecord(p)) e.t++;
    byCat.set(key, e);
  }
  const shares = new Map<string, number>();
  for (const [cat, e] of byCat) shares.set(cat, (e.t + 8 * baseRate) / (e.n + 8));
  return { baseRate, shares };
}

export function oddsFeatures(
  p: Proto,
  asOf: string,
  ctx: OddsContext,
  growthClip: number,
): Record<string, number> {
  const age = ageDays(p, asOf);
  const share = ctx.shares.get(p.category ?? '__none__') ?? ctx.baseRate;
  return {
    age: Math.log(Math.max(age ?? 365, 1) / 365),
    tvl: Math.log(p.tvl_usd) - Math.log(1e8),
    category: logit(share) - logit(ctx.baseRate),
    growth: clamp(p.change_7d ?? 0, -growthClip, growthClip) / 100,
  };
}

/** Logistic regression by full-batch gradient descent: 800 iters, lr 0.5, L2 0.01 on every coefficient, intercept included. */
export function fitLogistic(
  rows: { x: number[]; y: number }[],
  iters = 800,
  lr = 0.5,
  l2 = 0.01,
): number[] {
  const k = rows[0]!.x.length;
  const beta = new Array<number>(k).fill(0);
  const n = rows.length;
  for (let it = 0; it < iters; it++) {
    const grad = new Array<number>(k).fill(0);
    for (const r of rows) {
      const z = r.x.reduce((s, v, i) => s + v * beta[i]!, 0);
      const d = sigmoid(z) - r.y;
      for (let i = 0; i < k; i++) grad[i]! += d * r.x[i]!;
    }
    for (let i = 0; i < k; i++) {
      beta[i]! -= lr * (grad[i]! / n + l2 * beta[i]!);
    }
  }
  return beta;
}

export function brier(rows: { x: number[]; y: number }[], beta: number[]): number {
  let s = 0;
  for (const r of rows) {
    const z = r.x.reduce((acc, v, i) => acc + v * beta[i]!, 0);
    const p = sigmoid(z);
    s += (r.y - p) * (r.y - p);
  }
  return s / rows.length;
}

function oddsRows(
  peers: Proto[],
  asOf: string,
  ctx: OddsContext,
  set: string[],
  growthClip: number,
): { x: number[]; y: number }[] {
  return peers.map((p) => {
    const f = oddsFeatures(p, asOf, ctx, growthClip);
    return { x: [1, ...set.map((k) => f[k]!)], y: hasTokenRecord(p) ? 1 : 0 };
  });
}

function baseBrier(ys: number[], p: number): number {
  return mean(ys.map((y) => (y - p) * (y - p)));
}

export function fitOdds(peers: Proto[], asOf: string): { fit: OddsFit; candidates: OddsCandidate[] } {
  const sorted = [...peers].sort((a, b) => (a.slug < b.slug ? -1 : 1));
  const ctx = oddsContext(sorted);
  const ys = sorted.map((p) => (hasTokenRecord(p) ? 1 : 0));
  const baseCv = baseBrier(ys, ctx.baseRate);

  // 10-fold CV (fold = index % 10; category shares refit per fold).
  const cvBrierFor = (set: string[], growthClip: number): number => {
    let s = 0;
    for (let fold = 0; fold < 10; fold++) {
      const test = sorted.filter((_, i) => i % 10 === fold);
      const train = sorted.filter((_, i) => i % 10 !== fold);
      const trainCtx = oddsContext(train);
      const beta = fitLogistic(oddsRows(train, asOf, trainCtx, set, growthClip));
      s += brier(oddsRows(test, asOf, trainCtx, set, growthClip), beta) * test.length;
    }
    return s / sorted.length;
  };

  // Walk-forward: older half trains, newer half tests. The baseline constant is the training half's own base rate: a walk-forward baseline only knows the past.
  const walkBrierFor = (set: string[], growthClip: number): { walk: number; base: number } => {
    const { train, test } = splitByListed(sorted, asOf);
    const trainCtx = oddsContext(train);
    const beta = fitLogistic(oddsRows(train, asOf, trainCtx, set, growthClip));
    const rows = oddsRows(test, asOf, trainCtx, set, growthClip);
    return { walk: brier(rows, beta), base: baseBrier(rows.map((r) => r.y), trainCtx.baseRate) };
  };

  // Walk-2024: listed before 2024-06-01 trains, the rest tests (undated sit out).
  const walk2024For = (set: string[], growthClip: number): { walk: number; base: number } => {
    const train = sorted.filter((p) => p.listed_at !== null && p.listed_at < '2024-06-01');
    const test = sorted.filter((p) => p.listed_at !== null && p.listed_at >= '2024-06-01');
    const trainCtx = oddsContext(train);
    const beta = fitLogistic(oddsRows(train, asOf, trainCtx, set, growthClip));
    const rows = oddsRows(test, asOf, trainCtx, set, growthClip);
    return { walk: brier(rows, beta), base: baseBrier(rows.map((r) => r.y), trainCtx.baseRate) };
  };

  const candidates: OddsCandidate[] = ODDS_SETS.map((set) => {
    const cv = cvBrierFor(set, 25);
    const { walk, base } = walkBrierFor(set, 25);
    const w24 = walk2024For(set, 25);
    const beatsBoth = cv < baseCv && walk < base;
    return { set, cv, walk, walk2024: w24.walk, baseCv, baseWalk: base, baseWalk2024: w24.base, beatsBoth, selected: false };
  });
  const eligible = candidates.filter((c) => c.beatsBoth);
  eligible.sort((a, b) => a.cv - b.cv);
  const chosen = eligible[0] ?? { set: ['age'], cv: NaN, walk: NaN, walk2024: NaN, baseCv, baseWalk: NaN, baseWalk2024: NaN, beatsBoth: false, selected: false };
  for (const c of candidates) c.selected = c.set.join(',') === chosen.set.join(',');

  // Growth-clip variant on the chosen set: ±15% vs ±25%.
  const clip25 = { cv: cvBrierFor(chosen.set, 25), walk: walkBrierFor(chosen.set, 25).walk };
  const clip15 = { cv: cvBrierFor(chosen.set, 15), walk: walkBrierFor(chosen.set, 15).walk };
  const growthClip = chosen.set.includes('growth') && clip15.cv < clip25.cv && clip15.walk < clip25.walk ? 15 : 25;

  // Final fit on all peers.
  const beta = fitLogistic(oddsRows(sorted, asOf, ctx, chosen.set, growthClip));
  const coefs: Record<string, number> = {};
  for (const k of ['age', 'tvl', 'category', 'growth']) coefs[k] = 0;
  chosen.set.forEach((k, i) => {
    coefs[k] = beta[i + 1]!;
  });
  const w2024 = walk2024For(chosen.set, growthClip);
  const tokenPeers = sorted.filter(hasTokenRecord).length;
  return {
    fit: {
      kept: chosen.set,
      intercept: beta[0]!,
      coefs,
      baseRate: ctx.baseRate,
      peers: sorted.length,
      tokenPeers,
      cvBrier: growthClip === 25 ? clip25.cv : clip15.cv,
      baseCvBrier: baseCv,
      walkBrier: growthClip === 25 ? clip25.walk : clip15.walk,
      baseWalkBrier: walkBrierFor(chosen.set, growthClip).base,
      walk2024Brier: w2024.walk,
      baseWalk2024Brier: w2024.base,
      growthClip,
      clip25,
      clip15,
    },
    candidates,
  };
}

export function launchOdds(p: Proto, asOf: string, ctx: OddsContext, fit: OddsFit): number {
  const f = oddsFeatures(p, asOf, ctx, fit.growthClip);
  const z =
    fit.intercept +
    (fit.coefs.age ?? 0) * f.age +
    (fit.coefs.tvl ?? 0) * f.tvl +
    (fit.coefs.category ?? 0) * f.category +
    (fit.coefs.growth ?? 0) * f.growth;
  return sigmoid(clamp(z, -30, 30));
}

// ---------------------------------------------------------------- range

export interface RangeStats {
  p10: number;
  p25: number;
  p75: number;
  p90: number;
  inP25P75: number;
  inP10P90: number;
}

export function rangeStats(looResiduals: number[]): RangeStats {
  const p10 = quantile(looResiduals, 0.1);
  const p25 = quantile(looResiduals, 0.25);
  const p75 = quantile(looResiduals, 0.75);
  const p90 = quantile(looResiduals, 0.9);
  const inP25P75 = looResiduals.filter((r) => r >= p25 && r <= p75).length / looResiduals.length;
  const inP10P90 = looResiduals.filter((r) => r >= p10 && r <= p90).length / looResiduals.length;
  return { p10, p25, p75, p90, inP25P75, inP10P90 };
}

/** LOO log-residuals of the base curve, one per live protocol. */
export function looResiduals(live: Proto[]): number[] {
  const out: number[] = [];
  for (let i = 0; i < live.length; i++) {
    const train = live.filter((_, j) => j !== i);
    const base = fitBaseCurve(train);
    out.push(Math.log(live[i]!.mcap_usd!) - Math.log(predictCurve(base, live[i]!)));
  }
  return out;
}

// ---------------------------------------------------------------- ledger

export const BRIDGE_CATS = new Set(['Bridge', 'Canonical Bridge', 'Cross Chain Bridge']);
export const STAKED_CATS = new Set(['Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'Stablecoin Wrapper']);

export interface LedgerRow {
  label: string;
  count: number;
}

export function buildLedger(snap: Snapshot, boardSlugs: Set<string>): LedgerRow[] {
  const watch = new Set(snap.watchlist);
  const counts = new Map<string, number>();
  const bump = (label: string): void => counts.set(label, (counts.get(label) ?? 0) + 1);
  for (const p of snap.protocols) {
    if (watch.has(p.slug)) bump('Ranked — watchlist');
    else if (boardSlugs.has(p.slug)) bump('Ranked — early');
    else if (isLiveToken(p)) bump('Token trades');
    else if (p.gecko_id !== null || p.symbol !== null) bump('Token recorded, no cap');
    else if (p.category !== null && BRIDGE_CATS.has(p.category)) bump('Bridge');
    else if (p.category !== null && STAKED_CATS.has(p.category)) bump('Staked');
    else if (p.category === 'CEX') bump('Exchange');
    else if (hasVersionedName(p)) bump('Versioned');
    else if (hasWrappedWord(p) || hasExchangePrefix(p)) bump('Wrapped / exchange product');
    else bump('Unclassified');
  }
  const order = [
    'Ranked — watchlist', 'Ranked — early', 'Token trades', 'Token recorded, no cap',
    'Bridge', 'Staked', 'Exchange', 'Versioned', 'Wrapped / exchange product', 'Unclassified',
  ];
  return order.map((label) => ({ label, count: counts.get(label) ?? 0 }));
}
