// Token Radar radar-4 — entry point (Node 22, standard library only, no network).
// Reads the sealed snapshot, fits the radar from its own figures, writes the
// board, the dashboard data, the dashboard, the screenshots and the dossier.

import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-board.ts';
import { buildRadar, validateBoard, type BoardRow } from './lib/board.ts';
import { evidenceHtml } from './lib/evidence.ts';
import type { Snapshot } from './lib/model.ts';

const repoRoot = dirname(fileURLToPath(import.meta.url));

function parseArgs(argv: string[]): { input: string; output: string } {
  let input = '/input';
  let output = '/output';
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--input' && argv[i + 1]) input = argv[++i]!;
    else if (argv[i] === '--output' && argv[i + 1]) output = argv[++i]!;
    else if (argv[i] === '--help') {
      console.log('usage: node main.ts [--input <dir>] [--output <dir>]');
      process.exit(0);
    }
  }
  return { input, output };
}

/** Canonical JSON: object keys in code-unit order, no whitespace (same spelling as the dossier library). */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new TypeError(`canonicalJson: ${value} is not finite`);
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map((v) => canonicalJson(v)).join(',')}]`;
  if (typeof value === 'object') {
    const o = value as Record<string, unknown>;
    return `{${Object.keys(o)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`)
      .join(',')}}`;
  }
  throw new TypeError(`canonicalJson: a ${typeof value} has no JSON form`);
}

const sha256Hex = (s: string): string => createHash('sha256').update(s, 'utf8').digest('hex');

