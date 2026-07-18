import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { createBenchmarkSnapshot } from '../lib/artificial-analysis.mjs';
import {
  compareVersions,
  filterEligibleModels,
  migrateCatalog,
  rankEligibleModels,
  selectRoutes,
  validateCatalog,
} from '../lib/catalog.mjs';

const v1Catalog = {
  version: '1.0',
  custom_top_level_field: { preserved: true },
  models: [
    {
      model_key: 'legacy-sonnet',
      provider: 'anthropic',
      claude_code_model: 'sonnet',
      context_tier: 'large',
      scores: { coding: 4, reasoning: 4, review: 3 },
      pricing: {
        input_cache_miss_per_1m: 3,
        input_cache_hit_per_1m: 0.3,
        output_per_1m: 15,
      },
      availability: 'enabled',
      custom_model_field: 'keep-me',
    },
  ],
  outcome_schema: { recommended_path: '.claude/old.md' },
};

const model = (overrides = {}) => ({
  model_key: 'candidate',
  provider: 'openai',
  executor: 'codex',
  model: 'candidate-model',
  availability: 'enabled',
  minimum_version: '1.5.0',
  context_tier: 'large',
  roles: {
    planning: 4,
    implementation: 4,
    testing: 4,
    review: 4,
    repair: 4,
  },
  pricing: {
    input_cache_miss_per_1m: 2,
    input_cache_hit_per_1m: 0.2,
    output_per_1m: 8,
  },
  ...overrides,
});

test('v1 catalogs migrate in memory without losing legacy fields', () => {
  const migrated = migrateCatalog(v1Catalog);
  assert.equal(migrated.version, '2.0');
  assert.equal(migrated.migrated_from, '1.0');
  assert.deepEqual(migrated.custom_top_level_field, { preserved: true });
  assert.equal(migrated.models[0].custom_model_field, 'keep-me');
  assert.equal(migrated.models[0].executor, 'claude-code');
  assert.equal(migrated.models[0].executor_key, 'claude-code');
  assert.equal(migrated.models[0].model, 'sonnet');
  assert.deepEqual(migrated.models[0].roles, {
    planning: 4,
    implementation: 4,
    testing: 4,
    review: 3,
    repair: 4,
  });
  assert.ok(migrated.executors.some((executor) => executor.executor_key === 'codex'));
  assert.equal(migrated.routing_policy.history.half_life_days, 90);
  assert.equal(v1Catalog.version, '1.0', 'migration must not mutate the source object');
});

test('catalog validation rejects unsupported or ambiguous identities', () => {
  const valid = validateCatalog(v1Catalog);
  assert.equal(valid.valid, true, valid.errors.join('; '));

  const unsupported = validateCatalog({
    version: '3.0',
    executors: [],
    models: [],
    routing_policy: {},
    outcome_schema: {},
  });
  assert.equal(unsupported.valid, false);
  assert.match(unsupported.errors.join('\n'), /version/i);

  const duplicate = validateCatalog({
    version: '2.0',
    executors: [{ executor_key: 'codex', type: 'codex' }],
    models: [model(), model()],
    routing_policy: {},
    outcome_schema: {},
  });
  assert.equal(duplicate.valid, false);
  assert.match(duplicate.errors.join('\n'), /duplicate.*candidate/i);

  const invalidGeneric = validateCatalog({
    version: '2.0',
    executors: [{ executor_key: 'generic', adapter: 'generic', command: 'relative-agent' }],
    models: [],
    routing_policy: {},
    outcome_schema: {},
  });
  assert.equal(invalidGeneric.valid, false);
  assert.match(invalidGeneric.errors.join('\n'), /absolute path/i);

  const unknownExecutor = validateCatalog({
    version: '2.0',
    executors: [{ executor_key: 'codex', adapter: 'codex', command: 'codex' }],
    models: [model({ executor: 'missing' })],
    routing_policy: {},
    outcome_schema: {},
  });
  assert.equal(unknownExecutor.valid, false);
  assert.match(unknownExecutor.errors.join('\n'), /unknown executor/i);

  const unconfirmedBenchmarkMapping = validateCatalog({
    version: '2.1',
    executors: [{ executor_key: 'codex', adapter: 'codex', command: 'codex' }],
    models: [model({ external_evidence: { artificial_analysis: { model_id: 'stable-id' } } })],
    routing_policy: {},
    outcome_schema: {},
  });
  assert.equal(unconfirmedBenchmarkMapping.valid, false);
  assert.match(unconfirmedBenchmarkMapping.errors.join('\n'), /identity_confirmed/i);

  const dynamicBenchmarkMapping = validateCatalog({
    version: '2.1',
    executors: [{ executor_key: 'claude-code', adapter: 'claude-code', command: 'claude' }],
    models: [model({
      executor: 'claude-code',
      model: 'sonnet',
      external_evidence: { artificial_analysis: { model_id: 'stable-id', identity_confirmed: true } },
    })],
    routing_policy: {},
    outcome_schema: {},
  });
  assert.equal(dynamicBenchmarkMapping.valid, false);
  assert.match(dynamicBenchmarkMapping.errors.join('\n'), /dynamic alias\/tier/i);

  const invalidBenchmarkPolicy = validateCatalog({
    version: '2.1',
    executors: [],
    models: [],
    routing_policy: { external_benchmarks: { artificial_analysis: {
      cache_ttl_hours: 168,
      maximum_stale_hours: 24,
      fit_targets: { Tiny: 0.25, Standard: 0.4, Hard: 0.6, Critical: 1.2 },
    } } },
    outcome_schema: {},
  });
  assert.equal(invalidBenchmarkPolicy.valid, false);
  assert.match(invalidBenchmarkPolicy.errors.join('\n'), /maximum_stale_hours|Critical/i);
});

