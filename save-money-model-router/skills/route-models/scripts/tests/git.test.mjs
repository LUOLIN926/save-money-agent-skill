import assert from 'node:assert/strict';
import { access, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

import {
  collectWorktreeResult,
  createIntegrationWorktree,
  createTaskWorktree,
  currentBranch,
  currentHead,
  integrateCommits,
  isWorkingTreeClean,
} from '../lib/git.mjs';
import { configureGitIdentity, git, withTempDir } from './helpers.mjs';

async function repositoryFixture(t) {
  const root = await withTempDir(t, 'model-router-worktree-');
  const repository = path.join(root, 'repository');
  const worktreeRoot = path.join(root, 'worktrees');
  await mkdir(repository);
  await git(repository, 'init', '--initial-branch=main');
  await configureGitIdentity(repository);
  await writeFile(path.join(repository, 'README.md'), '# fixture\n');
  await git(repository, 'add', 'README.md');
  await git(repository, 'commit', '-m', 'initial fixture');
  return { root, repository, worktreeRoot };
}

test('writer worktree is isolated and never switches or edits the user branch', async (t) => {
  const { repository, worktreeRoot } = await repositoryFixture(t);
  const originalBranch = await currentBranch(repository);
  const originalHead = await currentHead(repository);
  assert.equal(originalBranch, 'main');
  assert.equal(await isWorkingTreeClean(repository), true);

  const task = await createTaskWorktree(repository, {
    runId: 'run-123',
    taskId: 'implementation',
    worktreeRoot,
  });
  assert.equal(task.branch, 'codex/orchestrator/run-123/task-implementation');
  assert.equal(task.base_commit, originalHead);
  assert.equal(await currentBranch(repository), originalBranch);
  assert.equal(await currentHead(repository), originalHead);

  await writeFile(path.join(task.worktree, 'feature.mjs'), 'export const value = 1;\n');
  await git(task.worktree, 'add', 'feature.mjs');
  await git(task.worktree, 'commit', '-m', 'add isolated feature');
  const workerHead = await currentHead(task.worktree);
  assert.notEqual(workerHead, originalHead);
  assert.equal(await currentBranch(repository), 'main');
  assert.equal(await currentHead(repository), originalHead);
  await assert.rejects(access(path.join(repository, 'feature.mjs')), /ENOENT/);

  const collected = await collectWorktreeResult(task.worktree, originalHead);
  assert.equal(collected.commit, workerHead);
  assert.match(collected.patch, /feature\.mjs/);
  assert.equal(await isWorkingTreeClean(repository), true);
});

test('multiple worker and integration branches remain namespaced to one run', async (t) => {
  const { repository, worktreeRoot } = await repositoryFixture(t);
  const first = await createTaskWorktree(repository, {
    runId: 'run-parallel',
    taskId: 'first',
    worktreeRoot,
  });
  const second = await createTaskWorktree(repository, {
    runId: 'run-parallel',
    taskId: 'second',
    worktreeRoot,
  });
  const integration = await createIntegrationWorktree(repository, {
    runId: 'run-parallel',
    worktreeRoot,
  });

  assert.notEqual(first.worktree, second.worktree);
  assert.notEqual(first.branch, second.branch);
  assert.equal(integration.branch, 'codex/orchestrator/run-parallel/integration');
  assert.equal(await currentBranch(first.worktree), first.branch);
  assert.equal(await currentBranch(second.worktree), second.branch);
  assert.equal(await currentBranch(integration.worktree), integration.branch);
  assert.equal(await currentBranch(repository), 'main');
});

test('worktree ids and custom branches cannot escape the orchestrator namespace', async (t) => {
  const { repository, worktreeRoot } = await repositoryFixture(t);
  await assert.rejects(
    createTaskWorktree(repository, {
      runId: '../escape',
      taskId: 'task',
      worktreeRoot,
    }),
    /invalid run id/i,
  );
  await assert.rejects(
    createTaskWorktree(repository, {
      runId: 'safe-run',
      taskId: '../../escape',
      worktreeRoot,
    }),
    /invalid task id/i,
  );
  await assert.rejects(
    createTaskWorktree(repository, {
      runId: 'safe-run',
      taskId: 'task',
      branch: 'main',
      worktreeRoot,
    }),
    /branch.*prefix/i,
  );
  assert.equal(await currentBranch(repository), 'main');
});

test('dirty paths are detectable before planning depends on uncommitted changes', async (t) => {
  const { repository } = await repositoryFixture(t);
  await writeFile(path.join(repository, 'tracked.txt'), 'untracked dependency\n');
  assert.equal(await isWorkingTreeClean(repository), false);
  assert.equal(await isWorkingTreeClean(repository, ['README.md']), true);
  assert.equal(await isWorkingTreeClean(repository, ['tracked.txt']), false);
  await assert.rejects(
    isWorkingTreeClean(repository, ['../../outside']),
    /escapes repository/i,
  );
});

test('verified commits integrate only into the integration worktree', async (t) => {
  const { repository, worktreeRoot } = await repositoryFixture(t);
  const originalHead = await currentHead(repository);
  const worker = await createTaskWorktree(repository, {
    runId: 'run-integrate',
    taskId: 'worker',
    worktreeRoot,
  });
  await writeFile(path.join(worker.worktree, 'verified.mjs'), 'export const verified = true;\n');
  await git(worker.worktree, 'add', 'verified.mjs');
  await git(worker.worktree, 'commit', '-m', 'verified change');
  const verifiedCommit = await currentHead(worker.worktree);

  const integration = await createIntegrationWorktree(repository, {
    runId: 'run-integrate',
    worktreeRoot,
  });
  const result = await integrateCommits(integration.worktree, [verifiedCommit]);
  assert.equal(result.blocked, false);
  assert.deepEqual(result.integrated, [verifiedCommit]);
  await access(path.join(integration.worktree, 'verified.mjs'));
  await assert.rejects(access(path.join(repository, 'verified.mjs')), /ENOENT/);
  assert.equal(await currentBranch(repository), 'main');
  assert.equal(await currentHead(repository), originalHead);
});

test('integration conflict aborts cleanly and leaves the user worktree untouched', async (t) => {
  const { repository, worktreeRoot } = await repositoryFixture(t);
  const originalHead = await currentHead(repository);
  const first = await createTaskWorktree(repository, {
    runId: 'run-conflict',
    taskId: 'first',
    worktreeRoot,
  });
  const second = await createTaskWorktree(repository, {
    runId: 'run-conflict',
    taskId: 'second',
    worktreeRoot,
  });
  await writeFile(path.join(first.worktree, 'README.md'), '# first\n');
  await git(first.worktree, 'add', 'README.md');
  await git(first.worktree, 'commit', '-m', 'first edit');
  await writeFile(path.join(second.worktree, 'README.md'), '# second\n');
  await git(second.worktree, 'add', 'README.md');
  await git(second.worktree, 'commit', '-m', 'second edit');

  const firstCommit = await currentHead(first.worktree);
  const secondCommit = await currentHead(second.worktree);
  const integration = await createIntegrationWorktree(repository, {
    runId: 'run-conflict',
    worktreeRoot,
  });
  const result = await integrateCommits(integration.worktree, [firstCommit, secondCommit]);
  assert.equal(result.blocked, true);
  assert.deepEqual(result.integrated, [firstCommit]);
  assert.equal(result.failed_commit, secondCommit);
  assert.equal(await isWorkingTreeClean(integration.worktree), true);
  assert.equal(await currentHead(repository), originalHead);
  assert.equal(await currentBranch(repository), 'main');
});
