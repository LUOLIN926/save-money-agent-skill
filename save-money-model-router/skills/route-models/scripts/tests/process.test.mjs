import assert from 'node:assert/strict';
import { access, readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

import {
  ProcessExecutionError,
  TransientProcessError,
  parseJsonLines,
  runProcess,
} from '../lib/process.mjs';
import { fixturePath, withTempDir } from './helpers.mjs';

test('JSONL parsing keeps valid events around malformed and partial records', () => {
  const parsed = parseJsonLines([
    JSON.stringify({ type: 'started', session: 'abc' }),
    '{"type":"broken"',
    'not-json',
    JSON.stringify({ type: 'result', status: 'completed' }),
    JSON.stringify({ type: 'partial-but-valid' }),
  ].join('\n'));
  assert.deepEqual(parsed.events.map((event) => event.type), ['started', 'result', 'partial-but-valid']);
  assert.equal(parsed.malformed.length, 2);
  assert.ok(parsed.malformed.every((entry) => typeof entry.error === 'string'));

  const incomplete = parseJsonLines('{"type":"truncated"', { parseRemainder: true });
  assert.equal(incomplete.events.length, 0);
  assert.equal(incomplete.malformed.length, 1);
  assert.equal(incomplete.malformed[0].partial, true);
});

test('process arguments remain literal and are never interpreted by a shell', async () => {
  const payloads = [
    '$(touch /tmp/model-router-injection)',
    '`whoami`',
    'hello; exit 99',
    'a && b',
  ];
  const result = await runProcess(process.execPath, [fixturePath, '--mode', 'echo-args', '--', ...payloads]);
  const parsed = parseJsonLines(result.stdout);
  assert.deepEqual(parsed.events[0].args, payloads);
});

test('timeout terminates a child and reports a transient failure', async () => {
  const started = Date.now();
  await assert.rejects(
    runProcess(process.execPath, [fixturePath, '--mode', 'hang'], {
      timeoutMs: 100,
      killGraceMs: 100,
    }),
    (error) => {
      assert.ok(error instanceof TransientProcessError);
      assert.equal(error.code, 'ETIMEDOUT');
      assert.equal(error.timedOut, true);
      assert.match(error.stdout, /hanging-session/);
      return true;
    },
  );
  assert.ok(Date.now() - started < 2_000, 'timeout should not leave the child running');
});

test('AbortSignal cancels a running child and preserves cancellation evidence', async (t) => {
  const root = await withTempDir(t);
  const signalFile = path.join(root, 'signal.txt');
  const controller = new AbortController();
  const execution = runProcess(process.execPath, [
    fixturePath,
    '--mode', 'cancel-aware',
    '--signal-file', signalFile,
  ], {
    signal: controller.signal,
    killGraceMs: 500,
  });
  setTimeout(() => controller.abort(), 100);

  await assert.rejects(execution, (error) => {
    assert.ok(error instanceof ProcessExecutionError);
    assert.equal(error.code, 'ABORT_ERR');
    assert.equal(error.cancelled, true);
    assert.match(error.stdout, /cancel-session/);
    return true;
  });
  await access(signalFile);
  assert.equal(await readFile(signalFile, 'utf8'), 'SIGTERM');
});

test('one transient launch/execution failure is retried exactly once', async (t) => {
  const root = await withTempDir(t);
  const stateFile = path.join(root, 'attempts.txt');
  const retries = [];
  const result = await runProcess(process.execPath, [
    fixturePath,
    '--mode', 'transient-once',
    '--state', stateFile,
  ], {
    retries: 1,
    onRetry: (event) => retries.push(event),
  });
  assert.equal(await readFile(stateFile, 'utf8'), '2');
  assert.equal(retries.length, 1);
  assert.equal(retries[0].attempt, 1);
  assert.equal(parseJsonLines(result.stdout).events[0].attempts, 2);
});

test('non-transient failures are not retried', async () => {
  let retryCount = 0;
  await assert.rejects(
    runProcess(process.execPath, [fixturePath, '--mode', 'fail', '--exit-code', '2'], {
      retries: 1,
      onRetry: () => { retryCount += 1; },
    }),
    (error) => error instanceof ProcessExecutionError && error.exitCode === 2,
  );
  assert.equal(retryCount, 0);
});

test('missing executables fail as unavailable rather than hanging', async () => {
  await assert.rejects(
    runProcess('definitely-missing-model-router-executable-019f662d', [], { timeoutMs: 500 }),
    (error) => {
      assert.ok(error instanceof ProcessExecutionError);
      assert.equal(error.code, 'ENOENT');
      return true;
    },
  );
});
