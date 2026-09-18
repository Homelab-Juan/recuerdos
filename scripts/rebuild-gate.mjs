// Per-batch regression gate for the frontend rebuild (01-foundation.md §5).
//
// Usage:
//   node scripts/rebuild-gate.mjs <batch> [--axe] [--capture]
//
//   <batch>      Batch directory under docs/tasks/frontend-rebuild/
//                (e.g. `foundation` → baseline at
//                docs/tasks/frontend-rebuild/foundation/baseline.txt).
//   --axe        Additionally sweep the 7 gate routes × modern + modern-dark
//                via scripts/axe-check.mjs; fail on any violation.
//   --capture    Replace the batch baseline with the failing test files from
//                this run (use only after a verified, intentional change to
//                the known-failure set).
//
// Runs, in order: `npx tsc --noEmit`, `npm run lint`, `npx vitest run`
// (JSON reporter). The set of failing test files is diffed against the batch
// baseline: any NEW failing file fails the gate; failures already in the
// baseline are tolerated. Exit 0 only when every check passes.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const GATE_ROUTES = ['/', '/finance', '/workouts', '/health', '/settings/user', '/finance/budget', '/finance/recurrentes'];
const GATE_THEMES = ['modern', 'modern-dark'];

function usage(message) {
  if (message) console.error(`[gate] ${message}\n`);
  console.error('Usage: node scripts/rebuild-gate.mjs <batch> [--axe] [--capture]');
}

const argv = process.argv.slice(2);
const batch = argv[0];
const options = { axe: argv.includes('--axe'), capture: argv.includes('--capture') };
if (!batch || batch.startsWith('--')) {
  usage('A batch name is required (e.g. `foundation`).');
  process.exit(2);
}

const baselinePath = path.join('docs', 'tasks', 'frontend-rebuild', batch, 'baseline.txt');
if (!options.capture && !fs.existsSync(baselinePath)) {
  console.error(`[gate] no baseline at ${baselinePath} — capture one first: node scripts/rebuild-gate.mjs ${batch} --capture`);
  process.exit(2);
}

function run(cmd, args, label) {
  console.error(`[gate] ${label} ...`);
  const result = spawnSync(cmd, args, { stdio: ['ignore', 'inherit', 'inherit'] });
  const ok = result.status === 0;
  console.error(`[gate] ${label}: ${ok ? 'PASS' : `FAIL (exit ${result.status})`}`);
  return ok;
}

function runVitestJson() {
  console.error('[gate] vitest run (json reporter) ...');
  const result = spawnSync('npx', ['vitest', 'run', '--reporter=json'], {
    stdio: ['ignore', 'pipe', 'inherit'],
    encoding: 'utf8',
  });
  // The JSON reporter streams one JSON object per line; the final line is the
  // complete result with jest-shaped `testResults` (absolute file names).
  const lines = result.stdout.split('\n').filter((line) => line.trim().startsWith('{'));
  const last = lines.length > 0 ? JSON.parse(lines[lines.length - 1]) : null;
  if (!last) {
    console.error('[gate] vitest: could not parse the JSON reporter output');
    return { ok: false, failedFiles: [], summary: 'unparsable output' };
  }
  const failedFiles = [...new Set(
    last.testResults
      .filter((suite) => suite.assertionResults?.some((a) => a.status === 'failed'))
      .map((suite) => path.relative(process.cwd(), suite.name)),
  )].sort();
  const summary = `${last.numFailedTests} failed / ${last.numPassedTests} passed (${last.numTotalTests} total), ${failedFiles.length} failing file(s)`;
  console.error(`[gate] vitest: ${summary}`);
  // 0 = all pass, 1 = some tests failed (expected: the baseline carries known
  // failures), anything else = a vitest crash, which must fail the gate.
  return { ok: result.status === 0 || result.status === 1, failedFiles, summary };
}

function readBaseline() {
  return new Set(
    fs.readFileSync(baselinePath, 'utf8')
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.length > 0 && !line.startsWith('#')),
  );
}

let exitCode = 0;
const report = [];

const tscOk = run('npx', ['tsc', '--noEmit'], 'tsc --noEmit');
if (!tscOk) exitCode = 1;
report.push(`tsc: ${tscOk ? 'PASS' : 'FAIL'}`);

const lintOk = run('npm', ['run', 'lint'], 'lint');
if (!lintOk) exitCode = 1;
report.push(`lint: ${lintOk ? 'PASS' : 'FAIL'}`);

const vitest = runVitestJson();
if (!vitest.ok) exitCode = 1;

const baseline = options.capture ? null : readBaseline();
let newFailures = [];
if (baseline) {
  newFailures = vitest.failedFiles.filter((file) => !baseline.has(file));
  if (newFailures.length > 0) {
    exitCode = 1;
    console.error(`[gate] NEW failing file(s) not in baseline:\n  ${newFailures.join('\n  ')}`);
  }
  const goneFailures = [...baseline].filter((file) => !vitest.failedFiles.includes(file));
  if (goneFailures.length > 0) {
    console.error(`[gate] note: baseline file(s) now passing (baseline can be tightened):\n  ${goneFailures.join('\n  ')}`);
  }
}
report.push(`vitest: ${vitest.summary}${newFailures.length > 0 ? ' — NEW FAILURES' : ''}`);

if (options.capture) {
  const content = [...vitest.failedFiles].map((file) => file).join('\n') + (vitest.failedFiles.length > 0 ? '\n' : '');
  fs.mkdirSync(path.dirname(baselinePath), { recursive: true });
  fs.writeFileSync(baselinePath, content);
  console.error(`[gate] baseline captured to ${baselinePath} (${vitest.failedFiles.length} file(s))`);
  report.push(`baseline: captured ${vitest.failedFiles.length} failing file(s)`);
} else if (baseline) {
  report.push(`baseline: ${vitest.failedFiles.length} failing file(s) in baseline, ${newFailures.length} new`);
}

if (options.axe) {
  console.error(`[gate] axe sweep: ${GATE_ROUTES.length} routes × ${GATE_THEMES.length} themes = ${GATE_ROUTES.length * GATE_THEMES.length} runs`);
  for (const route of GATE_ROUTES) {
    for (const theme of GATE_THEMES) {
      const ok = run('node', ['scripts/axe-check.mjs', route, theme], `axe ${route} (${theme})`);
      if (!ok) exitCode = 1;
      report.push(`axe ${route} ${theme}: ${ok ? 'PASS' : 'FAIL'}`);
    }
  }
}

console.error(`\n[gate] ${batch}: ${exitCode === 0 ? 'PASS' : 'FAIL'}`);
for (const line of report) console.error(`  ${line}`);
process.exit(exitCode);
