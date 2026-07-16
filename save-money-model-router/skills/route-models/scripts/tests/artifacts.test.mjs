import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

import { redactSecrets, writeTaskArtifacts } from '../lib/artifacts.mjs';
import { withTempDir } from './helpers.mjs';

test('redaction removes credential values recursively without mutating input', () => {
  const fakeOpenAiKey = ['sk', 'proj', 'abcdefghijklmnop'].join('-');
  const fakeBearer = ['bearer', 'token', 'value'].join('-');
  const source = {
    prompt: `use api_key=super-secret-value and Authorization: Bearer ${fakeBearer}`,
    nested: {
      password: 'hunter2',
      url: 'https://example.invalid/?token=query-secret&safe=yes',
    },
    headers: { authorization: 'Bearer header-secret' },
    env: { OPENAI_API_KEY: fakeOpenAiKey },
  };
  const redacted = redactSecrets(source);
  const serialized = JSON.stringify(redacted);

  for (const secret of [
    'super-secret-value',
    fakeBearer,
    'hunter2',
    'query-secret',
    'header-secret',
    fakeOpenAiKey,
  ]) {
    assert.equal(serialized.includes(secret), false, `leaked ${secret}`);
  }
  assert.equal(redacted.nested.url.includes('safe=yes'), true);
  assert.equal(source.nested.password, 'hunter2');
  assert.equal(source.headers.authorization, 'Bearer header-secret');
});

test('redaction handles repeated and circular references safely', () => {
  const shared = { api_key: 'shared-secret' };
  const value = { first: shared, second: shared };
  value.self = value;
  const redacted = redactSecrets(value);
  assert.equal(redacted.first.api_key, '[REDACTED]');
  assert.equal(redacted.second, '[CIRCULAR]');
  assert.equal(redacted.self, '[CIRCULAR]');
});

test('task artifact bundle contains the required machine and human contracts', async (t) => {
  const root = await withTempDir(t);
  const secret = ['sk', 'proj', 'abcdefghijklmnop'].join('-');
  const taskDir = await writeTaskArtifacts(root, {
    id: 'implement-core',
    title: 'Implement core',
    objective: `Add the feature with ${secret}`,
    decisions: ['Use ESM'],
    context: 'Node.js 18.18+',
    in_scope: ['src/**'],
    out_of_scope: ['deployment'],
    allowed_paths: ['src/**'],
    interface_constraints: ['No dependencies'],
    depends_on: [],
    acceptance_criteria: ['Tests pass'],
    permissions: ['Write only in worktree'],
    escalation_conditions: ['Stop on credentials'],
    test_plan: {
      commands: ['node --test'],
      levels: ['unit'],
      scenarios: ['failure exit'],
      evidence: ['exit code and output'],
    },
  });

  const required = [
    'task.json',
    'task-brief.md',
    'test-plan.md',
    'result.json',
    'delivery-report.md',
    'review-scorecard.json',
    'review-scorecard.md',
  ];
  const contents = await Promise.all(required.map((name) => readFile(path.join(taskDir, name), 'utf8')));
  for (let index = 0; index < required.length; index += 1) {
    assert.ok(contents[index].length > 0, `${required[index]} is empty`);
    assert.equal(contents[index].includes(secret), false, `${required[index]} leaked a secret`);
  }

  const task = JSON.parse(contents[0]);
  const result = JSON.parse(contents[3]);
  const scorecard = JSON.parse(contents[5]);
  assert.equal(task.id, 'implement-core');
  assert.equal(result.task_id, 'implement-core');
  assert.equal(result.status, 'pending');
  assert.equal(scorecard.task_id, 'implement-core');
  assert.match(contents[1], /Allowed paths/);
  assert.match(contents[2], /Do not invent passing results/i);
});

test('task ids cannot escape the run directory', async (t) => {
  const root = await withTempDir(t);
  await assert.rejects(
    writeTaskArtifacts(root, { id: '../../escape', objective: 'bad' }),
    /invalid task id/i,
  );
});
