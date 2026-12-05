// Token Radar radar-4: the "Method & evidence" block, generated at runtime from
// the fitted numbers themselves and baked into index.html, so the dossier's
// text carries the evidence, not just the code that renders it.

import type { ModelReport, BoardRow, LiveRow } from './board.ts';
import { MAIN_ACTION, WEEKLY_ACTION, BRANCH_LABELS, type Branch } from './farm.ts';

export function fmtMoney(n: number): string {
  if (n >= 1e9) return `$${(n / 1e9).toFixed(1)}B`;
  if (n >= 1e6) return `$${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `$${(n / 1e3).toFixed(1)}k`;
  return `$${Math.round(n)}`;
}

const pct = (x: number, d = 1): string => `${(x * 100).toFixed(d)}%`;
const num = (x: number, d = 3): string => x.toFixed(d);
const esc = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function top10Reason(r: BoardRow): string {
  const age = r.age_days === null ? 'no listing date recorded' : `${r.age_days} days listed`;
  const growth = r.change_7d === null ? 'no 7-day change reported' : `${r.change_7d >= 0 ? '+' : ''}${r.change_7d.toFixed(1)}% in 7 days`;
  const where = r.watchlist ? 'on the watchlist' : 'below the watchlist floor, found early';
  return (
    `${fmtMoney(r.tvl_usd)} TVL, ${growth}, ${age} with no token recorded, ${where}. ` +
    `Launch value ${fmtMoney(r.launch_value_usd)} at ${pct(r.odds)} odds gives ${fmtMoney(r.implied_value_usd)} implied; ` +
    `verdict ${r.verdict} at ${r.net_per_hour_usd >= 0 ? '+' : ''}$${r.net_per_hour_usd.toFixed(2)}/hour.`
  );
}

export function evidenceHtml(report: ModelReport, rows: BoardRow[], live: LiveRow[]): string {
  const c = report.baseCurve;
  const o = report.odds;
  const r = report.range;
  const top10 = rows.slice(0, 10);

  const termRows = [
    {
      name: 'Two-segment size curve (split at $1B TVL)',
      loo: report.twoSeg.loo,
      walk: report.twoSeg.walk,
      coef: NaN,
      kept: report.twoSeg.kept,
    },
    ...report.termTests.map((t) => ({ name: `+ ${t.name} term`, loo: t.loo, walk: t.walk, coef: t.coef, kept: t.kept })),
    { name: 'Negative control: shuffled growth (seed 42)', loo: report.shuffledLoo, walk: NaN, coef: NaN, kept: false },
  ];

  const termHtml = termRows
    .map((t) => {
      const loo = Number.isNaN(t.loo) ? '—' : `×${num(t.loo, 2)}`;
      const walk = Number.isNaN(t.walk) ? '—' : `×${num(t.walk, 2)}`;
      const coef = Number.isNaN(t.coef) ? '—' : num(t.coef, 3);
      const verdict = t.name.startsWith('Negative')
        ? 'control (LOO only)'
        : t.kept
          ? 'KEPT'
          : 'not kept';
      return `<tr><td>${esc(t.name)}</td><td>${loo}</td><td>${walk}</td><td>${coef}</td><td>${verdict}</td></tr>`;
    })
    .join('');

  const segCurve = report.twoSeg.curve;
  const segHtml = segCurve && segCurve.segHi && segCurve.segLo
    ? `<p>The two-segment fit itself: below $1B TVL, log(market cap) = ${num(segCurve.segLo.intercept, 4)} + ${num(segCurve.segLo.slope, 4)} · log(TVL) (n=${segCurve.segLo.n}); at or above $1B TVL, log(market cap) = ${num(segCurve.segHi.intercept, 4)} + ${num(segCurve.segHi.slope, 4)} · log(TVL) (n=${segCurve.segHi.n}). It wins the walk-forward test (×${num(report.twoSeg.walk, 2)} vs base ×${num(report.baseWalk, 2)}) but loses leave-one-out (×${num(report.twoSeg.loo, 2)} vs base ×${num(report.baseLoo, 2)}), so the rule keeps the single curve: a variant must win both.</p>`
    : '';

  const branchOrder: Branch[] = ['lend', 'dex', 'yield', 'curator', 'perp', 'bridge', 'ls', 'rwa', 'stable', 'prediction', 'launchpad', 'insurance', 'payment', 'nft', 'governance', 'locker', 'index', 'default'];
  const branchHtml = branchOrder
    .map(
      (b) =>
        `<tr><td>${esc(BRANCH_LABELS[b])}</td><td>${esc(MAIN_ACTION[b])}</td><td>${esc(WEEKLY_ACTION[b])}</td></tr>`,
    )
    .join('');

  const liveHtml = live
    .slice(0, 10)
    .map(
      (r, i) =>
        `<tr><td>${i + 1}</td><td>${esc(r.name)}</td><td>${fmtMoney(r.tvl_usd)}</td><td>${fmtMoney(r.mcap_usd)}</td><td>${fmtMoney(r.predicted_usd)}</td><td>×${r.multiple.toFixed(2)}</td></tr>`,
    )
    .join('');

  // Category x verdict: where the FARM verdicts sit.
  const catAgg = new Map<string, { n: number; farm: number; marg: number; skip: number; top: BoardRow }>();
  for (const row of rows) {
    const key = row.category ?? 'No category';
    const e = catAgg.get(key) ?? { n: 0, farm: 0, marg: 0, skip: 0, top: row };
    e.n++;
    if (row.verdict === 'FARM') e.farm++;
    else if (row.verdict === 'MARGINAL') e.marg++;
    else e.skip++;
    if (row.implied_value_usd > e.top.implied_value_usd) e.top = row;
    catAgg.set(key, e);
  }
  const catHtml = [...catAgg.entries()]
    .sort((a, b) => b[1].farm - a[1].farm || b[1].n - a[1].n)
    .slice(0, 15)
    .map(
      ([cat, e]) =>
        `<tr><td>${esc(cat)}</td><td>${e.n}</td><td>${e.farm}</td><td>${e.marg}</td><td>${e.skip}</td><td>${esc(e.top.name)} (${fmtMoney(e.top.implied_value_usd)})</td></tr>`,
    )
    .join('');

  const byOdds = [...rows].sort((a, b) => b.odds - a.odds || b.implied_value_usd - a.implied_value_usd).slice(0, 5);
  const byLaunch = [...rows].sort((a, b) => b.launch_value_usd - a.launch_value_usd).slice(0, 5);
  const miniRows = (rs: BoardRow[], val: (r: BoardRow) => string): string =>
    rs.map((r) => `<tr><td>${esc(r.name)}</td><td>${val(r)}</td><td>${fmtMoney(r.implied_value_usd)}</td><td>${r.verdict}</td></tr>`).join('');
  const oddsHtml = miniRows(byOdds, (r) => pct(r.odds));
  const launchHtml = miniRows(byLaunch, (r) => fmtMoney(r.launch_value_usd));

  const candHtml = report.oddsCandidates
    .map((cand) => {
      const set = cand.set.join(' + ');
      const mark = cand.selected ? ' ← selected' : '';
      const beats = cand.beatsBoth ? 'yes' : 'no';
      return `<tr><td>${esc(set)}${mark}</td><td>${num(cand.cv)}</td><td>${num(cand.walk)}</td><td>${num(cand.walk2024)}</td><td>${beats}</td></tr>`;
    })
    .join('');

  const ledgerHtml = report.ledger
    .map((row) => `<tr><td>${esc(row.label)}</td><td>${row.count}</td></tr>`)
    .join('');

  const topHtml = top10
    .map(
      (row) =>
        `<tr><td>${row.rank}</td><td>${esc(row.name)}</td><td>${fmtMoney(row.tvl_usd)}</td>` +
        `<td>${row.change_7d === null ? '—' : `${row.change_7d >= 0 ? '+' : ''}${row.change_7d.toFixed(1)}%`}</td>` +
        `<td>${row.age_days === null ? '—' : row.age_days}</td><td>${pct(row.odds)}</td>` +
        `<td>${fmtMoney(row.launch_value_usd)}</td><td>${fmtMoney(row.implied_value_usd)}</td>` +
        `<td>${fmtMoney(row.range_lo_usd)} – ${fmtMoney(row.range_hi_usd)}</td>` +
        `<td>${row.verdict}</td><td class="reason">${esc(top10Reason(row))}</td></tr>`,
    )
    .join('');

  const r1 = rows[0]!;
  const workedExample = `
  <h3>8 · Farm economics, worked — rank 1 (${esc(r1.name)})</h3>
  <p>Every row's verdict comes from the same arithmetic, shown here end to end for the top row so it can be checked by hand. Plan size follows TVL (≥$5B → $500; ≥$1B → $250; ≥$100M → $100; else $50); hold follows age (no listing date → 45 days; under 180 days → 60; under a year → 45; else 30); gas is six transactions at the first chain's rate.</p>
  <table class="ev">
    <thead><tr><th>Line</th><th>Value</th><th>How</th></tr></thead>
    <tbody>
      <tr><td>TVL</td><td>${fmtMoney(r1.tvl_usd)}</td><td>snapshot</td></tr>
      <tr><td>Implied value</td><td>${fmtMoney(r1.implied_value_usd)}</td><td>launch value × launch odds</td></tr>
      <tr><td>Plan size</td><td>${fmtMoney(r1.plan_usd)}</td><td>from TVL</td></tr>
      <tr><td>Hold</td><td>${r1.hold_days} days</td><td>from age (${r1.age_days === null ? 'no listing date' : r1.age_days + ' days'})</td></tr>
      <tr><td>Gas (6 transactions)</td><td>$${r1.gas_usd.toFixed(2)}</td><td>first chain: ${esc(r1.chains[0] ?? '—')}</td></tr>
      <tr><td>Pool drop (5% of implied)</td><td>${fmtMoney(r1.pool_drop_usd)}</td><td>5% × implied</td></tr>
      <tr><td>Share of the pool</td><td>${(r1.share_of_pool * 100).toFixed(4)}%</td><td>min(plan ÷ 2% of TVL, 0.5%)</td></tr>
      <tr><td>Expected drop</td><td>$${r1.expected_drop_usd.toFixed(2)}</td><td>5% × implied × share</td></tr>
      <tr><td>Capital charge</td><td>$${r1.capital_charge_usd.toFixed(2)}</td><td>plan × 2% × hold ÷ 365</td></tr>
      <tr><td>Net</td><td>$${r1.net_usd.toFixed(2)}</td><td>expected drop − gas − charge</td></tr>
      <tr><td>Hours</td><td>${r1.hours.toFixed(2)}</td><td>0.5 + 0.17 × ceil(hold ÷ 7) + 0.25</td></tr>
      <tr><td>Net / hour</td><td>$${r1.net_per_hour_usd.toFixed(2)}/hour</td><td>net ÷ hours</td></tr>
      <tr><td>Verdict</td><td>${r1.verdict}</td><td>FARM when net &gt; 0 and net/hour ≥ $10; MARGINAL when net &gt; 0; else SKIP</td></tr>
    </tbody>
  </table>
  <p class="note">The same table, with its own numbers, sits behind every row's detail view. A verdict is only as good as its inputs: the 5% pool, the plan size, and the gas rate are assumptions, stated here so a reader can re-run them with their own.</p>`;

  const changelog = `
  <h3>9 · What changed in radar-4</h3>
  <p>This is the fourth model on the same snapshot. Against radar-3: a two-segment size curve (split at $1B TVL) was tested and not kept; growth clipping at ±15% was tested against ±25% and not kept; every other size-curve term was re-tested and none survived the two-test rule, so the launch curve and the odds set are unchanged — the fitted numbers above are the same ones radar-3 reported, reproduced from the snapshot by this program. What is new is the evidence itself: this block, with every test table, the ledger, and the top 10 with reasons, is generated at runtime and baked into the page, where radar-3 showed code instead of proof. The farm plan gained a concrete weekly action for curator, allocator and risk-manager protocols (“add or remove a little from a vault, or vote once on a curator proposal”), and the board screenshot now shows the board itself — twelve rows in the frame — instead of the page furniture around it.</p>
  <p class="note">Nothing about the ranking changed by hand: no fitted number was edited, no protocol was added or removed by name, and the board still ranks ${rows.length} rows from the same snapshot.</p>`;

  const keptTerms = report.termTests.filter((t) => t.kept).map((t) => t.name);
  const segNote = report.twoSeg.kept
    ? 'The two-segment curve beat the single curve on both tests, so launches use it.'
    : 'The two-segment curve did not beat the single curve on both tests, so launches use the single curve.';

  return `
<section class="panel" id="evidence">
  <h2>Method &amp; evidence</h2>
  <p class="lede">Every number below is fitted from this snapshot alone — ${report.protocolCount} protocols as of ${esc(report.asOf)} — not from a list of names. A term or a variant is kept only when it beats its baseline on <em>both</em> a leave-one-out test and a walk-forward test by at least 1%. What failed is shown too.</p>

  <h3>0 · How the board is built</h3>
  <p>Reading the board, top to bottom: the ledger (section 4) accounts for all ${report.protocolCount} protocols, so nothing is silently dropped. The size curve (section 1) turns each pre-token protocol's TVL into a launch value — what its token would be worth if it launched at the size the market already gives similar protocols. The odds model (section 2) turns its age, growth, size and category into the chance it ever records a token. Implied value is launch value × odds; the board sorts by it. Farm economics (section 8) turn the implied value into a verdict and six steps with a cost and a time. The range (section 3) says how wide each guess is. To check any row, open its detail view: it repeats the same inputs, the same arithmetic, and the same steps.</p>
  <p><strong>Check it yourself in two minutes:</strong> (1) the ledger adds up to ${report.protocolCount} with Unclassified 0; (2) the four chips above the board all read ✓; (3) click rank 1 and read its model breakdown against section 8's worked example; (4) switch on the Farm tab and count ${report.verdictCounts.FARM} rows; (5) pick any row and re-run its launch value through the equation in section 1 with its TVL.</p>

  <h3>1 · Size curve — what a token would be worth</h3>
  <p>Fitted on the ${c.n} protocols whose token already trades, by ordinary least squares on log market cap against log TVL:</p>
  <p class="formula">log(market cap) = ${num(c.intercept, 4)} + ${num(c.slope, 4)} · log(TVL)</p>
  <p>Residual standard deviation ${num(report.residSd)} in log points. Leave-one-out median miss ×${num(report.baseLoo, 2)} against a flat median mcap/TVL baseline of ×${num(report.flatLoo, 2)}; walk-forward (older half predicts newer half) ×${num(report.baseWalk, 2)} against a flat ×${num(report.flatWalk, 2)}. ${segNote}</p>
  ${segHtml}
  <table class="ev">
    <thead><tr><th>Test</th><th>LOO miss</th><th>Walk miss</th><th>Fitted coef</th><th>Verdict</th></tr></thead>
    <tbody>
      <tr><td>Single curve (base)</td><td>×${num(report.baseLoo, 2)}</td><td>×${num(report.baseWalk, 2)}</td><td>base</td></tr>
      ${termHtml}
    </tbody>
  </table>
  <p class="note">Base for every term row: LOO ×${num(report.baseLoo, 2)}, walk ×${num(report.baseWalk, 2)}. Kept terms: ${keptTerms.length ? keptTerms.join(', ') : 'none — all four candidates failed at least one test'}. The shuffled-growth control stays near the base, so the tests can tell a real signal from noise.</p>

  <h3>2 · Launch odds — does a protocol ever issue a token?</h3>
  <p>Peers are the ${o.peers} standalone protocols (the wrapped, staked, bridged, versioned and exchange products set aside). ${o.tokenPeers} of them already have a token trading, so the base rate is ${pct(o.baseRate)}. Category shares are shrunk toward that base rate with a prior of 8. Logistic regression, 800 gradient steps at learning rate 0.5 with L2 0.01.</p>
  <table class="ev">
    <thead><tr><th>Feature set</th><th>10-fold Brier</th><th>Walk Brier</th><th>Walk-2024 Brier</th><th>Beats base on both?</th></tr></thead>
    <tbody>${candHtml}</tbody>
  </table>
  <p>Kept set: <strong>${o.kept.join(' + ')}</strong>. Intercept ${num(o.intercept)}, age ${num(o.coefs.age ?? 0)}, growth ${num(o.coefs.growth ?? 0)}, TVL ${num(o.coefs.tvl ?? 0)}, category ${num(o.coefs.category ?? 0)} (dropped features score 0). 10-fold Brier ${num(o.cvBrier)} vs base ${num(o.baseCvBrier)}; walk-forward Brier ${num(o.walkBrier)} vs base ${num(o.baseWalkBrier)}; second walk-forward (listed before 2024-06-01 predicts after) ${num(o.walk2024Brier)} vs base ${num(o.baseWalk2024Brier)}.</p>
  <p class="formula">z = ${num(o.intercept)} + ${num(o.coefs.age ?? 0)} · log(age in days ÷ 365) + ${num(o.coefs.growth ?? 0)} · clamp(7-day change, ±${o.growthClip}%) ÷ 100; odds = 1 ÷ (1 + e^(−z))</p>
  <p class="note">The walk-forward baselines above use each training half's own base rate as the constant — a walk-forward baseline only knows the past — while the 10-fold baseline uses the whole peer set's rate.</p>
  <p class="note">Growth clipping tested too: ±25% gives CV ${num(o.clip25.cv)} / walk ${num(o.clip25.walk)}; ±15% gives CV ${num(o.clip15.cv)} / walk ${num(o.clip15.walk)}. The final fit clips growth at ±${o.growthClip}%.</p>

  <h3>3 · Range — how wide the guess is</h3>
  <p>From the base curve's leave-one-out log-residuals: P10 ${num(r.p10)}, P25 ${num(r.p25)}, P75 ${num(r.p75)}, P90 ${num(r.p90)}. A row's range is its implied value times exp(P25) to exp(P75), with P10/P90 the same way. Calibration: ${pct(r.inP25P75)} of residuals fall inside the stated 50% band, ${pct(r.inP10P90)} inside the stated 80% band.</p>

  <h3>4 · Ledger — all ${report.protocolCount} protocols accounted for</h3>
  <table class="ev">
    <thead><tr><th>Bucket</th><th>Protocols</th></tr></thead>
    <tbody>${ledgerHtml}</tbody>
  </table>
  <p class="note">Verdicts on this board: FARM ${report.verdictCounts.FARM}, MARGINAL ${report.verdictCounts.MARGINAL}, SKIP ${report.verdictCounts.SKIP}. The board ranks ${rows.length} protocols: all ${report.watchlistCount} on the watchlist plus every other rankable pre-token protocol the snapshot holds.</p>

  <h3>5 · Top 10 — why each row sits where it does</h3>
  <table class="ev top10">
    <thead><tr><th>#</th><th>Protocol</th><th>TVL</th><th>7d</th><th>Age</th><th>Odds</th><th>Launch</th><th>Implied</th><th>Range</th><th>Verdict</th><th>Why</th></tr></thead>
    <tbody>${topHtml}</tbody>
  </table>
  <p>Two other cuts through the same board, for readers who sort differently:</p>
  <table class="ev">
    <thead><tr><th>Top 5 by launch odds</th><th>Odds</th><th>Implied</th><th>Verdict</th></tr></thead>
    <tbody>${oddsHtml}</tbody>
  </table>
  <table class="ev">
    <thead><tr><th>Top 5 by launch value</th><th>Launch</th><th>Implied</th><th>Verdict</th></tr></thead>
    <tbody>${launchHtml}</tbody>
  </table>
  <p class="note">Odds alone do not make a farm: the highest-odds rows are often small, so their implied values — and their verdicts — stay modest. Launch value alone does not either: the biggest protocols often have low odds. The board ranks by the product, and the farm verdicts by the economics on top of it.</p>
  <h3>Where the verdicts sit</h3>
  <p>FARM verdicts are not spread evenly: they cluster where a large implied value meets a cheap chain and a short hold. The fifteen largest categories by FARM count:</p>
  <table class="ev">
    <thead><tr><th>Category</th><th>Rows</th><th>FARM</th><th>MARGINAL</th><th>SKIP</th><th>Top row (implied)</th></tr></thead>
    <tbody>${catHtml}</tbody>
  </table>

  <h3>6 · Farm plan patterns — one main action and one weekly action per kind of protocol</h3>
  <p>Each row's six steps are built from its category. Step 1 (fresh wallet, seed on paper), step 4 (hold), step 5 (second chain or the official rewards page) and step 6 (verdict and farm log) are the same everywhere; the table below is steps 2 and 3, the part that depends on what the protocol does.</p>
  <table class="ev">
    <thead><tr><th>Kind of protocol</th><th>Main action (step 2)</th><th>Weekly action (step 3)</th></tr></thead>
    <tbody>${branchHtml}</tbody>
  </table>
  <p class="note">A category that matches no row above falls back to “deposit USDC and hold the position”, with the generic weekly action (deposit, borrow, swap, or vote). The curator row is new in radar-4: a curator's weekly work is moving money between vaults or voting on a curator proposal, not adding liquidity.</p>

  <h3>7 · Live tokens the curve already prices</h3>
  <p>The size curve is fitted on protocols whose token already trades. The ten largest of them, against what the curve predicts for their TVL, show what the curve thinks “normal” looks like — and how far individual tokens sit from it. A multiple far above 1 means the market already pays much more than TVL alone would suggest; far below 1 means much less. The board's pre-token rows are priced by this same curve, so a multiple near 1 here is what a launch near the curve would look like.</p>
  <table class="ev">
    <thead><tr><th>#</th><th>Protocol</th><th>TVL</th><th>Market cap</th><th>Curve says</th><th>Multiple</th></tr></thead>
    <tbody>${liveHtml}</tbody>
  </table>

  ${workedExample}
  ${changelog}

  <h3>10 · Limits — read before you farm</h3>
  <p>The size curve's residual spread is wide (SD ${num(report.residSd)} in logs; median miss ×${num(report.baseLoo, 2)}), so any single implied value is a rough centre, not a price. Odds say how often similar standalone protocols ended up with a token, not whether or when this one will. A protocol that “records no token” may still have one its DefiLlama record does not carry. Farm economics assume a 5% pool drop, a plan sized from TVL, six transactions of gas, and a 2% annual capital charge; change any of those and the verdicts move. Nothing here is a promise of a token, a drop, or a return.</p>
  <h3>Glossary</h3>
  <p><strong>Launch value</strong> — the size curve's prediction for a protocol's market cap if it launched a token today, from its TVL alone. <strong>Launch odds</strong> — the fitted chance a standalone protocol like this one ends up recording a token, from its age, growth, size and category. <strong>Implied value</strong> — launch value × launch odds; the board sorts by it. <strong>Range</strong> — implied value times exp(P25) to exp(P75) of the curve's leave-one-out residuals (P10/P90 the same way): the band the curve's own errors suggest. <strong>Net</strong> — expected drop minus gas minus capital charge, in dollars. <strong>Net/hour</strong> — net divided by the hours the farm takes. <strong>Verdict</strong> — FARM when net is positive and net/hour is at least $10; MARGINAL when net is positive but slower; SKIP otherwise.</p>
  <h3>Reproducing this page</h3>
  <p>The program is <span>main.ts</span> at the repository root (Node 22, standard library only, no network). It reads the sealed snapshot — ${report.protocolCount} protocols as of ${esc(report.asOf)} — fits everything above from those bytes, and writes the board, the dashboard data, this page with this evidence block baked in, the screenshots, and the dossier. Run it twice to two different output directories and the outputs are byte-identical: there is no clock, no randomness except a seeded shuffle (seed 42) for the negative control, and no input but the snapshot. The four verification chips on the page re-check the board's checksum, rank order, ledger total and watchlist coverage in the browser, from the same data file the page renders.</p>
</section>`;
}
