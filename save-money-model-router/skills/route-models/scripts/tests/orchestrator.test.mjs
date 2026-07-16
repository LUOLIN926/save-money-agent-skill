import assert from 'node:assert/strict';
import { access, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

import { planHash } from '../lib/assessment.mjs';
import {
  cancelRun,
  getRunStatus,
  normalizeTasks,
  prepareRun,
  runPreparedRun,
} from '../lib/orchestrator.mjs';
import { createGitRepository, fixturePath, git, withTempDir } from './helpers.mjs';

const readOnlyPlan = () => ({
  summary: 'Inspect a repository without mutation',
  history: { global_enabled: false },
  catalog: {
    version: '2.0',
    executors: [{
      executor_key: 'generic',
      adapter: 'generic',
      command: process.execPath,
      args: [fixturePath, '--mode', 'review-pass'],
      output_format: 'jsonl',
      availability: 'enabled',
    }],
    models: [{
      model_key: 'fixture-reviewer',
      executor_key: 'generic',
      model: 'fixture-reviewer',
      provider: 'fixture',
      availability: 'enabled',
    }],
    routing_policy: {},
    outcome_schema: {},
  },
  tasks: [{
    id: 'inspect',
    role: 'reviewer',
    read_only: true,
    executor_key: 'generic',
    model: 'fixture-reviewer',
    provider: 'fixture',
    objective: 'Inspect and report',
    allowed_paths: ['src'],
    acceptance_criteria: ['Report evidence'],
    test_plan: { commands: [], levels: ['review'] },
  }],
});

test('prepare rejects approval drift before creating run artifacts', async (t) => {
  const root = await withTempDir(t);
  const plan = readOnlyPlan();
  const planHolder = await withTempDir(t, 'model-router-plan-');
  const planFile = path.join(planHolder, 'plan.json');
  await writeFile(planFile, JSON.stringify(plan));
  await assert.rejects(
    prepareRun(planFile, '0'.repeat(64), { root, runId: 'drift-run' }),
    /approved plan hash mismatch/i,
  );
  await assert.rejects(access(path.join(root, '.agent-routing')), /ENOENT/);
});

test('declared plan hash drift is rejected even when approval matches content', async (t) => {
  const root = await withTempDir(t);
  const plan = { ...readOnlyPlan(), plan_hash: 'f'.repeat(64) };
  const approved = planHash(plan);
  const planFile = path.join(root, 'plan.json');
  await writeFile(planFile, JSON.stringify(plan));
  await assert.rejects(
    prepareRun(planFile, approved, { root, runId: 'declared-drift' }),
    /plan hash drift/i,
  );
});

test('approved read-only plan prepares the complete handoff bundle and status', async (t) => {
  const root = await withTempDir(t);
  const plan = readOnlyPlan();
  const approved = planHash(plan);
  const planFile = path.join(root, 'plan.json');
  await writeFile(planFile, JSON.stringify(plan));
  const prepared = await prepareRun(planFile, approved, {
    root,
    runId: 'approved-run',
  });
  assert.equal(prepared.plan_hash, approved);
  assert.equal(prepared.state.status, 'prepared');
  assert.equal(prepared.state.repository, null);
  assert.equal(prepared.state.tasks.inspect.worktree, null);

  for (const relative of [
    'plan.json',
    'approved-plan.json',
    'approved-runtime-plan.json',
    'state.json',
    'events.jsonl',
    'tasks/inspect/task.json',
    'tasks/inspect/task-brief.md',
    'tasks/inspect/test-plan.md',
    'tasks/inspect/result.json',
    'tasks/inspect/delivery-report.md',
    'tasks/inspect/review-scorecard.json',
    'tasks/inspect/review-scorecard.md',
  ]) {
    await access(path.join(prepared.run_dir, relative));
  }
  const stored = JSON.parse(await readFile(path.join(prepared.run_dir, 'plan.json'), 'utf8'));
  assert.equal(stored.plan_hash, approved);
  assert.equal(stored.tasks[0].role, 'review');
  assert.equal(stored.tasks[0].read_only, true);

  const status = await getRunStatus(root, 'approved-run');
  assert.equal(status.status, 'prepared');
  assert.deepEqual(status.task_counts, { pending: 1 });
});

test('cancel preserves prepared evidence and marks the run terminal', async (t) => {
  const root = await withTempDir(t);
  const plan = readOnlyPlan();
  const planFile = path.join(root, 'plan.json');
  await writeFile(planFile, JSON.stringify(plan));
  const prepared = await prepareRun(planFile, planHash(plan), {
    root,
    runId: 'cancel-run',
  });
  const cancelled = await cancelRun(root, 'cancel-run');
  assert.equal(cancelled.state.status, 'cancelled');
  assert.equal(cancelled.state.cancel_requested, true);
  await access(path.join(prepared.run_dir, 'cancel.requested'));
  await access(path.join(prepared.run_dir, 'tasks/inspect/task.json'));
  const events = await readFile(path.join(prepared.run_dir, 'events.jsonl'), 'utf8');
  assert.match(events, /run\.cancel_requested/);
});

test('resume reopens a cancelled run with incomplete tasks and preserves approval evidence', async (t) => {
  const root = await withTempDir(t);
  const plan = readOnlyPlan();
  const planFile = path.join(root, 'plan.json');
  await writeFile(planFile, JSON.stringify(plan));
  const prepared = await prepareRun(planFile, planHash(plan), {
    root,
    runId: 'resume-cancelled',
  });
  await cancelRun(root, prepared.run_id);
  const resumed = await runPreparedRun(root, prepared.run_id, { resume: true });
  assert.equal(resumed.state.status, 'completed', resumed.state.reason);
  assert.equal(resumed.state.tasks.inspect.attempts, 1);
  const events = await readFile(path.join(prepared.run_dir, 'events.jsonl'), 'utf8');
  assert.match(events, /run\.reopened/);
  await access(path.join(prepared.run_dir, 'approved-plan.json'));
  const projectOutcome = await readFile(path.join(prepared.run_dir, 'outcome.jsonl'), 'utf8');
  assert.match(projectOutcome, /fixture-reviewer/);
});

test('task DAG validation rejects unknown dependencies and cycles', () => {
  assert.throws(() => normalizeTasks({ tasks: [
    { id: 'a', depends_on: ['missing'] },
  ] }), /unknown dependency/i);
  assert.throws(() => normalizeTasks({ tasks: [
    { id: 'a', depends_on: ['b'] },
    { id: 'b', depends_on: ['a'] },
  ] }), /cycle/i);
  assert.throws(() => normalizeTasks({ tasks: [
    { id: 'same' },
    { id: 'same' },
  ] }), /duplicate task id/i);
});

test('dependent reviewer sees candidate commit while user branch stays unchanged', async (t) => {
  const root = await createGitRepository(t);
  const originalHead = await git(root, 'rev-parse', 'HEAD');
  const plan = {
    assessment: { difficulty: 'Standard', risks: {} },
    history: { global_enabled: false },
    catalog: {
      version: '2.0',
      executors: [
        {
          executor_key: 'fixture-impl',
          adapter: 'generic',
          command: process.execPath,
          args: [fixturePath, '--mode', 'implement-file', '--worktree', '{worktree}'],
          output_format: 'jsonl',
          availability: 'enabled',
        },
        {
          executor_key: 'fixture-review',
          adapter: 'generic',
          command: process.execPath,
          args: [fixturePath, '--mode', 'review-file', '--worktree', '{worktree}'],
          output_format: 'jsonl',
          availability: 'enabled',
        },
      ],
      models: [
        {
          model_key: 'fixture-implementer',
          executor_key: 'fixture-impl',
          model: 'fixture-implementer',
          provider: 'fixture-a',
          availability: 'enabled',
        },
        {
          model_key: 'fixture-reviewer',
          executor_key: 'fixture-review',
          model: 'fixture-reviewer',
          provider: 'fixture-b',
          availability: 'enabled',
        },
      ],
      routing_policy: {},
      outcome_schema: {},
    },
    tasks: [
      {
        id: 'implement',
        role: 'implementer',
        objective: 'Create the candidate file',
        acceptance_criteria: ['Candidate file is committed'],
        allowed_paths: ['src/**'],
        executor_key: 'fixture-impl',
        model_key: 'fixture-implementer',
        model: 'fixture-implementer',
        provider: 'fixture-a',
        required_checks: [],
      },
      {
        id: 'review',
        role: 'reviewer',
        read_only: true,
        objective: 'Review the candidate file',
        acceptance_criteria: ['Candidate file is visible and scored'],
        allowed_paths: ['src/**'],
        depends_on: ['implement'],
        executor_key: 'fixture-review',
        model_key: 'fixture-reviewer',
        model: 'fixture-reviewer',
        provider: 'fixture-b',
        required_checks: [],
      },
    ],
    integration_checks: [
      { id: 'candidate-visible', argv: [process.execPath, '-e', "require('fs').accessSync('src/candidate.txt')"] },
    ],
  };
  const planHolder = await withTempDir(t, 'candidate-plan-');
  const planFile = path.join(planHolder, 'plan.json');
  await writeFile(planFile, JSON.stringify(plan));
  const prepared = await prepareRun(planFile, planHash(plan), { root, runId: 'candidate-review' });
  const completed = await runPreparedRun(root, prepared.run_id);

  assert.equal(completed.state.status, 'completed', completed.state.reason);
  assert.equal(await git(root, 'rev-parse', 'HEAD'), originalHead);
  await assert.rejects(access(path.join(root, 'src', 'candidate.txt')), /ENOENT/);
  const evidence = await readFile(path.join(prepared.run_dir, 'tasks', 'review', 'evidence-package.md'), 'utf8');
  assert.match(evidence, /candidate\.txt/);
  assert.doesNotMatch(evidence, /fixture-a|fixture-implementer/);
  await access(path.join(prepared.run_dir, 'tasks', 'implement', 'executor-events.jsonl'));
  await access(path.join(prepared.run_dir, 'tasks', 'implement', 'executor-stdout.log'));
  await access(path.join(prepared.run_dir, 'tasks', 'review', 'executor-stderr.log'));
  const integration = JSON.parse(await readFile(path.join(prepared.run_dir, 'integration-result.json'), 'utf8'));
  assert.equal(integration.passed, true);
});

test('runtime plan drift is rejected before execution', async (t) => {
  const root = await withTempDir(t);
  const plan = readOnlyPlan();
  const planFile = path.join(root, 'plan.json');
  await writeFile(planFile, JSON.stringify(plan));
  const prepared = await prepareRun(planFile, planHash(plan), { root, runId: 'runtime-drift' });
  const storedPath = path.join(prepared.run_dir, 'plan.json');
  const stored = JSON.parse(await readFile(storedPath, 'utf8'));
  stored.tasks[0].allowed_paths = ['.'];
  await writeFile(storedPath, JSON.stringify(stored));
  await assert.rejects(getRunStatus(root, prepared.run_id), /run plan drift/i);
});

test('prepare rejects catalog models that lack approved runtime access evidence', async (t) => {
  const root = await withTempDir(t);
  const plan = readOnlyPlan();
  plan.catalog.models[0].availability = 'probe';
  const planFile = path.join(root, 'plan.json');
  await writeFile(planFile, JSON.stringify(plan));
  await assert.rejects(
    prepareRun(planFile, planHash(plan), { root, runId: 'missing-model-evidence' }),
    /lacks approved runtime access evidence/i,
  );
  await assert.rejects(access(path.join(root, '.agent-routing')), /ENOENT/);
});

test('automatic scoring performs one repair cycle and completes in isolated integration', async (t) => {
  const root = await createGitRepository(t);
  const originalHead = await git(root, 'rev-parse', 'HEAD');
  const attemptFile = path.join(await withTempDir(t, 'repair-state-'), 'attempt.txt');
  const plan = {
    assessment: { difficulty: 'Standard', risks: {} },
    history: { global_enabled: false },
    catalog: {
      version: '2.0',
      executors: [
        {
          executor_key: 'fixture-impl',
          adapter: 'generic',
          command: process.execPath,
          args: [fixturePath, '--mode', 'implement-cycle', '--worktree', '{worktree}', '--state', attemptFile],
          output_format: 'jsonl',
          availability: 'enabled',
        },
        {
          executor_key: 'fixture-review',
          adapter: 'generic',
          command: process.execPath,
          args: [fixturePath, '--mode', 'review-cycle', '--worktree', '{worktree}'],
          output_format: 'jsonl',
          availability: 'enabled',
        },
      ],
      models: [
        {
          model_key: 'fixture-implementer',
          executor_key: 'fixture-impl',
          model: 'fixture-implementer',
          provider: 'fixture-a',
          availability: 'enabled',
        },
        {
          model_key: 'fixture-reviewer',
          executor_key: 'fixture-review',
          model: 'fixture-reviewer',
          provider: 'fixture-b',
          availability: 'enabled',
        },
      ],
      routing_policy: {},
      outcome_schema: {},
    },
    tasks: [
      {
        id: 'implement',
        role: 'implementer',
        objective: 'Create and repair the candidate file',
        acceptance_criteria: ['Second attempt is committed'],
        allowed_paths: ['src/**'],
        executor_key: 'fixture-impl',
        model_key: 'fixture-implementer',
        model: 'fixture-implementer',
        provider: 'fixture-a',
        required_checks: [],
      },
      {
        id: 'review',
        role: 'reviewer',
        read_only: true,
        objective: 'Require one repair, then approve',
        acceptance_criteria: ['Second candidate attempt is visible'],
        allowed_paths: ['src/**'],
        depends_on: ['implement'],
        executor_key: 'fixture-review',
        model_key: 'fixture-reviewer',
        model: 'fixture-reviewer',
        provider: 'fixture-b',
        required_checks: [],
      },
    ],
    integration_checks: [
      { id: 'repaired-candidate', argv: [process.execPath, '-e', "const v=require('fs').readFileSync('src/candidate.txt','utf8');if(!v.includes('candidate-attempt-2'))process.exit(1)"] },
    ],
  };
  const planHolder = await withTempDir(t, 'repair-plan-');
  const planFile = path.join(planHolder, 'plan.json');
  await writeFile(planFile, JSON.stringify(plan));
  const prepared = await prepareRun(planFile, planHash(plan), { root, runId: 'repair-once' });
  const completed = await runPreparedRun(root, prepared.run_id);

  assert.equal(completed.state.status, 'completed', completed.state.reason);
  assert.equal(completed.state.repair_count, 1);
  assert.equal(completed.score.total, 100);
  assert.equal(await readFile(attemptFile, 'utf8'), '2');
  assert.equal(await git(root, 'rev-parse', 'HEAD'), originalHead);
  await assert.rejects(access(path.join(root, 'src', 'candidate.txt')), /ENOENT/);
});
