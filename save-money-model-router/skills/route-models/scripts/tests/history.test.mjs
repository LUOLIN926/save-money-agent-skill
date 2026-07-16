import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

import {
  decayWeight,
  historyAdjustment,
  importMarkdownHistory,
  readHistory,
  redactOutcome,
  similarity,
  summarizeHistory,
} from '../lib/history.mjs';
import { withTempDir } from './helpers.mjs';

test('history decay uses a 90-day half-life', () => {
  assert.equal(decayWeight(0), 1);
  assert.ok(Math.abs(decayWeight(90) - 0.5) < 1e-12);
  assert.ok(Math.abs(decayWeight(180) - 0.25) < 1e-12);
  assert.equal(decayWeight(-10), 1, 'future timestamps must not gain extra weight');
});

test('similarity is based only on the six anonymous routing features', () => {
  const target = {
    language: 'javascript',
    task_type: 'feature',
    risk: ['security', 'migration'],
    test_type: 'integration',
    context_tier: 'large',
    role: 'implementation',
    repository_path: '/private/repository',
  };
  assert.equal(similarity(target, { ...target, repository_path: '/somewhere/else' }), 1);
  assert.ok(Math.abs(similarity(target, {
    language: 'python',
    task_type: 'feature',
    risk: 'security',
    test_type: 'unit',
    context_tier: 'small',
    role: 'review',
  }) - (1 / 3)) < 1e-12);
  assert.equal(similarity({}, {}), 0);
});

test('documented plural outcome fields participate in similarity', () => {
  const left = {
    languages: ['javascript'],
    task_type: 'feature',
    risk_tags: ['security'],
    test_types: ['integration'],
    context_tier: 'large',
    role: 'implementation',
  };
  assert.equal(similarity(left, { ...left }), 1);
  assert.ok(Math.abs(similarity(left, { ...left, languages: ['python'] }) - 0.8) < 1e-12);
  assert.ok(Math.abs(similarity(left, { ...left, risk_tags: ['normal'] }) - 0.8) < 1e-12);
  assert.ok(Math.abs(similarity(left, { ...left, test_types: ['unit'] }) - 0.85) < 1e-12);
});

test('history affects routing only after three similar samples and uses Bayesian prior', () => {
  const target = {
    language: 'javascript',
    task_type: 'feature',
    risk: 'normal',
    test_type: 'unit',
    context_tier: 'large',
    role: 'implementation',
  };
  const outcome = (model, quality, date, overrides = {}) => ({
    ...target,
    model,
    quality_score: quality,
    timestamp: date,
    ...overrides,
  });
  const now = '2026-07-15T00:00:00.000Z';

  assert.deepEqual(historyAdjustment([
    outcome('new-model', 100, now),
    outcome('new-model', 100, now),
  ], target, { now }), {});

  const threeRecent = historyAdjustment([
    outcome('new-model', 100, now),
    outcome('new-model', 100, now),
    outcome('new-model', 100, now),
  ], target, { now });
  assert.equal(threeRecent['new-model'].samples, 3);
  assert.equal(threeRecent['new-model'].quality_score, 87.5, 'five virtual samples anchor quality at 80');
  assert.ok(threeRecent['new-model'].adjustment > 0);

  const oldDate = '2026-01-16T00:00:00.000Z';
  const old = historyAdjustment([
    outcome('old-model', 100, oldDate),
    outcome('old-model', 100, oldDate),
    outcome('old-model', 100, oldDate),
  ], target, { now });
  assert.ok(old['old-model'].weighted_samples < threeRecent['new-model'].weighted_samples);
  assert.ok(old['old-model'].adjustment < threeRecent['new-model'].adjustment);
});

test('outcome persistence allowlists anonymous fields and redacts secret-looking values', () => {
  const fakeOpenAiKey = ['sk', 'proj', 'abcdefghijklmnop'].join('-');
  const safe = redactOutcome({
    timestamp: '2026-07-15T00:00:00Z',
    language: 'javascript',
    task_type: 'feature',
    model: fakeOpenAiKey,
    role: 'implementation',
    quality_score: 91,
    repository_path: '/Users/person/private-repo',
    source_code: 'const secret = true',
    raw_prompt: 'do private work',
    api_key: 'another-secret',
  });
  const text = JSON.stringify(safe);
  assert.equal('repository_path' in safe, false);
  assert.equal('source_code' in safe, false);
  assert.equal('raw_prompt' in safe, false);
  assert.equal('api_key' in safe, false);
  assert.equal(text.includes(fakeOpenAiKey), false);
  assert.equal(safe.quality_score, 91);
});

