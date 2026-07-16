import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

import { SCORE_WEIGHTS, aggregateScores, scoreRun } from '../lib/scoring.mjs';
import { baseScorecard, withTempDir } from './helpers.mjs';

test('quality dimensions total 100 and cost/latency are excluded', () => {
  assert.deepEqual(SCORE_WEIGHTS, {
    correctness: 40,
    test_evidence: 20,
    security_risk: 15,
    maintainability_scope: 15,
    delivery_documentation: 10,
  });
  assert.equal(Object.values(SCORE_WEIGHTS).reduce((sum, value) => sum + value, 0), 100);

  const result = aggregateScores([baseScorecard({ cost: 999, latency_ms: 999_999 })]);
  assert.equal(result.total, 90);
  assert.equal('cost' in result.scores, false);
  assert.equal('latency_ms' in result.scores, false);
  assert.equal(result.passed, true);
  assert.equal(result.verdict, 'pass');
});

test('objective test failure overrides a perfect model score', () => {
  const perfect = baseScorecard({
    scores: {
      correctness: 40,
      testEvidence: 20,
      securityRisk: 15,
      maintainabilityScope: 15,
      deliveryDocumentation: 10,
    },
  });
  const result = aggregateScores([perfect], {
    difficulty: 'Standard',
    testsPassed: false,
  });
  assert.equal(result.total, 100);
  assert.equal(result.passed, false);
  assert.equal(result.verdict, 'repair');
  assert.match(result.reasons.join('\n'), /tests.*pass/i);
});

test('high and critical findings gate completion regardless of total', () => {
  for (const severity of ['HIGH', 'critical']) {
    const result = aggregateScores([baseScorecard({
      findings: [{ severity, message: 'Unresolved defect', file: 'src/a.mjs' }],
    })]);
    assert.equal(result.passed, false, severity);
    assert.equal(result.severe_findings.length, 1);
    assert.equal(result.severe_findings[0].severity, severity.toLowerCase());
    assert.match(result.reasons.join('\n'), /high or critical/i);
  }
});

test('score below 80 enters repair and exhausts after two attempts', () => {
  const low = baseScorecard({
    scores: {
      correctness: 30,
      testEvidence: 14,
      securityRisk: 11,
      maintainabilityScope: 10,
      deliveryDocumentation: 8,
    },
  });
  const repair = aggregateScores([low], { repairCount: 1 });
  assert.equal(repair.total, 73);
  assert.equal(repair.verdict, 'repair');
  assert.equal(repair.repair_allowed, true);

  const exhausted = aggregateScores([low], { repairCount: 2 });
  assert.equal(exhausted.passed, false);
  assert.equal(exhausted.repair_allowed, false);
  assert.equal(exhausted.verdict, 'failed');
});

test('Hard and Critical work requires two reviewers and one provider different from implementer', () => {
  const openai = baseScorecard({ reviewer: { provider: 'openai', model: 'review-a' } });
  const openaiSecond = baseScorecard({ reviewer: { provider: 'openai', model: 'review-b' } });
  const anthropic = baseScorecard({ reviewer: { provider: 'anthropic', model: 'review-c' } });

  const one = aggregateScores([openai], { difficulty: 'Hard', implementerProvider: 'openai' });
  assert.equal(one.passed, false);
  assert.equal(one.verdict, 'blocked');
  assert.equal(one.required_reviewers, 2);

  const sameProvider = aggregateScores([openai, openaiSecond], {
    difficulty: 'Critical',
    implementerProvider: 'openai',
  });
  assert.equal(sameProvider.passed, false);
  assert.equal(sameProvider.provider_independent, false);
  assert.equal(sameProvider.verdict, 'blocked');

  const independent = aggregateScores([openai, anthropic], {
    difficulty: 'Critical',
    implementerProvider: 'openai',
  });
  assert.equal(independent.passed, true);
  assert.equal(independent.provider_independent, true);
  assert.deepEqual(new Set(independent.providers), new Set(['openai', 'anthropic']));

  const unknownImplementer = aggregateScores([openai, anthropic], { difficulty: 'Hard' });
  assert.equal(unknownImplementer.passed, false, 'provider independence cannot be proved without implementer identity');

  const sameExternalProvider = aggregateScores([
    anthropic,
    baseScorecard({ reviewer: { provider: 'anthropic', model: 'review-d' } }),
  ], {
    difficulty: 'Hard',
    implementerProvider: 'openai',
  });
  assert.equal(sameExternalProvider.passed, true, 'only one reviewer provider must differ from implementer');
});

test('human 1-5 rating is optional and never gates completion', () => {
  const withoutHuman = aggregateScores([baseScorecard()]);
  const withLowHuman = aggregateScores([baseScorecard({ human_score: 1 })]);
  assert.equal(withoutHuman.passed, true);
  assert.equal(withLowHuman.passed, true);
  assert.equal(withoutHuman.total, withLowHuman.total);
});

test('Standard same-provider fallback passes but is disclosed as a downgrade', () => {
  const result = aggregateScores([baseScorecard()], {
    difficulty: 'Standard',
    implementerProvider: 'openai',
  });
  assert.equal(result.passed, true);
  assert.equal(result.provider_independent, true);
  assert.equal(result.independence_downgrade, true);
});

test('multiple reviewers aggregate conservatively using each dimension minimum', () => {
  const optimistic = baseScorecard({
    reviewer: { provider: 'openai', model: 'optimistic' },
    scores: {
      correctness: 40,
      testEvidence: 10,
      securityRisk: 15,
      maintainabilityScope: 15,
      deliveryDocumentation: 10,
    },
  });
  const skeptical = baseScorecard({
    reviewer: { provider: 'anthropic', model: 'skeptical' },
    scores: {
      correctness: 30,
      testEvidence: 20,
      securityRisk: 14,
      maintainabilityScope: 14,
      deliveryDocumentation: 9,
    },
  });
  const result = aggregateScores([optimistic, skeptical], {
    difficulty: 'Hard',
    implementerProvider: 'openai',
  });
  assert.deepEqual(result.scores, {
    correctness: 30,
    test_evidence: 10,
    security_risk: 14,
    maintainability_scope: 14,
    delivery_documentation: 9,
  });
  assert.equal(result.total, 77);
  assert.equal(result.passed, false);
});

test('run scoring derives implementer providers from the approved plan', async (t) => {
  const runDir = await withTempDir(t, 'model-router-score-run-');
  const plan = {
    difficulty: 'Hard',
    tasks: [
      { id: 'implement', role: 'implementation', provider: 'openai' },
      { id: 'review-a', role: 'review', provider: 'openai' },
      { id: 'review-b', role: 'review', provider: 'anthropic' },
    ],
  };
  const state = { repair_count: 0, max_repairs: 2 };
  for (const task of plan.tasks) {
    const taskDir = path.join(runDir, 'tasks', task.id);
    await mkdir(taskDir, { recursive: true });
    await writeFile(path.join(taskDir, 'result.json'), JSON.stringify({
      status: 'succeeded',
      tests: [{ command: 'node --test', exit_code: 0 }],
    }));
    if (task.role === 'review') {
      await writeFile(path.join(taskDir, 'review-scorecard.json'), JSON.stringify(baseScorecard({
        reviewer: { provider: 'spoofed-provider', model: 'spoofed-model' },
        verdict: 'pass',
      })));
    }
  }
  const result = await scoreRun(runDir, { plan, state });
  assert.equal(result.passed, true);
  assert.deepEqual(result.implementer_providers, ['openai']);
  assert.equal(result.provider_independent, true);
});
