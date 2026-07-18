import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

import { planHash } from '../lib/assessment.mjs';
import { createBenchmarkSnapshot } from '../lib/artificial-analysis.mjs';
import { migrateCatalog } from '../lib/catalog.mjs';
import { main } from '../router.mjs';
import { withTempDir } from './helpers.mjs';

test('assess consumes a catalog-bound doctor report and embeds approval evidence', async (t) => {
  const root = await withTempDir(t);
  const catalog = {
    version: '2.0',
    executors: [
      { executor_key: 'codex', adapter: 'codex', command: 'codex', availability: 'probe' },
      { executor_key: 'claude-code', adapter: 'claude-code', command: 'claude', availability: 'probe' },
    ],
    models: [
      {
        model_key: 'planner',
        executor_key: 'codex',
        model: 'planner',
        provider: 'openai',
        availability: 'probe',
        roles: ['planner', 'reviewer'],
        scores: { planning: 3, coding: 3, reasoning: 3, testing: 3, review: 3 },
      },
      {
        model_key: 'worker',
        executor_key: 'claude-code',
        model: 'worker',
        provider: 'anthropic',
        availability: 'probe',
        roles: ['implementer', 'tester', 'reviewer'],
        scores: { planning: 1, coding: 3, reasoning: 3, testing: 3, review: 3 },
      },
    ],
    routing_policy: {},
    outcome_schema: {},
  };
  const catalogPath = path.join(root, 'catalog.json');
  const inputPath = path.join(root, 'input.json');
  const reportPath = path.join(root, 'doctor.json');
  const report = {
    catalog_hash: planHash(migrateCatalog(catalog)),
    generated_at: '2026-07-16T00:00:00.000Z',
    executors: [
      { executor_key: 'codex', available: true, eligible: true, version: '9.0.0', authentication: 'confirmed' },
      { executor_key: 'claude-code', available: true, eligible: true, version: '9.0.0', authentication: 'confirmed' },
    ],
    model_statuses: {
      planner: { model_key: 'planner', eligible: true },
      worker: { model_key: 'worker', eligible: true },
    },
    paid_smoke: [{ model_key: 'planner', confirmed: true }],
  };
  await writeFile(catalogPath, JSON.stringify(catalog));
  await writeFile(inputPath, JSON.stringify({ summary: 'Small bounded fix', dimensions: {} }));
  await writeFile(reportPath, JSON.stringify(report));

  const output = [];
  const originalLog = console.log;
  console.log = (...values) => output.push(values.join(' '));
  t.after(() => { console.log = originalLog; });
  await main(['assess', '--input', inputPath, '--catalog', catalogPath, '--doctor-report', reportPath, '--json']);
  const assessed = JSON.parse(output.join('\n'));
  assert.equal(assessed.doctor_evidence.catalog_hash, report.catalog_hash);
  assert.equal(assessed.routes.planning.selected.model_key, 'planner');
  assert.equal(assessed.routes.implementation.selected.model_key, 'worker');
  assert.equal(assessed.routes.review.selected.model_key, 'planner');
  assert.equal(assessed.plan_hash, planHash(assessed));
});

test('assess embeds an exact Artificial Analysis snapshot, capability profile, fit, and digest in the plan hash', async (t) => {
  const root = await withTempDir(t, 'benchmark-assess-');
  const catalog = {
    version: '2.1',
    executors: [{ executor_key: 'codex', adapter: 'codex', command: 'codex', availability: 'probe' }],
    models: [
      {
        model_key: 'mapped-planner',
        executor_key: 'codex',
        model: 'mapped-planner',
        provider: 'openai',
        availability: 'probe',
        roles: ['planner', 'implementer', 'tester', 'reviewer'],
        scores: { planning: 3, coding: 3, reasoning: 3, testing: 3, review: 3 },
        pricing: { input_cache_miss_per_1m: 1, input_cache_hit_per_1m: 0.1, output_per_1m: 2 },
        external_evidence: { artificial_analysis: { model_id: 'aa-model', slug: 'aa-model', identity_confirmed: true } },
      },
    ],
    routing_policy: {},
    outcome_schema: {},
  };
  const snapshot = createBenchmarkSnapshot([{
    tier: 'free',
    intelligence_index_version: 4.1,
    data: [{
      id: 'aa-model',
      slug: 'aa-model',
      name: 'AA Model',
      model_creator: { id: 'creator', name: 'Creator' },
      evaluations: {
        artificial_analysis_intelligence_index: 90,
        artificial_analysis_coding_index: 90,
        artificial_analysis_agentic_index: 90,
      },
    }],
  }], { now: new Date() });
  const catalogPath = path.join(root, 'catalog.json');
  const inputPath = path.join(root, 'input.json');
  const reportPath = path.join(root, 'doctor.json');
  const snapshotPath = path.join(root, 'snapshot.json');
  await writeFile(catalogPath, JSON.stringify(catalog));
  await writeFile(inputPath, JSON.stringify({ summary: 'Small bounded implementation', dimensions: {} }));
  await writeFile(snapshotPath, JSON.stringify(snapshot));
  await writeFile(reportPath, JSON.stringify({
    catalog_hash: planHash(migrateCatalog(catalog)),
    generated_at: new Date().toISOString(),
    executors: [{ executor_key: 'codex', available: true, eligible: true, version: '9.0.0' }],
    model_statuses: { 'mapped-planner': { model_key: 'mapped-planner', eligible: true } },
  }));

  const output = [];
  const originalLog = console.log;
  console.log = (...values) => output.push(values.join(' '));
  t.after(() => { console.log = originalLog; });
  await main(['assess', '--input', inputPath, '--catalog', catalogPath, '--doctor-report', reportPath, '--benchmark-snapshot', snapshotPath, '--json']);
  const assessed = JSON.parse(output.join('\n'));
  assert.equal(assessed.external_capability_evidence.snapshot_digest, snapshot.digest);
  assert.equal(assessed.routes.implementation.selected.external_capability_evidence.status, 'meets');
  assert.equal(assessed.capability_requirements.implementation[0].aspect, 'coding');
  assert.equal(assessed.plan_hash, planHash(assessed));
});

test('benchmark status and validate commands expose metadata without embedding the snapshot', async (t) => {
  const root = await withTempDir(t, 'benchmark-cli-');
  const snapshot = createBenchmarkSnapshot([{
    tier: 'free',
    intelligence_index_version: 4.1,
    data: [{
      id: 'stable-id',
      slug: 'stable-slug',
      name: 'Stable Model',
      evaluations: {
        artificial_analysis_intelligence_index: 10,
        artificial_analysis_coding_index: 10,
        artificial_analysis_agentic_index: 10,
      },
    }],
  }]);
  const snapshotPath = path.join(root, 'snapshot.json');
  await writeFile(snapshotPath, JSON.stringify(snapshot));
  const output = [];
  const originalLog = console.log;
  console.log = (...values) => output.push(values.join(' '));
  t.after(() => { console.log = originalLog; });

  await main(['benchmarks', 'validate', snapshotPath]);
  const validation = JSON.parse(output.pop());
  assert.equal(validation.valid, true);
  assert.equal(validation.digest, snapshot.digest);

  await main(['benchmarks', 'status', 'artificial-analysis', '--cache', snapshotPath]);
  const status = JSON.parse(output.pop());
  assert.equal(status.state, 'fresh');
  assert.equal(status.models, 1);
  assert.equal('snapshot' in status, false);
  assert.equal('api_key_configured' in status, true);
});