function main(): void {
  const { input, output } = parseArgs(process.argv.slice(2));
  const snap = JSON.parse(readFileSync(join(input, 'snapshot.json'), 'utf8')) as Snapshot;

  const { data, report } = buildRadar(snap, (rows: BoardRow[]) => sha256Hex(canonicalJson(rows)));
  validateBoard(data.rows, snap);
  const ledgerTotal = data.ledger.reduce((s, r) => s + r.count, 0);
  if (ledgerTotal !== snap.protocols.length) throw new Error(`ledger total ${ledgerTotal} != ${snap.protocols.length}`);
  const unclassified = data.ledger.find((r) => r.label === 'Unclassified')?.count ?? 0;
  if (unclassified !== 0) throw new Error(`Unclassified ledger bucket is ${unclassified}, must be 0`);

  // ---- /output layout
  if (existsSync(output)) rmSync(output, { recursive: true, force: true });
  mkdirSync(join(output, 'dashboard'), { recursive: true });
  mkdirSync(join(output, 'screenshots'), { recursive: true });

  // board.json: the ranked board.
  writeFileSync(join(output, 'board.json'), `${JSON.stringify({ rows: data.rows })}\n`, 'utf8');
  // data.js beside the dashboard: the page reads it, the dossier does not carry it.
  writeFileSync(join(output, 'data.js'), `window.RADAR=${JSON.stringify(data)};\n`, 'utf8');

  // dashboard/: index.html with the method & evidence block baked in at runtime.
  const template = readFileSync(join(repoRoot, 'dashboard', 'index.html'), 'utf8');
  if (!template.includes('<!--EVIDENCE-->')) throw new Error('dashboard template lost its <!--EVIDENCE--> placeholder');
  const evidence = evidenceHtml(report, data.rows, data.live);
  writeFileSync(join(output, 'dashboard', 'index.html'), template.replace('<!--EVIDENCE-->', evidence), 'utf8');
  for (const f of ['app.css', 'app.js']) {
    cpSync(join(repoRoot, 'dashboard', f), join(output, 'dashboard', f));
  }

  // screenshots/: copied as they are (3 JPEGs rendered from this dashboard).
  const shots = readdirSync(join(repoRoot, 'screenshots'))
    .filter((n) => !n.startsWith('.'))
    .sort();
  if (shots.length < 3) throw new Error(`need at least 3 screenshots, found ${shots.length}`);
  for (const s of shots) cpSync(join(repoRoot, 'screenshots', s), join(output, 'screenshots', s));

  // dossier.json, exactly as the scorer's library writes it.
  const dossier = buildDossier(output, {
    text_max_bytes: 65536,
    screenshots: { max: 4, max_bytes: 524288 },
    dashboard: { max_files: 400, max_bytes: 4194304 },
  });
  writeFileSync(join(output, 'dossier.json'), dossier);

  // ---- stats (everything measured, nothing claimed)
  const dossierJson = JSON.parse(new TextDecoder('utf-8').decode(dossier)) as { text: string };
  const textBytes = Buffer.byteLength(dossierJson.text, 'utf8');
  const shotSizes = shots.map((s) => {
    const st = readFileSync(join(output, 'screenshots', s));
    return `${s} ${st.length} bytes`;
  });
  const f2 = (x: number): string => x.toFixed(2);
  const f3 = (x: number): string => x.toFixed(3);
  console.log(`protocols ${report.protocolCount}  watchlist ${report.watchlistCount}  board rows ${data.rows.length}`);
  console.log(
    `size curve log(mcap)=${report.baseCurve.intercept.toFixed(4)}+${report.baseCurve.slope.toFixed(4)}*log(TVL) n=${report.baseCurve.n} residSD=${f3(report.residSd)}`,
  );
  console.log(
    `size LOO x${f2(report.baseLoo)} walk x${f2(report.baseWalk)} | flat LOO x${f2(report.flatLoo)} walk x${f2(report.flatWalk)}`,
  );
  console.log(
    `two-segment LOO x${f2(report.twoSeg.loo)} walk x${f2(report.twoSeg.walk)} kept=${report.twoSeg.kept}`,
  );
  for (const t of report.termTests) {
    console.log(`term +${t.name}: LOO x${f2(t.loo)} walk x${f2(t.walk)} kept=${t.kept}`);
  }
  console.log(`negative control shuffled growth LOO x${f2(report.shuffledLoo)} (base x${f2(report.baseLoo)})`);
  console.log(
    `odds kept [${report.odds.kept.join(',')}] intercept=${f3(report.odds.intercept)} ` +
      `age=${f3(report.odds.coefs.age ?? 0)} growth=${f3(report.odds.coefs.growth ?? 0)} ` +
      `tvl=${f3(report.odds.coefs.tvl ?? 0)} category=${f3(report.odds.coefs.category ?? 0)} ` +
      `baseRate=${(report.odds.baseRate * 100).toFixed(2)}% peers=${report.odds.peers} tokenPeers=${report.odds.tokenPeers} clip=±${report.odds.growthClip}%`,
  );
  console.log(
    `odds Brier CV ${f3(report.odds.cvBrier)} vs base ${f3(report.odds.baseCvBrier)} | walk ${f3(report.odds.walkBrier)} vs base ${f3(report.odds.baseWalkBrier)} | walk2024 ${f3(report.odds.walk2024Brier)} vs base ${f3(report.odds.baseWalk2024Brier)}`,
  );
  console.log(
    `range P10 ${report.range.p10.toFixed(3)} P25 ${report.range.p25.toFixed(3)} P75 ${report.range.p75.toFixed(3)} P90 ${report.range.p90.toFixed(3)} | in50 ${(report.range.inP25P75 * 100).toFixed(1)}% in80 ${(report.range.inP10P90 * 100).toFixed(1)}%`,
  );
  console.log(
    `verdicts FARM ${report.verdictCounts.FARM} MARGINAL ${report.verdictCounts.MARGINAL} SKIP ${report.verdictCounts.SKIP}`,
  );
  console.log(
    `rank1 ${report.rank1.slug} (${report.rank1.name}) implied $${report.rank1.implied.toLocaleString('en-US')} odds ${(report.rank1.odds * 100).toFixed(1)}% launch $${report.rank1.launch.toLocaleString('en-US')}`,
  );
  console.log(`ledger: ${report.ledger.map((r) => `${r.label} ${r.count}`).join(' | ')}`);
  console.log(`dossier text ${textBytes} bytes (cap 65536) | dossier total ${dossier.length} bytes (cap 1572864)`);
  console.log(`screenshots: ${shotSizes.join(' | ')}`);
  console.log(`wrote ${output}`);
}

main();