test('semantic-ish executor version comparison handles CLI output', () => {
  assert.equal(compareVersions('codex-cli 1.12.3', '1.12.2'), 1);
  assert.equal(compareVersions('v1.12', '1.12.0'), 0);
  assert.equal(compareVersions('0.99.0-beta.2', '1.0.0'), -1);
});

test('eligibility filtering enforces probes, versions, role, context, risk, and availability', () => {
  const candidates = [
    model(),
    model({ model_key: 'old-cli' }),
    model({ model_key: 'small-context', context_tier: 'small' }),
    model({ model_key: 'weak-review', roles: { review: 2 } }),
    model({ model_key: 'security-blocked', risk_restrictions: ['security'] }),
    model({ model_key: 'manual', availability: 'manual' }),
  ];
  const eligible = filterEligibleModels(candidates, {
    role: 'review',
    difficulty: 'Standard',
    contextTier: 'large',
    risks: ['security'],
    probes: {
      codex: { available: true, eligible: true, version: '1.6.0' },
    },
  });
  assert.deepEqual(eligible.map((entry) => entry.model_key), ['candidate', 'old-cli']);

  const noneWithOldExecutor = filterEligibleModels([model()], {
    role: 'implementation',
    difficulty: 'Standard',
    probes: { codex: { available: true, eligible: true, version: '1.4.9' } },
  });
  assert.deepEqual(noneWithOldExecutor, []);

  const noneWithoutProbe = filterEligibleModels([model()], {
    role: 'implementation',
    probes: {},
  });
  assert.deepEqual(noneWithoutProbe, []);
});

test('canonical v2 risk_policy limits task class and disallowed risk categories', () => {
  const limited = model({
    model_key: 'limited',
    roles: {
      planning: 5,
      implementation: 5,
      testing: 5,
      review: 5,
      repair: 5,
    },
    risk_policy: { max_task_class: 'Standard', disallow: [] },
  });
  assert.deepEqual(filterEligibleModels([limited], {
    role: 'implementation',
    difficulty: 'Hard',
    probes: { codex: { available: true, eligible: true, version: '2.0.0' } },
  }), []);

  const restricted = model({
    model_key: 'restricted',
    risk_policy: { max_task_class: 'Critical', disallow: ['security'] },
  });
  assert.deepEqual(filterEligibleModels([restricted], {
    role: 'implementation',
    difficulty: 'Standard',
    risks: ['security'],
    probes: { codex: { available: true, eligible: true, version: '2.0.0' } },
  }), []);
});

test('routing picks the least costly eligible model and history stays a bounded tiebreaker', () => {
  const expensive = model({
    model_key: 'expensive',
    pricing: { input_cache_miss_per_1m: 8, input_cache_hit_per_1m: 1, output_per_1m: 30 },
  });
  const cheap = model({
    model_key: 'cheap',
    pricing: { input_cache_miss_per_1m: 1, input_cache_hit_per_1m: 0.1, output_per_1m: 3 },
  });
  const ranked = rankEligibleModels([expensive, cheap], { role: 'implementation' });
  assert.equal(ranked[0].model_key, 'cheap');

  const historyRanked = rankEligibleModels([expensive, cheap], {
    role: 'implementation',
    historyAdjustments: { expensive: { posterior: 0.99 }, cheap: { posterior: 0.7, review_escalation: true } },
  });
  assert.equal(historyRanked[0].model_key, 'cheap');
  assert.equal(historyRanked[0].review_escalation, true);

  const routes = selectRoutes({
    version: '2.0',
    executors: [{ executor_key: 'codex', type: 'codex', availability: 'enabled' }],
    models: [expensive, cheap],
    routing_policy: {},
    outcome_schema: {},
  }, {
    roles: ['implementation'],
    difficulty: 'Standard',
    probes: { codex: { available: true, eligible: true, version: '2.0.0' } },
  });
  assert.equal(routes.implementation.selected.model_key, 'cheap');
  assert.deepEqual(routes.implementation.eligible.map((entry) => entry.model_key), ['cheap', 'expensive']);
});

