import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

import { planHash } from '../lib/assessment.mjs';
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
