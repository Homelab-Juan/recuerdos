#!/usr/bin/env node
// scripts/sync-opengym.mjs — ADR 0026 D3: keep the vendored openGym catalogue
// data current with an upstream release.
//
// Usage:
//   node scripts/sync-opengym.mjs                 fetch the pinned tag (v1.4.7)
//   node scripts/sync-opengym.mjs --tag v1.5.0    fetch a different tag
//   node scripts/sync-opengym.mjs --check         compare committed copies vs the
//                                                 tag; print a diff summary and
//                                                 exit 1 on any drift
//
// The three files are generated wholesale upstream (their
// scripts/catalogue/build.mjs): the exercise database (exercises-data.js,
// ~1.2 MB), the exercise→muscle map, and the v13 id list. Data refreshes
// mechanically — no diff-ADR needed for data drift alone. The behavioural gate
// is the vendored lib's own passing test subset: it re-runs under web's vitest
// on every sync (`cd web && npm test`). Model/logic deltas beyond these data
// files port as diff-ADRs when they matter (ADR 0026 D3); their CHANGELOG is
// the standing feed for what to look at.
//
// The Go engine's catalogue (server/internal/opengym/catalogue.json, ADR 0026
// S5a) is generated from the same three files by
// scripts/gen-opengym-catalogue.mjs. This script regenerates it on every
// refresh — and --check gates it too — so a data refresh can never leave the
// engine serving a stale catalogue.

import { writeFileSync, mkdirSync, readFileSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OWNER_REPO = 'DuarteSantos8/openGym';
const PINNED_TAG = 'v1.4.7';
const OUT_DIR = 'web/src/vendor/opengym';
const FILES = [
  'frontend/src/lib/exercises-data.js',
  'frontend/src/lib/exercise-muscle-map.json',
  'frontend/src/lib/catalogue-v13-ids.json',
];

const args = process.argv.slice(2);
const check = args.includes('--check');
const tagIdx = args.indexOf('--tag');
const tag = tagIdx >= 0 && args[tagIdx + 1] ? args[tagIdx + 1] : PINNED_TAG;

async function fetchUpstream(path) {
  const url = `https://raw.githubusercontent.com/${OWNER_REPO}/${tag}/${path}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${res.status} ${res.statusText} for ${url}`);
  return await res.text();
}

function diffSummary(committed, upstream) {
  const cl = committed.split('\n'), ul = upstream.split('\n');
  let first = -1;
  for (let i = 0; i < Math.min(cl.length, ul.length); i++) {
    if (cl[i] !== ul[i]) { first = i + 1; break; }
  }
  if (first < 0 && cl.length !== ul.length) first = Math.min(cl.length, ul.length) + 1;
  return { committedLines: cl.length, upstreamLines: ul.length, firstDiffLine: first };
}

const GEN = resolve(REPO, 'scripts/gen-opengym-catalogue.mjs');
const GO_CAT = resolve(REPO, 'server/internal/opengym/catalogue.json');

function regenerateCatalogue() {
  return execFileSync('node', [GEN], { encoding: 'utf8' }).trim();
}

let drift = false;
// The committed Go catalogue, read before anything rewrites it: --check must
// not hide a stale catalogue by regenerating it in place.
const committedCatalogue = existsSync(GO_CAT) ? readFileSync(GO_CAT, 'utf8') : null;

for (const path of FILES) {
  const name = path.split('/').pop();
  const dest = resolve(REPO, OUT_DIR, name);
  const upstream = await fetchUpstream(path);
  let committed;
  try {
    committed = readFileSync(dest, 'utf8');
  } catch {
    console.log(`${check ? 'DRIFT  ' : 'written'} ${name}: not committed yet`);
    if (check) { drift = true; continue; }
  }
  if (!check) {
    if (committed === upstream) { console.log(`same    ${name}`); continue; }
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, upstream);
    console.log(`written ${name} (${upstream.length} bytes, from ${tag})`);
    continue;
  }
  if (committed === upstream) { console.log(`ok      ${name} (${committed.length} bytes)`); continue; }
  drift = true;
  const d = diffSummary(committed, upstream);
  console.log(`DRIFT   ${name}: committed ${d.committedLines} lines vs upstream ${d.upstreamLines} lines; first difference at line ${d.firstDiffLine}`);
}

if (!check) {
  // The Go catalogue is regenerated from the refreshed data files: a sync
  // can never leave the engine serving a stale catalogue.
  console.log(regenerateCatalogue());
} else {
  regenerateCatalogue();
  const fresh = readFileSync(GO_CAT, 'utf8');
  if (committedCatalogue === fresh) {
    console.log('ok      catalogue.json (the Go catalogue matches the vendored data)');
  } else {
    drift = true;
    console.log('DRIFT   catalogue.json: the Go catalogue does not match the vendored data; run without --check to regenerate it');
    if (committedCatalogue !== null) writeFileSync(GO_CAT, committedCatalogue);
  }
}

if (check && drift) {
  console.log('\nCommitted copies drifted from the tag. Run without --check to refresh them.');
  process.exit(1);
}