test('comparable Artificial Analysis evidence prefers a fitting route before cost without penalizing unknown data', () => {
  const expensive = model({
    model_key: 'fitting',
    pricing: { input_cache_miss_per_1m: 8, input_cache_hit_per_1m: 1, output_per_1m: 30 },
  });
  const cheap = model({
    model_key: 'below',
    pricing: { input_cache_miss_per_1m: 1, input_cache_hit_per_1m: 0.1, output_per_1m: 3 },
  });
  const common = { snapshot_digest: 'digest', intelligence_index_version: 4.1 };
  const ranked = rankEligibleModels([expensive, cheap], {
    role: 'implementation',
    benchmarkEvidence: {
      fitting: { ...common, status: 'meets' },
      below: { ...common, status: 'below' },
    },
  });
  assert.equal(ranked[0].model_key, 'fitting');

  const unknown = rankEligibleModels([expensive, cheap], {
    role: 'implementation',
    benchmarkEvidence: {
      fitting: { ...common, status: 'unknown' },
      below: { ...common, status: 'below' },
    },
  });
  assert.equal(unknown[0].model_key, 'below', 'missing benchmark data must preserve normal cost ordering');
});

test('external evidence cannot make a locally ineligible model routable', () => {
  const highRiskBlocked = model({
    model_key: 'blocked',
    external_evidence: { artificial_analysis: { model_id: 'high', identity_confirmed: true } },
    risk_policy: { max_task_class: 'Critical', disallow: ['security'] },
  });
  const eligible = model({
    model_key: 'eligible',
    external_evidence: { artificial_analysis: { model_id: 'low', identity_confirmed: true } },
  });
  const snapshot = createBenchmarkSnapshot([{
    tier: 'free',
    intelligence_index_version: 4.1,
    data: [
      { id: 'high', slug: 'high', name: 'High', evaluations: { artificial_analysis_coding_index: 100, artificial_analysis_agentic_index: 100, artificial_analysis_intelligence_index: 100 } },
      { id: 'low', slug: 'low', name: 'Low', evaluations: { artificial_analysis_coding_index: 1, artificial_analysis_agentic_index: 1, artificial_analysis_intelligence_index: 1 } },
    ],
  }]);
  const routes = selectRoutes({
    version: '2.1',
    executors: [{ executor_key: 'codex', type: 'codex', availability: 'enabled' }],
    models: [highRiskBlocked, eligible],
    routing_policy: { external_benchmarks: { artificial_analysis: {
      cache_ttl_hours: 168,
      maximum_stale_hours: 720,
      fit_targets: { Tiny: 0.25, Standard: 0.4, Hard: 0.6, Critical: 0.75 },
    } } },
    outcome_schema: {},
  }, {
    roles: ['implementation'],
    difficulty: 'Standard',
    risks: ['security'],
    probes: { codex: { available: true, eligible: true, version: '2.0.0' } },
    benchmarkSnapshot: snapshot,
    capabilityRequirements: { implementation: [
      { aspect: 'coding', weight: 0.5, rationale: 'code' },
      { aspect: 'agentic', weight: 0.35, rationale: 'tools' },
      { aspect: 'intelligence', weight: 0.15, rationale: 'reasoning' },
    ] },
  });
  assert.deepEqual(routes.implementation.eligible.map((entry) => entry.model_key), ['eligible']);
  assert.equal(routes.implementation.selected.model_key, 'eligible');
});

test('bundled v2 catalog validates and runtime probes unlock only confirmed models', async () => {
  const catalogPath = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../../references/model-catalog.json',
  );
  const bundled = JSON.parse(await readFile(catalogPath, 'utf8'));
  const validation = validateCatalog(bundled);
  assert.equal(validation.valid, true, validation.errors.join('; '));

  const oldCli = filterEligibleModels(validation.catalog.models, {
    role: 'planning',
    difficulty: 'Critical',
    contextTier: 'xlarge',
    probes: { codex: { available: true, eligible: true, version: '0.143.9' } },
  });
  assert.deepEqual(oldCli, [], 'minimum_executor_version must gate newly introduced models');

  const confirmed = filterEligibleModels(validation.catalog.models, {
    role: 'planning',
    difficulty: 'Critical',
    contextTier: 'xlarge',
    probes: { codex: { available: true, eligible: true, version: '0.144.0' } },
  });
  assert.deepEqual(confirmed.map((entry) => entry.model_key), ['codex-gpt-5.6-sol']);

  assert.equal(
    validation.catalog.models.find((entry) => entry.model_key === 'claude-glm-5.2-profile').availability,
    'manual',
  );
  assert.equal(
    validation.catalog.models.find((entry) => entry.model_key === 'qoder-qwen3.7-plus-manual').availability,
    'manual',
  );
});
