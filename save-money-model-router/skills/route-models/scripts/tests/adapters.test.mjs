import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  GenericAdapter,
  createAdapters,
  probeAdapters,
  rejectUnsafeGenericConfig,
} from '../lib/adapters.mjs';
import { loadCatalog } from '../lib/catalog.mjs';
import { fixturePath } from './helpers.mjs';

test('generic executor configuration rejects shell-like templates and malformed placeholders', () => {
  const valid = {
    executor_key: 'fixture',
    type: 'generic',
    command: process.execPath,
    args: [fixturePath, '--mode', 'echo-args', '--', '{task_file}'],
    output_format: 'jsonl',
  };
  assert.equal(rejectUnsafeGenericConfig(valid), true);
  assert.equal(rejectUnsafeGenericConfig({
    ...valid,
    args: [
      '{prompt_file}',
      '{task_file}',
      '{result_file}',
      '{schema_file}',
      '{worktree}',
      '{session_id}',
      '{model}',
    ],
  }), true);

  assert.throws(
    () => rejectUnsafeGenericConfig({ ...valid, args: '--model {model}' }),
    /args must be an array/i,
  );
  assert.throws(
    () => rejectUnsafeGenericConfig({ ...valid, args: ['--task', '{task_file}; rm -rf .'] }),
    /unsafe generic argument/i,
  );
  assert.throws(
    () => rejectUnsafeGenericConfig({ ...valid, args: ['{unknown}'] }),
    /unsupported generic placeholder/i,
  );
  assert.throws(
    () => rejectUnsafeGenericConfig({ ...valid, args: ['{task_file'] }),
    /malformed generic placeholder/i,
  );
  assert.throws(
    () => rejectUnsafeGenericConfig({ ...valid, output_format: 'yaml' }),
    /output_format/i,
  );
  assert.throws(
    () => rejectUnsafeGenericConfig({ ...valid, command: 'relative-agent' }),
    /absolute path/i,
  );
});

test('generic placeholders map only to explicit artifact and execution values', () => {
  const adapter = new GenericAdapter({
    executor_key: 'fixture',
    type: 'generic',
    command: process.execPath,
    args: [
      '{prompt_file}',
      '{task_file}',
      '{result_file}',
      '{schema_file}',
      '{worktree}',
      '{session_id}',
      '{model}',
    ],
    output_format: 'jsonl',
  });
  const command = adapter.buildCommand({
    promptFile: '/tmp/prompt.md',
    taskFile: '/tmp/task.json',
    resultFile: '/tmp/result.json',
    outputSchemaPath: '/tmp/schema.json',
    cwd: '/tmp/worktree',
    sessionId: 'session-1',
    model: 'model-1',
  });
  assert.deepEqual(command.args, [
    '/tmp/prompt.md',
    '/tmp/task.json',
    '/tmp/result.json',
    '/tmp/schema.json',
    '/tmp/worktree',
    'session-1',
    'model-1',
  ]);
});

test('runtime prompt metacharacters stay a single literal argv value', async () => {
  const adapter = new GenericAdapter({
    executor_key: 'fixture',
    type: 'generic',
    command: process.execPath,
    args: [fixturePath, '--mode', 'echo-args', '--', '{task_file}'],
    output_format: 'jsonl',
  });
  const payload = '$(touch /tmp/never-created); `whoami` && exit 99';
  const execution = await adapter.start({ taskFile: payload, timeoutMs: 2_000 });
  assert.equal(execution.events.length, 1);
  assert.deepEqual(execution.events[0].args, [payload]);
  assert.deepEqual(JSON.parse(adapter.collectResult(execution)), execution.events[0]);
});

test('generic JSONL adapter preserves valid partial results and reports malformed lines', async () => {
  const adapter = new GenericAdapter({
    executor_key: 'fixture',
    type: 'generic',
    command: process.execPath,
    args: [fixturePath, '--mode', 'malformed-jsonl'],
    output_format: 'jsonl',
  });
  const execution = await adapter.start({ timeoutMs: 2_000 });
  assert.deepEqual(execution.events.map((event) => event.type), ['started', 'result']);
  assert.equal(execution.malformed.length, 2);
  assert.equal(execution.events.at(-1).status, 'completed');
});

test('doctor-style probing marks a missing executor disabled instead of throwing', async () => {
  const adapters = createAdapters({
    executors: [{
      executor_key: 'missing',
      type: 'generic',
      command: '/definitely-missing-model-router-executor-019f662d',
      args: [],
      output_format: 'text',
      availability: 'enabled',
    }],
  });
  const probes = await probeAdapters(adapters);
  assert.equal(probes.length, 1);
  assert.deepEqual(probes[0], {
    executor_key: 'missing',
    adapter: 'generic',
    command: '/definitely-missing-model-router-executor-019f662d',
    available: false,
    eligible: false,
    version: null,
    authentication: 'unverified',
    reason: 'not_installed',
    error: probes[0].error,
  });
  assert.match(probes[0].error, /unable to run|not found|enoent/i);
});

test('manual executor profiles probe as available but remain ineligible', async () => {
  const adapter = new GenericAdapter({
    executor_key: 'manual-profile',
    type: 'generic',
    command: process.execPath,
    version_args: ['--version'],
    args: [],
    availability: 'manual',
  });
  const probe = await adapter.probe();
  assert.equal(probe.available, true);
  assert.equal(probe.eligible, false);
  assert.equal(probe.reason, 'manual_configuration_required');
  assert.match(probe.version, /^\d+\.\d+/);
});

test('bundled unconfigured generic executor stays manual after catalog normalization', async () => {
  const catalogPath = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../../references/model-catalog.json',
  );
  const catalog = await loadCatalog(catalogPath);
  const adapter = createAdapters(catalog).get('generic');
  const probe = await adapter.probe();
  assert.deepEqual(probe, {
    executor_key: 'generic',
    adapter: 'generic',
    command: null,
    available: false,
    eligible: false,
    version: null,
    reason: 'manual_configuration_required',
  });
});