test('documented anonymous outcome schema fields survive redaction', () => {
  const outcome = {
    completed_at: '2026-07-15T00:00:00Z',
    languages: ['javascript'],
    task_type: 'implementation',
    risk_tags: ['normal'],
    test_types: ['unit'],
    context_tier: 'large',
    role: 'implementation',
    executor_key: 'codex',
    model_key: 'codex-model',
    provider: 'openai',
    task_class: 'Hard',
    quality_score: 92,
    required_tests_passed: true,
    repair_cycles: 1,
    final_status: 'completed',
    usage: { cache_miss_input_tokens: 10, output_tokens: 5 },
    escalated: true,
    human_effectiveness_score: 4,
    repository_name_or_path: '/private/repository',
    prompt_or_task_summary: 'private prompt',
    source_code_or_diff: 'private source',
  };
  const safe = redactOutcome(outcome);
  assert.equal(safe.schema_version, '1.0');
  assert.equal(safe.completed_at, outcome.completed_at);
  assert.deepEqual(safe.features, {
    languages: outcome.languages,
    task_type: outcome.task_type,
    risk_tags: outcome.risk_tags,
    test_types: outcome.test_types,
    context_tier: outcome.context_tier,
    role: outcome.role,
  });
  assert.deepEqual(safe.route, {
    executor_key: outcome.executor_key,
    model_key: outcome.model_key,
    provider: outcome.provider,
  });
  for (const key of ['task_class', 'quality_score', 'required_tests_passed', 'repair_cycles', 'final_status', 'escalated', 'human_effectiveness_score']) {
    assert.deepEqual(safe[key], outcome[key], key);
  }
  assert.equal(safe.usage.cache_miss_input_tokens, 10);
  assert.equal(safe.usage.output_tokens, 5);
  assert.equal('repository_name_or_path' in safe, false);
  assert.equal('prompt_or_task_summary' in safe, false);
  assert.equal('source_code_or_diff' in safe, false);
});

test('anonymous usage values are numeric-clamped and currency is tokenized', () => {
  const safe = redactOutcome({
    usage: {
      cache_miss_input_tokens: -10,
      cache_hit_input_tokens: '12.9',
      output_tokens: 'not-a-number',
      estimated_cost: -2,
      credits: '3.5',
      duration_ms: '42.7',
      currency: 'usd',
    },
  });
  assert.deepEqual(safe.usage, {
    cache_miss_input_tokens: 0,
    cache_hit_input_tokens: 12,
    output_tokens: null,
    credits: 3.5,
    estimated_cost: 0,
    currency: 'USD',
    duration_ms: 42,
  });
  assert.equal(redactOutcome({ usage: { currency: '/private/path' } }).usage.currency, null);
});

test('history adjustment consumes the documented model_key and completed_at fields', () => {
  const target = {
    languages: ['javascript'],
    task_type: 'feature',
    risk_tags: ['normal'],
    test_types: ['unit'],
    context_tier: 'large',
    role: 'implementation',
  };
  const outcomes = Array.from({ length: 3 }, () => ({
    ...target,
    model_key: 'documented-model',
    quality_score: 100,
    completed_at: '2026-07-15T00:00:00Z',
    repair_cycles: 0,
  }));
  const adjustment = historyAdjustment(outcomes, target, {
    now: '2026-07-15T00:00:00Z',
  });
  assert.equal(adjustment['documented-model'].samples, 3);
  assert.ok(adjustment['documented-model'].adjustment > 0);
});

test('history reader tolerates malformed JSONL without discarding valid records', async (t) => {
  const root = await withTempDir(t);
  const file = path.join(root, 'outcomes.jsonl');
  await writeFile(file, [
    JSON.stringify({ model: 'a', quality_score: 90 }),
    '{"model":"truncated"',
    'not json',
    JSON.stringify({ model: 'b', quality_score: 70, escalated: true }),
    '',
  ].join('\n'));
  const outcomes = await readHistory(file);
  assert.equal(outcomes.length, 4);
  assert.deepEqual(outcomes.filter((item) => item.status === 'malformed').map((item) => item.line), [2, 3]);

  const summary = summarizeHistory(outcomes);
  assert.equal(summary.samples, 2);
  assert.equal(summary.malformed, 2);
  assert.equal(summary.by_model.a.average_quality, 90);
  assert.equal(summary.by_model.b.escalations, 1);
});

test('legacy Markdown outcome tables migrate to anonymous records', () => {
  const markdown = `| Date | Task class | Actual models | Estimated cost | Escalated or reworked | Effect score |
|---|---|---|---:|---|---:|
| 2026-07-01 | bugfix | codex-fast | 0.12 | yes | 4 |
`;
  const outcomes = importMarkdownHistory(markdown);
  assert.equal(outcomes.length, 1);
  assert.equal(outcomes[0].schema_version, '1.0');
  assert.equal(outcomes[0].completed_at, '2026-07-01');
  assert.equal(outcomes[0].features.task_type, 'bugfix');
  assert.equal(outcomes[0].route.model_key, 'codex-fast');
  assert.equal(outcomes[0].quality_score, 80);
  assert.equal(outcomes[0].usage.estimated_cost, 0.12);
  assert.equal(outcomes[0].escalated, true);
  assert.equal(outcomes[0].final_status, 'imported');
  assert.equal(outcomes[0].human_effectiveness_score, 4);
});
