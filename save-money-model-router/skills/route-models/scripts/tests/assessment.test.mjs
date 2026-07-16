import assert from 'node:assert/strict';
import test from 'node:test';

import {
  DIMENSIONS,
  canonicalize,
  classifyDifficulty,
  planHash,
  scoreAssessment,
} from '../lib/assessment.mjs';
import { baseAssessment } from './helpers.mjs';

test('difficulty thresholds include every boundary', () => {
  const cases = [
    [0, 'Tiny'],
    [5, 'Tiny'],
    [6, 'Standard'],
    [10, 'Standard'],
    [11, 'Hard'],
    [16, 'Hard'],
    [17, 'Critical'],
    [24, 'Critical'],
  ];
  for (const [total, expected] of cases) {
    assert.equal(classifyDifficulty(total), expected, `total ${total}`);
  }
});

test('assessment has exactly eight bounded dimensions and sums them', () => {
  assert.equal(DIMENSIONS.length, 8);
  assert.equal(new Set(DIMENSIONS).size, 8);

  const scores = baseAssessment(1);
  const assessment = scoreAssessment(scores);
  assert.equal(assessment.total, 8);
  assert.equal(classifyDifficulty(assessment), 'Standard');

  assert.throws(() => scoreAssessment({ ...scores, ambiguity: -1 }), /integer from 0 to 3/i);
  assert.throws(() => scoreAssessment({ ...scores, ambiguity: 4 }), /integer from 0 to 3/i);
  assert.throws(() => scoreAssessment({ ...scores, ambiguity: 1.5 }), /integer from 0 to 3/i);
});

test('critical risk overrides a low numeric score', () => {
  assert.equal(classifyDifficulty(2, { forceCritical: true }), 'Critical');
  assert.equal(classifyDifficulty(2, { irreversible: true }), 'Critical');
  assert.equal(
    classifyDifficulty(2, { scores: { security_data_risk: 3 } }),
    'Critical',
  );

  const assessment = scoreAssessment({
    ...baseAssessment(0),
    security_data_risk: 3,
  });
  assert.equal(assessment.total, 3);
  assert.equal(classifyDifficulty(assessment), 'Critical');

  assert.equal(scoreAssessment({ task: 'Perform an irreversible destructive production migration' }).difficulty, 'Critical');
  for (const risk of ['secrets', 'sensitive_data', 'destructive_data_handling', 'authentication', 'payment']) {
    assert.equal(scoreAssessment({ risks: { [risk]: 3 } }).difficulty, 'Critical', risk);
  }
});

test('canonical plan hashes ignore object key order but detect drift', () => {
  const approved = {
    summary: 'Implement feature',
    tasks: [
      { id: 'implementation', paths: ['src/a.mjs'], role: 'implementation' },
      { id: 'verification', dependsOn: ['implementation'], role: 'testing' },
    ],
    constraints: { maxRepairs: 2, integrate: true },
  };
  const reordered = {
    constraints: { integrate: true, maxRepairs: 2 },
    tasks: [
      { paths: ['src/a.mjs'], role: 'implementation', id: 'implementation' },
      { role: 'testing', dependsOn: ['implementation'], id: 'verification' },
    ],
    summary: 'Implement feature',
  };
  const drifted = structuredClone(approved);
  drifted.constraints.maxRepairs = 3;

  assert.equal(canonicalize(approved), canonicalize(reordered));
  assert.equal(planHash(approved), planHash(reordered));
  assert.notEqual(planHash(approved), planHash(drifted));
  assert.match(planHash(approved), /^[a-f0-9]{64}$/);
});
