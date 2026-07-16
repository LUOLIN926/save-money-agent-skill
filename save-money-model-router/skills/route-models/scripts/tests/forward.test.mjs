import assert from 'node:assert/strict';
import test from 'node:test';

import { assessPlan } from '../lib/assessment.mjs';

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
