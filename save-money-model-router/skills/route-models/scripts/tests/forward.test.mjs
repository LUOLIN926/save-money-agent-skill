import assert from 'node:assert/strict';
import test from 'node:test';

import { assessPlan } from '../lib/assessment.mjs';
import { createBenchmarkSnapshot } from '../lib/artificial-analysis.mjs';

const catalog = {
  version: '2.0',
  executors: [
    { executor_key: 'codex', adapter: 'codex', command: 'codex', availability: 'enabled' },
    { executor_key: 'claude-code', adapter: 'claude-code', command: 'claude', availability: 'enabled' },
    { executor_key: 'qoder', adapter: 'qoder', command: 'qodercli', availability: 'enabled' },
  ],
  models: [
    {
      model_key: 'codex-economy',
      executor_key: 'codex',
      model: 'codex-economy',
      provider: 'openai',
      availability: 'enabled',
      roles: ['planner', 'implementer', 'tester', 'reviewer'],
      context_tier: 'large',
      scores: { planning: 3, coding: 3, reasoning: 3, testing: 3, review: 3 },
      pricing: { input_cache_miss_per_1m: 1, input_cache_hit_per_1m: 0.2, output_per_1m: 2 },
      risk_policy: { max_task_class: 'Standard', disallow: [] },
    },
    {
      model_key: 'codex-frontier',
      executor_key: 'codex',
      model: 'codex-frontier',
      provider: 'openai',
      availability: 'enabled',
      roles: ['planner', 'implementer', 'tester', 'reviewer'],
      context_tier: 'large',
      scores: { planning: 5, coding: 5, reasoning: 5, testing: 5, review: 5 },
      pricing: { input_cache_miss_per_1m: 10, input_cache_hit_per_1m: 2, output_per_1m: 20 },
      risk_policy: { max_task_class: 'Critical', disallow: [] },
    },
    {
      model_key: 'claude-standard',
      executor_key: 'claude-code',
      model: 'claude-standard',
      provider: 'anthropic',
      availability: 'enabled',
      roles: ['implementer', 'tester', 'reviewer'],
      context_tier: 'large',
      scores: { planning: 0, coding: 3, reasoning: 3, testing: 3, review: 3 },
      pricing: { input_cache_miss_per_1m: 0.5, input_cache_hit_per_1m: 0.1, output_per_1m: 1 },
      risk_policy: { max_task_class: 'Standard', disallow: [] },
    },
    {
      model_key: 'claude-frontier',
      executor_key: 'claude-code',
      model: 'claude-frontier',
      provider: 'anthropic',
      availability: 'enabled',
      roles: ['implementer', 'tester', 'reviewer'],
      context_tier: 'large',
      scores: { planning: 0, coding: 5, reasoning: 5, testing: 5, review: 5 },
      pricing: { input_cache_miss_per_1m: 8, input_cache_hit_per_1m: 1.6, output_per_1m: 16 },
      risk_policy: { max_task_class: 'Critical', disallow: [] },
    },
    {
      model_key: 'qoder-hard',
      executor_key: 'qoder',
      model: 'qoder-hard',
      provider: 'qoder',
      availability: 'enabled',
      roles: ['implementer', 'tester', 'reviewer'],
      context_tier: 'large',
      scores: { planning: 0, coding: 4, reasoning: 4, testing: 4, review: 4 },
      pricing: { input_cache_miss_per_1m: 2, input_cache_hit_per_1m: 0.4, output_per_1m: 4 },
      risk_policy: { max_task_class: 'Hard', disallow: [] },
    },
    {
      model_key: 'qoder-critical',
      executor_key: 'qoder',
      model: 'qoder-critical',
      provider: 'qoder',
      availability: 'enabled',
      roles: ['implementer', 'tester', 'reviewer'],
      context_tier: 'large',
      scores: { planning: 0, coding: 5, reasoning: 5, testing: 5, review: 5 },
      pricing: { input_cache_miss_per_1m: 9, input_cache_hit_per_1m: 1.8, output_per_1m: 18 },
      risk_policy: { max_task_class: 'Critical', disallow: [] },
    },
  ],
  routing_policy: {},
  outcome_schema: {},
};

test('forward scenario: a single-file fix uses low-cost eligible routes with an independent reviewer', () => {
  const plan = assessPlan({
    summary: 'Fix one local typo and run the existing unit test',
    files: ['src/one.mjs'],
    dimensions: {
      ambiguity: 0,
      repo_breadth: 0,
      implementation_risk: 0,
      test_debug_burden: 0,
      security_data_risk: 0,
      context_size: 0,
      task_dependencies: 0,
      external_environment: 0,
    },
  }, catalog);
  assert.equal(plan.assessment.difficulty, 'Tiny');
  assert.equal(plan.routes.planning.selected.model_key, 'codex-economy');
  assert.equal(plan.routes.implementation.selected.model_key, 'claude-standard');
  assert.equal(plan.routes.review.required_reviewers, 1);
  assert.equal(plan.routes.review.selected.model_key, 'codex-economy');
  assert.equal(plan.routes.review.independence_downgrade, false);
});

