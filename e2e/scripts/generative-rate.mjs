#!/usr/bin/env node
// pnpm e2e:generative:rate [--runs N] [--tags "<extra expression>"]
// Runs the @generative scenarios N times (default 3), each run a full, separate `pnpm e2e`, and
// prints how often each request passed each layer. Nothing is retried inside a run.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { E2E_DIR } from './tags.mjs';

const args = process.argv.slice(2);
let runs = 3;
let extra = null;
for (let i = 0; i < args.length; i += 1) {
  if (args[i] === '--runs') runs = Number(args[++i]);
  else if (args[i] === '--tags') extra = args[++i] ?? null;
}
if (!Number.isInteger(runs) || runs < 1) {
  console.error('--runs needs a positive whole number');
  process.exit(2);
}

const LAYERS = ['health', 'behaviour', 'rubric'];
const RESULTS = join(E2E_DIR, 'test-results', 'results.json');
const tags = extra === null ? '@generative' : `@generative and (${extra})`;

function attachmentOf(test, name) {
  for (const result of test.results ?? []) {
    for (const attachment of result.attachments ?? []) {
      if (attachment.name !== name) continue;
      if (typeof attachment.body === 'string') return Buffer.from(attachment.body, 'base64').toString('utf8');
      if (typeof attachment.path === 'string' && existsSync(attachment.path)) return readFileSync(attachment.path, 'utf8');
    }
  }
  return null;
}

function testsOf(suite) {
  const out = [];
  for (const spec of suite.specs ?? []) for (const test of spec.tests ?? []) out.push({ title: spec.title, test });
  for (const child of suite.suites ?? []) out.push(...testsOf(child));
  return out;
}

/** request → { runs, passed, layers: { layer → { pass, fail, notRun, judgeError } } } */
const tally = new Map();
const failures = [];

for (let run = 1; run <= runs; run += 1) {
  console.log(`\n=== generative run ${run} of ${runs}`);
  const started = Date.now();
  const status = spawnSync(process.execPath, [join(E2E_DIR, 'scripts', 'run.mjs'), '--tags', tags], {
    cwd: E2E_DIR,
    stdio: 'inherit',
    env: process.env,
  }).status;
  console.log(`=== run ${run} exited ${status} after ${Math.round((Date.now() - started) / 1000)}s`);
  if (!existsSync(RESULTS)) {
    console.error(`no ${RESULTS}: the run did not report`);
    continue;
  }
  const report = JSON.parse(readFileSync(RESULTS, 'utf8'));
  for (const { title, test } of report.suites.flatMap(testsOf)) {
    const raw = attachmentOf(test, 'generative.json');
    const summary = raw === null ? null : JSON.parse(raw);
    const key = summary?.rubric ?? title;
    const entry = tally.get(key) ?? {
      runs: 0,
      passed: 0,
      layers: Object.fromEntries(LAYERS.map((l) => [l, { pass: 0, fail: 0, notRun: 0, judgeError: 0 }])),
    };
    tally.set(key, entry);
    entry.runs += 1;
    const outcome = test.results?.at(-1)?.status ?? 'unknown';
    if (outcome === 'passed') entry.passed += 1;
    for (const layer of LAYERS) {
      const state = summary?.layers?.[layer]?.status ?? 'not run';
      const bucket = entry.layers[layer];
      if (state === 'pass') bucket.pass += 1;
      else if (state === 'fail') bucket.fail += 1;
      else if (state === 'judge error') bucket.judgeError += 1;
      else bucket.notRun += 1;
      if (state === 'fail') {
        const failed = (summary.layers[layer].checks ?? [])
          .filter((c) => !c.ok && c.advisory !== true)
          .map((c) => `${c.name}${c.detail ? `: ${c.detail}` : ''}`);
        failures.push({ run, request: key, layer, failed });
      }
    }
    if (summary === null && outcome !== 'passed') failures.push({ run, request: key, layer: 'setup', failed: [outcome] });
  }
}

const pct = (n, d) => (d === 0 ? '-' : `${n}/${d} (${Math.round((100 * n) / d)}%)`);
console.log('\nrequest     | passed        | health        | behaviour     | rubric        | judge errors');
console.log('------------|---------------|---------------|---------------|---------------|-------------');
for (const [request, entry] of tally) {
  const cells = LAYERS.map((layer) => {
    const b = entry.layers[layer];
    return pct(b.pass, b.pass + b.fail).padEnd(13);
  });
  console.log(
    `${request.padEnd(11)} | ${pct(entry.passed, entry.runs).padEnd(13)} | ${cells.join(' | ')} | ${entry.layers.rubric.judgeError}`,
  );
}
if (failures.length > 0) {
  console.log('\nfailed checks:');
  for (const f of failures) console.log(`- run ${f.run} · ${f.request} · ${f.layer}: ${f.failed.join(' | ')}`);
}
console.log('\nA layer is counted only in the runs that reached it; "-" means it never ran.');
