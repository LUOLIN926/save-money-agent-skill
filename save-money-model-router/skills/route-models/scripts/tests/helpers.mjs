import { execFile as execFileCallback } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const execFile = promisify(execFileCallback);

export const fixturePath = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  'fixtures',
  'mock-agent.mjs',
);

export async function withTempDir(t, prefix = 'model-router-test-') {
  const directory = await mkdtemp(path.join(tmpdir(), prefix));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

export async function git(cwd, ...args) {
  const { stdout } = await execFile('git', args, {
    cwd,
    encoding: 'utf8',
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'Model Router Tests',
      GIT_AUTHOR_EMAIL: 'router-tests@example.invalid',
      GIT_COMMITTER_NAME: 'Model Router Tests',
      GIT_COMMITTER_EMAIL: 'router-tests@example.invalid',
    },
  });
  return stdout.trim();
}

export async function configureGitIdentity(repository) {
  await git(repository, 'config', 'user.name', 'Model Router Tests');
  await git(repository, 'config', 'user.email', 'router-tests@example.invalid');
}

export async function createGitRepository(t) {
  const repository = await withTempDir(t, 'model-router-git-');
  await git(repository, 'init', '--initial-branch=main');
  await configureGitIdentity(repository);
  await writeFile(path.join(repository, 'README.md'), '# fixture\n');
  await git(repository, 'add', 'README.md');
  await git(repository, 'commit', '-m', 'fixture root');
  return repository;
}

export const baseAssessment = (score = 0) => ({
  ambiguity: score,
  repo_breadth: score,
  implementation_risk: score,
  test_debug_burden: score,
  security_data_risk: score,
  context_size: score,
  task_dependencies: score,
  external_environment: score,
});

export const baseScorecard = (overrides = {}) => ({
  reviewer: { provider: 'openai', model: 'reviewer-a' },
  scores: {
    correctness: 36,
    testEvidence: 18,
    securityRisk: 14,
    maintainabilityScope: 13,
    deliveryDocumentation: 9,
  },
  findings: [],
  testsPassed: true,
  ...overrides,
});