test('forward scenario: cross-module Hard work upgrades capability and allocates two reviewers', () => {
  const plan = assessPlan({
    summary: 'Implement a cross-module feature with integration tests',
    dimensions: {
      ambiguity: 1,
      repo_breadth: 2,
      implementation_risk: 2,
      test_debug_burden: 2,
      security_data_risk: 0,
      context_size: 2,
      task_dependencies: 2,
      external_environment: 1,
    },
  }, catalog);
  assert.equal(plan.assessment.difficulty, 'Hard');
  assert.equal(plan.routes.planning.selected.model_key, 'codex-frontier');
  assert.equal(plan.routes.implementation.selected.model_key, 'qoder-hard');
  assert.equal(plan.routes.review.required_reviewers, 2);
  assert.equal(plan.routes.review.selected_reviewers.length, 2);
  assert.ok(plan.routes.review.selected_reviewers.some((model) => model.provider !== 'qoder'));
});

test('forward scenario: security-critical migration forces Critical and excludes weaker routes', () => {
  const plan = assessPlan({
    summary: 'Change authentication data migration behavior',
    dimensions: {
      ambiguity: 0,
      repo_breadth: 0,
      implementation_risk: 0,
      test_debug_burden: 0,
      security_data_risk: 3,
      context_size: 0,
      task_dependencies: 0,
      external_environment: 0,
    },
  }, catalog);
  assert.equal(plan.assessment.difficulty, 'Critical');
  assert.equal(plan.routes.planning.selected.model_key, 'codex-frontier');
  assert.equal(plan.routes.implementation.selected.model_key, 'claude-frontier');
  assert.deepEqual(
    new Set(plan.routes.review.selected_reviewers.map((model) => model.provider)),
    new Set(['qoder', 'openai']),
  );
  assert.equal(plan.routes.review.blocked_reason, null);
});

function benchmarkCatalog() {
  const copy = structuredClone(catalog);
  copy.version = '2.1';
  copy.routing_policy.external_benchmarks = { artificial_analysis: {
    enabled: true,
    cache_ttl_hours: 168,
    maximum_stale_hours: 720,
    fit_targets: { Tiny: 0.25, Standard: 0.4, Hard: 0.6, Critical: 0.75 },
  } };
  for (const item of copy.models) {
    item.external_evidence = { artificial_analysis: { model_id: item.model_key, identity_confirmed: true } };
  }
  return copy;
}

function benchmarkSnapshot(overrides = {}) {
  return createBenchmarkSnapshot([{
    tier: 'pro',
    intelligence_index_version: 4.1,
    data: catalog.models.map((item, index) => ({
      id: item.model_key,
      slug: item.model_key,
      name: item.model_key,
      evaluations: {
        artificial_analysis_intelligence_index: index + 1,
        artificial_analysis_coding_index: index + 1,
        artificial_analysis_agentic_index: index + 1,
        terminalbench_v2_1: index + 1,
        aa_lcr: index + 1,
        ifbench: index + 1,
        aa_omniscience_non_hallucination_rate: index + 1,
        ...(overrides[item.model_key] ?? {}),
      },
    })),
  }]);
}

test('benchmark forward scenario: coding-heavy implementation prefers Coding fit before cost', () => {
  const snapshot = benchmarkSnapshot({
    'codex-economy': { artificial_analysis_coding_index: 1, artificial_analysis_agentic_index: 1, artificial_analysis_intelligence_index: 1 },
    'codex-frontier': { artificial_analysis_coding_index: 100, artificial_analysis_agentic_index: 100, artificial_analysis_intelligence_index: 100 },
    'claude-standard': { artificial_analysis_coding_index: 2, artificial_analysis_agentic_index: 2, artificial_analysis_intelligence_index: 2 },
    'claude-frontier': { artificial_analysis_coding_index: 90, artificial_analysis_agentic_index: 90, artificial_analysis_intelligence_index: 90 },
    'qoder-hard': { artificial_analysis_coding_index: 3, artificial_analysis_agentic_index: 3, artificial_analysis_intelligence_index: 3 },
    'qoder-critical': { artificial_analysis_coding_index: 80, artificial_analysis_agentic_index: 80, artificial_analysis_intelligence_index: 80 },
  });
  const plan = assessPlan({
    summary: 'Implement code with focused unit tests',
    dimensions: { ambiguity: 1, repo_breadth: 1, implementation_risk: 1, test_debug_burden: 1, security_data_risk: 0, context_size: 1, task_dependencies: 1, external_environment: 0 },
  }, benchmarkCatalog(), { benchmarkSnapshot: snapshot, roles: ['implementation'] });
  assert.equal(plan.assessment.difficulty, 'Standard');
  assert.equal(plan.routes.implementation.selected.model_key, 'claude-frontier');
  assert.equal(plan.routes.implementation.selected.external_capability_evidence.status, 'meets');
  assert.equal(plan.routes.implementation.external_capability_evidence.profile[0].aspect, 'coding');
});

