import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { runProcess } from './process.mjs';
import { assertSafeId, normalizePathList, resolveInside } from './util.mjs';

async function git(repoDir, args, options = {}) {
  return runProcess('git', ['-C', repoDir, ...args], {
    timeoutMs: options.timeoutMs ?? 30_000,
    allowNonZero: options.allowNonZero,
    input: options.input,
  });
}

export async function repositoryRoot(repoDir) {
  const result = await git(repoDir, ['rev-parse', '--show-toplevel']);
  return result.stdout.trim();
}

export async function currentBranch(repoDir) {
  const result = await git(repoDir, ['symbolic-ref', '--quiet', '--short', 'HEAD'], { allowNonZero: true });
  return result.exitCode === 0 ? result.stdout.trim() : null;
}

export async function currentHead(repoDir) {
  return (await git(repoDir, ['rev-parse', 'HEAD'])).stdout.trim();
}

export async function isWorkingTreeClean(repoDir, paths = [], options = {}) {
  const args = ['status', '--porcelain=v1', '--untracked-files=all'];
  const normalized = paths.length ? normalizePathList(paths) : [];
  if (normalized.length) args.push('--', ...normalized);
  const result = await git(repoDir, args);
  const lines = result.stdout.split(/\r?\n/).filter(Boolean);
  const meaningful = options.includeAgentRouting === true || normalized.length
    ? lines
    : lines.filter((line) => {
        const changedPath = line.slice(3).replace(/^"|"$/g, '');
        return changedPath !== '.agent-routing' && !changedPath.startsWith('.agent-routing/');
      });
  return meaningful.length === 0;
}

export async function assertCleanWorkingTree(repoDir, paths = []) {
  if (!(await isWorkingTreeClean(repoDir, paths))) {
    throw new Error('Repository has uncommitted or untracked dependencies; commit/stash them before preparing writer tasks');
  }
}

export async function branchExists(repoDir, branch) {
  const result = await git(repoDir, ['show-ref', '--verify', '--quiet', `refs/heads/${branch}`], { allowNonZero: true });
  return result.exitCode === 0;
}

export async function createTaskWorktree(repoDir, options) {
  const root = await repositoryRoot(repoDir);
  const runId = assertSafeId(options.runId, 'run id');
  const taskId = assertSafeId(options.taskId, 'task id');
  const baseRef = options.baseRef ?? 'HEAD';
  const branch = options.branch ?? `codex/orchestrator/${runId}/task-${taskId}`;
  if (!branch.startsWith(`codex/orchestrator/${runId}/`)) throw new Error('Worker branch must use the run branch prefix');
  const worktreeRoot = options.worktreeRoot
    ? path.resolve(options.worktreeRoot)
    : resolveInside(root, '.agent-routing', 'worktrees', runId);
  const worktree = resolveInside(worktreeRoot, taskId);
  await mkdir(path.dirname(worktree), { recursive: true });
  if (await branchExists(root, branch)) throw new Error(`Worker branch already exists: ${branch}`);
  await git(root, ['worktree', 'add', '--no-track', '-b', branch, worktree, baseRef], { timeoutMs: 120_000 });
  return { worktree, branch, base_ref: baseRef, base_commit: await currentHead(root) };
}

export async function createIntegrationWorktree(repoDir, options) {
  const root = await repositoryRoot(repoDir);
  const runId = assertSafeId(options.runId, 'run id');
  const branch = `codex/orchestrator/${runId}/integration`;
  const worktreeRoot = options.worktreeRoot
    ? path.resolve(options.worktreeRoot)
    : resolveInside(root, '.agent-routing', 'worktrees', runId);
  const worktree = resolveInside(worktreeRoot, 'integration');
  await mkdir(path.dirname(worktree), { recursive: true });
  if (await branchExists(root, branch)) throw new Error(`Integration branch already exists: ${branch}`);
  await git(root, ['worktree', 'add', '--no-track', '-b', branch, worktree, options.baseRef ?? 'HEAD'], { timeoutMs: 120_000 });
  return { worktree, branch, base_ref: options.baseRef ?? 'HEAD' };
}

export async function collectWorktreeResult(worktree, baseRef) {
  const commit = await currentHead(worktree);
  const status = (await git(worktree, ['status', '--porcelain=v1', '--untracked-files=all'])).stdout;
  const patch = (await git(worktree, ['diff', '--binary', `${baseRef}...HEAD`], { allowNonZero: true })).stdout;
  const unstagedPatch = (await git(worktree, ['diff', '--binary'], { allowNonZero: true })).stdout;
  const committedPaths = (await git(worktree, ['diff', '--name-only', `${baseRef}...HEAD`], { allowNonZero: true }))
    .stdout.split(/\r?\n/).filter(Boolean);
  const statusPaths = status.split(/\r?\n/).filter(Boolean).map((line) => {
    const raw = line.slice(3).trim();
    const renamed = raw.includes(' -> ') ? raw.split(' -> ').at(-1) : raw;
    return renamed.replace(/^"|"$/g, '');
  });
  return { commit, status, patch: `${patch}${unstagedPatch}`, changed_paths: [...new Set([...committedPaths, ...statusPaths])] };
}

export async function integrateCommits(integrationWorktree, commits) {
  if (!(await isWorkingTreeClean(integrationWorktree))) throw new Error('Integration worktree is not clean');
  const integrated = [];
  for (const commit of commits) {
    if (!/^[0-9a-f]{7,64}$/i.test(commit)) throw new Error(`Invalid commit id: ${commit}`);
    const ancestor = await git(integrationWorktree, ['merge-base', '--is-ancestor', commit, 'HEAD'], { allowNonZero: true });
    if (ancestor.exitCode === 0) continue;
    try {
      await git(integrationWorktree, ['cherry-pick', commit], { timeoutMs: 120_000 });
      integrated.push(commit);
    } catch (error) {
      await git(integrationWorktree, ['cherry-pick', '--abort'], { allowNonZero: true });
      return { integrated, blocked: true, failed_commit: commit, error: error.message };
    }
  }
  return { integrated, blocked: false, head: await currentHead(integrationWorktree) };
}