test('benchmark forward scenario: tool-heavy testing prefers Agentic fit', () => {
  const snapshot = benchmarkSnapshot({
    'codex-economy': { artificial_analysis_coding_index: 1, artificial_analysis_agentic_index: 1, artificial_analysis_intelligence_index: 1 },
    'codex-frontier': { artificial_analysis_coding_index: 90, artificial_analysis_agentic_index: 100, artificial_analysis_intelligence_index: 90 },
    'claude-standard': { artificial_analysis_coding_index: 2, artificial_analysis_agentic_index: 2, artificial_analysis_intelligence_index: 2 },
    'claude-frontier': { artificial_analysis_coding_index: 80, artificial_analysis_agentic_index: 90, artificial_analysis_intelligence_index: 80 },
    'qoder-hard': { artificial_analysis_coding_index: 70, artificial_analysis_agentic_index: 80, artificial_analysis_intelligence_index: 70 },
    'qoder-critical': { artificial_analysis_coding_index: 60, artificial_analysis_agentic_index: 70, artificial_analysis_intelligence_index: 60 },
  });
  const plan = assessPlan({
    summary: 'Exercise a complex CLI tool chain and collect test evidence',
    dimensions: { ambiguity: 1, repo_breadth: 1, implementation_risk: 1, test_debug_burden: 1, security_data_risk: 0, context_size: 1, task_dependencies: 1, external_environment: 0 },
  }, benchmarkCatalog(), { benchmarkSnapshot: snapshot, roles: ['testing'] });
  assert.equal(plan.routes.testing.selected.model_key, 'qoder-hard');
  assert.equal(plan.routes.testing.external_capability_evidence.profile[0].aspect, 'agentic');
});

test('benchmark forward scenario: long-context review can use Pro AA-LCR with an explicit rationale', () => {
  const snapshot = benchmarkSnapshot({
    'codex-frontier': { aa_lcr: 1, artificial_analysis_intelligence_index: 1 },
    'claude-frontier': { aa_lcr: 100, artificial_analysis_intelligence_index: 100 },
    'qoder-hard': { aa_lcr: 2, artificial_analysis_intelligence_index: 2 },
    'qoder-critical': { aa_lcr: 3, artificial_analysis_intelligence_index: 3 },
  });
  const plan = assessPlan({
    summary: 'Review a long-context cross-module design',
    dimensions: { ambiguity: 2, repo_breadth: 2, implementation_risk: 1, test_debug_burden: 1, security_data_risk: 0, context_size: 2, task_dependencies: 2, external_environment: 1 },
    capability_requirements: { reviewer: [
      { aspect: 'long_context_reasoning', weight: 0.6, rationale: 'The review spans a very large repository context.' },
      { aspect: 'intelligence', weight: 0.4, rationale: 'The reviewer must assess architecture and risk.' },
    ] },
  }, benchmarkCatalog(), { benchmarkSnapshot: snapshot, roles: ['review'] });
  assert.equal(plan.assessment.difficulty, 'Hard');
  assert.equal(plan.routes.review.selected.model_key, 'claude-frontier');
  assert.equal(plan.routes.review.external_capability_evidence.profile[0].aspect, 'long_context_reasoning');
  assert.match(plan.routes.review.external_capability_evidence.profile[0].rationale, /large repository context/i);
});

test('approved plan hash binds the benchmark snapshot digest and capability profile', () => {
  const input = {
    summary: 'Implement a benchmark-routed change',
    dimensions: { ambiguity: 1, repo_breadth: 1, implementation_risk: 1, test_debug_burden: 1, security_data_risk: 0, context_size: 1, task_dependencies: 1, external_environment: 0 },
  };
  const first = assessPlan(input, benchmarkCatalog(), {
    benchmarkSnapshot: benchmarkSnapshot({ 'claude-standard': { artificial_analysis_coding_index: 10 } }),
    roles: ['implementation'],
  });
  const second = assessPlan({ ...input, capability_requirements: { implementer: [
    { aspect: 'coding', weight: 0.6, rationale: 'The change is coding-heavy.' },
    { aspect: 'agentic', weight: 0.25, rationale: 'Repository tools are required.' },
    { aspect: 'intelligence', weight: 0.15, rationale: 'Design reasoning is still needed.' },
  ] } }, benchmarkCatalog(), {
    benchmarkSnapshot: benchmarkSnapshot({ 'claude-standard': { artificial_analysis_coding_index: 11 } }),
    roles: ['implementation'],
  });
  assert.notEqual(first.external_capability_evidence.snapshot_digest, second.external_capability_evidence.snapshot_digest);
  assert.notEqual(first.plan_hash, second.plan_hash);
});
