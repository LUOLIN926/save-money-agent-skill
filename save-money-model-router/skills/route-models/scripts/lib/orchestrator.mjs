import { access, mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAdapters, probeAdapters } from './adapters.mjs';
import { emptyScorecard, redactSecrets, redactText, writeDeliveryReport, writeReviewScorecard, writeTaskArtifacts } from './artifacts.mjs';
import { compareVersions, loadCatalog, validateCatalog } from './catalog.mjs';
import { planHash } from './assessment.mjs';
import {
  assertCleanWorkingTree,
  collectWorktreeResult,
  createIntegrationWorktree,
  createTaskWorktree,
  currentBranch,
  currentHead,
  integrateCommits,
  repositoryRoot,
} from './git.mjs';
import { appendOutcome, redactOutcome } from './history.mjs';
import { runProcess } from './process.mjs';
import { scoreRun } from './scoring.mjs';
import { createInitialState, loadState, saveState, transitionState, transitionTask } from './state.mjs';
import {
  appendJsonLine,
  assertSafeId,
  makeRunId,
  normalizePathList,
  pathAllowed,
  pathsOverlap,
  readJson,
  resolveInside,
  writeJsonAtomic,
} from './util.mjs';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_CATALOG_PATH = path.resolve(SCRIPT_DIR, '..', '..', 'references', 'model-catalog.json');

function roleOf(task) {
  const role = String(task.role ?? 'implementer').toLowerCase();
  if (['planner', 'planning'].includes(role)) return 'planning';
  if (['tester', 'testing'].includes(role)) return 'testing';
  if (['reviewer', 'review'].includes(role)) return 'review';
  if (role === 'repair') return 'repair';
  return 'implementation';
}

export function isReadOnlyTask(task) {
  if (typeof task.read_only === 'boolean') return task.read_only;
  if (typeof task.write === 'boolean') return !task.write;
  if (['read', 'read-only', 'readonly'].includes(String(task.mode ?? '').toLowerCase())) return true;
  return ['planning', 'testing', 'review'].includes(roleOf(task));
}

export function normalizeTasks(plan) {
  const tasks = Array.isArray(plan.tasks) ? plan.tasks : Array.isArray(plan.task_graph?.tasks) ? plan.task_graph.tasks : [];
  if (tasks.length === 0) throw new Error('Plan must contain at least one task');
  const normalized = tasks.map((task, index) => {
    const id = assertSafeId(String(task.id ?? task.task_id ?? `task-${index + 1}`), 'task id');
    const dependencies = task.depends_on ?? task.dependencies ?? task.execution?.dependencies ?? [];
    const checks = task.required_checks ?? [];
    const testPlan = task.test_plan ?? {
      commands: checks.map((check) => check?.argv ?? check),
      evidence: checks.flatMap((check) => check?.required_artifacts ?? []),
      levels: [],
      scenarios: [],
    };
    return {
      ...task,
      id,
      objective: task.objective ?? task.goal ?? task.description,
      role: roleOf(task),
      read_only: isReadOnlyTask(task),
      depends_on: Array.isArray(dependencies) ? dependencies.map((item) => String(typeof item === 'object' ? item.task_id ?? item.id : item)) : [],
      allowed_paths: normalizePathList(task.allowed_paths ?? task.paths ?? []),
      decisions: task.decisions ?? task.confirmed_decisions,
      out_of_scope: task.out_of_scope ?? task.non_scope,
      interface_constraints: task.interface_constraints ?? task.interfaces,
      acceptance_criteria: task.acceptance_criteria,
      test_plan: testPlan,
    };
  });
  const ids = new Set();
  for (const task of normalized) {
    if (ids.has(task.id)) throw new Error(`Duplicate task id: ${task.id}`);
    ids.add(task.id);
  }
  for (const task of normalized) {
    for (const dependency of task.depends_on) {
      if (!ids.has(dependency)) throw new Error(`Task ${task.id} has unknown dependency ${dependency}`);
      if (dependency === task.id) throw new Error(`Task ${task.id} cannot depend on itself`);
    }
  }
  const visiting = new Set();
  const visited = new Set();
  const byId = new Map(normalized.map((task) => [task.id, task]));
  const visit = (id) => {
    if (visiting.has(id)) throw new Error(`Task graph contains a cycle at ${id}`);
    if (visited.has(id)) return;
    visiting.add(id);
    for (const dependency of byId.get(id).depends_on) visit(dependency);
    visiting.delete(id);
    visited.add(id);
  };
  for (const task of normalized) visit(task.id);
  const writers = normalized.filter((task) => !task.read_only);
  for (const task of normalized) {
    if (!task.objective && !task.goal && !task.description) throw new Error(`Task ${task.id} is missing objective`);
    if (!Array.isArray(task.acceptance_criteria) || task.acceptance_criteria.length === 0) {
      throw new Error(`Task ${task.id} is missing acceptance criteria`);
    }
    if (!task.read_only && task.allowed_paths.length === 0) throw new Error(`Writer task ${task.id} requires allowed_paths`);
    if (['testing', 'review'].includes(task.role) && writers.length) {
      const closure = new Set();
      const collect = (id) => {
        if (closure.has(id)) return;
        closure.add(id);
        for (const dependency of byId.get(id)?.depends_on ?? []) collect(dependency);
      };
      for (const dependency of task.depends_on) collect(dependency);
      if (!writers.some((writer) => closure.has(writer.id))) {
        throw new Error(`${task.role} task ${task.id} must depend on a writer task so it sees the candidate`);
      }
    }
  }
  return normalized;
}

function routeForTask(plan, task) {
  const routeNames = {
    planning: ['planning', 'planner'],
    implementation: ['implementation', 'implementer'],
    testing: ['testing', 'tester'],
    review: ['review', 'reviewer'],
    repair: ['repair', 'implementation', 'implementer'],
  };
  for (const name of routeNames[task.role] ?? [task.role]) {
    const route = plan.routes?.[name];
    if (route?.selected) return route.selected;
    if (route?.model_key || route?.executor_key) return route;
  }
  return null;
}

function applyRoutes(plan, tasks) {
  return tasks.map((task) => {
    const route = routeForTask(plan, task) ?? {};
    const configuredExecutor = task.executor && typeof task.executor === 'object' ? task.executor : {};
    return {
      ...task,
      executor_key: task.executor_key ?? configuredExecutor.executor_key ?? (typeof task.executor === 'string' ? task.executor : undefined) ?? route.executor_key ?? route.executor,
      model: task.model ?? configuredExecutor.model ?? route.model ?? route.model_key,
      model_key: task.model_key ?? configuredExecutor.model_key ?? route.model_key,
      provider: task.provider ?? route.provider,
      profile: task.profile ?? configuredExecutor.profile ?? route.profile,
      effort: task.effort ?? configuredExecutor.effort ?? route.effort,
    };
  });
}

async function pathExists(filePath) {
  try { await access(filePath); return true; } catch { return false; }
}

export function runDirectory(root, runId) {
  return resolveInside(path.resolve(root), '.agent-routing', 'runs', assertSafeId(runId, 'run id'));
}

async function appendEvent(runDir, type, data = {}) {
  await appendJsonLine(path.join(runDir, 'events.jsonl'), redactSecrets({
    timestamp: new Date().toISOString(),
    type,
    ...data,
  }));
}

function planCatalog(plan) {
  if (!plan.catalog || typeof plan.catalog !== 'object') return null;
  const validation = validateCatalog(plan.catalog);
  if (!validation.valid) throw new Error(`Invalid embedded catalog: ${validation.errors.join('; ')}`);
  return validation.catalog;
}

async function resolveCatalog(plan) {
  const embedded = planCatalog(plan);
  if (embedded) return embedded;
  const configured = plan.catalog_path;
  return loadCatalog(configured ? path.resolve(configured) : DEFAULT_CATALOG_PATH);
}

function confirmationSet(plan, kind) {
  const manual = plan.manual_confirmations ?? {};
  const value = manual[kind] ?? plan[`confirmed_${kind}`] ?? [];
  return new Set(Array.isArray(value) ? value.map(String) : []);
}

function findTaskModel(catalog, task) {
  if (task.model_key) {
    return catalog.models.find((model) => model.model_key === task.model_key) ?? null;
  }
  return catalog.models.find((model) => {
    const executorKey = model.executor_key ?? model.executor;
    if (executorKey !== task.executor_key) return false;
    if (task.profile && model.profile === task.profile) return true;
    return task.model && (model.model === task.model || model.model_key === task.model);
  }) ?? null;
}

async function validateApprovedRoutes(plan, tasks, catalog) {
  const adapters = createAdapters(catalog);
  const probes = Object.fromEntries((await probeAdapters(adapters)).map((probe) => [probe.executor_key, probe]));
  const executors = new Map(catalog.executors.map((executor) => [executor.executor_key, executor]));
  const confirmedExecutors = confirmationSet(plan, 'executors');
  const confirmedModels = confirmationSet(plan, 'models');
  const doctorEvidence = plan.doctor_evidence ?? {};
  if (doctorEvidence.catalog_hash && doctorEvidence.catalog_hash !== planHash(catalog)) {
    throw new Error('Approved doctor evidence does not match the run catalog');
  }
  for (const task of tasks) {
    const executor = executors.get(task.executor_key);
    if (!executor) throw new Error(`Task ${task.id} references unknown executor ${task.executor_key}`);
    if (executor.availability === 'disabled') throw new Error(`Task ${task.id} uses disabled executor ${task.executor_key}`);
    if ((executor.adapter === 'generic' || executor.type === 'generic') && !executor.command) {
      throw new Error(`Task ${task.id} uses an unconfigured Generic executor`);
    }
    if (executor.availability === 'manual' && !confirmedExecutors.has(task.executor_key)) {
      throw new Error(`Task ${task.id} requires manual executor confirmation for ${task.executor_key}`);
    }
    const probe = probes[task.executor_key];
    if (!probe?.eligible && !(executor.availability === 'manual' && confirmedExecutors.has(task.executor_key))) {
      throw new Error(`Task ${task.id} executor ${task.executor_key} is ineligible: ${probe?.reason ?? 'probe unavailable'}`);
    }
    const model = findTaskModel(catalog, task);
    if (!model) throw new Error(`Task ${task.id} references a model/profile absent from the approved catalog`);
    if (task.provider && model.provider && task.provider !== model.provider) {
      throw new Error(`Task ${task.id} provider does not match catalog model ${model.model_key}`);
    }
    if (model.availability === 'disabled') throw new Error(`Task ${task.id} uses disabled model ${model.model_key}`);
    if (model.availability === 'manual' && !confirmedModels.has(model.model_key)) {
      throw new Error(`Task ${task.id} requires manual model confirmation for ${model.model_key}`);
    }
    const minimum = model.minimum_executor_version ?? model.minimum_version;
    if (minimum && (!probe?.version || compareVersions(probe.version, minimum) < 0)) {
      throw new Error(`Task ${task.id} model ${model.model_key} requires ${task.executor_key} ${minimum}+`);
    }
    const requiresRuntimeEvidence = model.availability === 'probe'
      || (model.availability_requirements ?? []).some((requirement) => [
        'model_access',
        'exact_runtime_model_id_confirmed',
      ].includes(requirement));
    if (requiresRuntimeEvidence && doctorEvidence.model_statuses?.[model.model_key]?.eligible !== true) {
      throw new Error(`Task ${task.id} model ${model.model_key} lacks approved runtime access evidence`);
    }
    task.model_key = model.model_key;
    task.model ??= model.model;
    task.profile ??= model.profile;
    task.provider = model.provider ?? task.provider;
  }
  return tasks;
}

function runtimePlanForHash(plan) {
  const copy = structuredClone(plan);
  delete copy.run_id;
  delete copy.plan_hash;
  for (const task of copy.tasks ?? []) {
    for (const field of ['worktree', 'branch', 'base_ref', 'base_commit', 'execution_base_commit']) delete task[field];
  }
  return copy;
}

function assertAgentResult(result, task) {
  if (!result || typeof result !== 'object' || Array.isArray(result)) throw new Error(`Task ${task.id} returned no structured result`);
  if (task.role === 'review') {
    const maxima = { correctness: 40, test_evidence: 20, security_risk: 15, maintainability_scope: 15, delivery_documentation: 10 };
    if (!result.scores || Object.entries(maxima).some(([key, maximum]) => !Number.isFinite(Number(result.scores[key])) || Number(result.scores[key]) < 0 || Number(result.scores[key]) > maximum)) {
      throw new Error(`Review task ${task.id} returned invalid dimension scores`);
    }
    if (!Array.isArray(result.findings) || !Number.isFinite(Number(result.confidence)) || Number(result.confidence) < 0 || Number(result.confidence) > 1) {
      throw new Error(`Review task ${task.id} returned invalid findings or confidence`);
    }
    for (const finding of result.findings) {
      const severity = String(finding?.severity ?? '').toLowerCase();
      const message = finding?.message ?? finding?.title ?? finding?.claim;
      if (!finding || typeof finding !== 'object' || !['low', 'medium', 'high', 'critical'].includes(severity) || typeof message !== 'string' || !message.trim()) {
        throw new Error(`Review task ${task.id} returned an invalid finding`);
      }
      if (finding.confidence !== undefined && (!Number.isFinite(Number(finding.confidence)) || Number(finding.confidence) < 0 || Number(finding.confidence) > 1)) {
        throw new Error(`Review task ${task.id} returned an invalid finding confidence`);
      }
    }
    if (!['pass', 'repair', 'block', 'blocked', 'fail', 'failed'].includes(String(result.verdict ?? '').toLowerCase())) {
      throw new Error(`Review task ${task.id} returned invalid verdict`);
    }
    return;
  }
  if (!['succeeded', 'failed', 'blocked', 'cancelled'].includes(String(result.status ?? '').toLowerCase())) {
    throw new Error(`Task ${task.id} returned invalid status`);
  }
  if (!Array.isArray(result.changes) || !Array.isArray(result.tests) || !Array.isArray(result.blockers)) {
    throw new Error(`Task ${task.id} returned an incomplete result contract`);
  }
}

function dependencyIds(plan, task) {
  const byId = new Map(plan.tasks.map((item) => [item.id, item]));
  const seen = new Set();
  const visit = (id) => {
    if (seen.has(id)) return;
    seen.add(id);
    for (const dependency of byId.get(id)?.depends_on ?? []) visit(dependency);
  };
  for (const dependency of task.depends_on) visit(dependency);
  return [...seen];
}

async function dependencyCommits(runDir, plan, task) {
  const commits = [];
  for (const id of dependencyIds(plan, task)) {
    const dependency = plan.tasks.find((item) => item.id === id);
    if (!dependency || dependency.read_only) continue;
    const result = await readJson(path.join(runDir, 'tasks', id, 'result.json'));
    if (result.commit) commits.push(result.commit);
  }
  return [...new Set(commits)];
}

async function writeEvidencePackage(runDir, plan, task) {
  if (!['testing', 'review'].includes(task.role)) return null;
  const sections = [];
  for (const id of dependencyIds(plan, task)) {
    const dependency = plan.tasks.find((item) => item.id === id);
    if (!dependency || dependency.read_only) continue;
    const result = await readJson(path.join(runDir, 'tasks', id, 'result.json'));
    sections.push(`## Candidate contribution ${id}

### Changed paths

${(result.changed_paths ?? []).map((item) => `- ${redactText(item)}`).join('\n') || '- unknown'}

### Patch

\`\`\`diff
${redactText(result.patch ?? '')}
\`\`\`

### Objective test evidence

${(result.tests ?? []).map((test) => `- ${redactText(test.command ?? 'unknown')}: exit ${test.exit_code ?? 'unknown'} (expected ${test.expected_exit_code ?? 0})`).join('\n') || '- none recorded'}
`);
  }
  const output = path.join(runDir, 'tasks', task.id, 'evidence-package.md');
  await writeFile(output, `# Identity-blind Candidate Evidence

The implementer identity, executor/model/provider, price, latency, session, and historical scores are intentionally excluded.

${sections.join('\n') || 'No writer dependency evidence was available.'}
`, { mode: 0o600 });
  return output;
}

export async function prepareRun(planFile, approvedHash, options = {}) {
  const root = path.resolve(options.root ?? process.cwd());
  const originalPlan = await readJson(planFile);
  const computedHash = planHash(originalPlan);
  if (originalPlan.plan_hash && originalPlan.plan_hash !== computedHash) {
    throw new Error(`Plan hash drift: declared ${originalPlan.plan_hash}, computed ${computedHash}`);
  }
  if (approvedHash !== computedHash) {
    throw new Error(`Approved plan hash mismatch: expected ${computedHash}`);
  }
  let tasks = applyRoutes(originalPlan, normalizeTasks(originalPlan));
  for (const task of tasks) {
    if (!task.executor_key) throw new Error(`Task ${task.id} has no routed executor`);
    if (!task.model && !task.model_key && !task.profile) throw new Error(`Task ${task.id} has no routed model or profile`);
  }
  const catalog = await resolveCatalog(originalPlan);
  tasks = await validateApprovedRoutes(originalPlan, tasks, catalog);
  const approvedRuntimePlan = redactSecrets({ ...originalPlan, tasks });
  const runtimePlanHash = planHash(runtimePlanForHash(approvedRuntimePlan));
  const writerTasks = tasks.filter((task) => !task.read_only);
  let repoRoot = root;
  let originalBranch = null;
  let baseCommit = null;
  if (writerTasks.length) {
    repoRoot = await repositoryRoot(root);
    originalBranch = await currentBranch(repoRoot);
    baseCommit = await currentHead(repoRoot);
    await assertCleanWorkingTree(repoRoot);
  }
  const runId = assertSafeId(options.runId ?? originalPlan.run_id ?? makeRunId(), 'run id');
  const runDir = runDirectory(root, runId);
  if (await pathExists(runDir)) throw new Error(`Run already exists: ${runId}`);
  await mkdir(path.join(runDir, 'tasks'), { recursive: true });
  const storedPlan = redactSecrets({ ...originalPlan, run_id: runId, plan_hash: computedHash, tasks });
  await writeJsonAtomic(path.join(runDir, 'approved-plan.json'), redactSecrets(originalPlan));
  await writeJsonAtomic(path.join(runDir, 'approved-runtime-plan.json'), approvedRuntimePlan);
  await writeJsonAtomic(path.join(runDir, 'plan.json'), storedPlan);
  await writeFile(path.join(runDir, 'events.jsonl'), '', { mode: 0o600 });

  let integration = null;
  try {
    if (writerTasks.length) {
      integration = await createIntegrationWorktree(repoRoot, {
        runId,
        baseRef: baseCommit,
        worktreeRoot: path.join(root, '.agent-routing', 'worktrees', runId),
      });
    }
    const prepared = [];
    for (const task of tasks) {
      let worktree = null;
      if (!task.read_only) {
        worktree = await createTaskWorktree(repoRoot, {
          runId,
          taskId: task.id,
          baseRef: baseCommit,
          worktreeRoot: path.join(root, '.agent-routing', 'worktrees', runId),
        });
      }
      const enriched = { ...task, ...(worktree ?? {}) };
      prepared.push(enriched);
      await writeTaskArtifacts(runDir, enriched);
    }
    tasks = prepared;
    const state = createInitialState(runId, computedHash, tasks);
    state.runtime_plan_hash = runtimePlanHash;
    state.repository = writerTasks.length ? {
      root: repoRoot,
      original_branch: originalBranch,
      base_commit: baseCommit,
    } : null;
    state.integration = integration;
    for (const task of tasks) {
      state.tasks[task.id].worktree = task.worktree ?? null;
      state.tasks[task.id].branch = task.branch ?? null;
      state.tasks[task.id].base_commit = task.base_commit ?? null;
    }
    await writeJsonAtomic(path.join(runDir, 'plan.json'), redactSecrets({ ...storedPlan, tasks }));
    await saveState(path.join(runDir, 'state.json'), state);
    await appendEvent(runDir, 'run.prepared', { run_id: runId, plan_hash: computedHash, task_count: tasks.length });
    return { run_id: runId, run_dir: runDir, plan_hash: computedHash, state };
  } catch (error) {
    const state = {
      schema_version: 1,
      run_id: runId,
      plan_hash: computedHash,
      runtime_plan_hash: runtimePlanHash,
      status: 'blocked',
      repair_count: 0,
      max_repairs: 2,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      reason: redactText(error.message),
      integration,
      tasks: {},
    };
    await saveState(path.join(runDir, 'state.json'), state);
    await appendEvent(runDir, 'run.blocked', { reason: error.message });
    throw error;
  }
}

function buildTaskPrompt(task, taskDir) {
  return `You are a downstream ${task.role} agent. Follow the development/test handoff exactly.

Task brief: ${path.join(taskDir, 'task-brief.md')}
Test plan: ${path.join(taskDir, 'test-plan.md')}
Structured task: ${path.join(taskDir, 'task.json')}
Required result file: ${path.join(taskDir, 'result.json')}
${['testing', 'review'].includes(task.role) ? `Identity-blind candidate evidence: ${path.join(taskDir, 'evidence-package.md')}` : ''}

Read those files before acting. Work only inside the provided worktree/current read-only repository and allowed paths. Run every required test and report real command evidence. Return a JSON object matching the result contract. Do not push, open a PR, merge into the user's branch, expose credentials, or invent results.${task.read_only ? ' This is read-only: do not modify files.' : ' Commit completed tracked changes to your worker branch when safe; otherwise leave a patch and explain why.'}`;
}

function parseCommandString(command) {
  if (/[;&|<>`$\r\n]/.test(command)) throw new Error(`Unsafe test command; use executable/args form: ${command}`);
  const tokens = [];
  let current = '';
  let quote = null;
  let escaping = false;
  for (const character of command.trim()) {
    if (escaping) { current += character; escaping = false; continue; }
    if (character === '\\') { escaping = true; continue; }
    if (quote) {
      if (character === quote) quote = null;
      else current += character;
      continue;
    }
    if (character === '"' || character === "'") { quote = character; continue; }
    if (/\s/.test(character)) {
      if (current) { tokens.push(current); current = ''; }
    } else current += character;
  }
  if (quote || escaping) throw new Error(`Malformed test command: ${command}`);
  if (current) tokens.push(current);
  if (!tokens.length) throw new Error('Empty test command');
  return { executable: tokens[0], args: tokens.slice(1) };
}

function commandSpec(value) {
  if (typeof value === 'string') return parseCommandString(value);
  if (Array.isArray(value) && value.every((item) => typeof item === 'string') && value.length) return { executable: value[0], args: value.slice(1) };
  if (value && Array.isArray(value.argv) && value.argv.length && value.argv.every((item) => typeof item === 'string')) {
    return { executable: value.argv[0], args: value.argv.slice(1) };
  }
  if (value && typeof value.executable === 'string' && Array.isArray(value.args ?? [])) return { executable: value.executable, args: value.args };
  throw new Error('Test commands must be strings, argv arrays, or {executable,args} objects');
}

async function runTaskTests(task, cwd) {
  const commands = task.required_checks ?? task.test_plan?.commands ?? task.test_commands ?? [];
  const results = [];
  for (const value of commands) {
    const spec = commandSpec(value);
    const expectedExitCode = typeof value === 'object' && !Array.isArray(value) ? Number(value.expected_exit_code ?? 0) : 0;
    const timeoutMs = typeof value === 'object' && !Array.isArray(value) && value.timeout_seconds
      ? Number(value.timeout_seconds) * 1_000
      : task.test_timeout_ms ?? 120_000;
    try {
      const result = await runProcess(spec.executable, spec.args, { cwd, timeoutMs, allowNonZero: true });
      results.push({ check_id: value?.id ?? null, command: [spec.executable, ...spec.args].join(' '), exit_code: result.exitCode, expected_exit_code: expectedExitCode, passed: result.exitCode === expectedExitCode, duration_ms: result.durationMs, stdout: result.stdout.slice(-16_000), stderr: result.stderr.slice(-16_000) });
      if (result.exitCode !== expectedExitCode) break;
    } catch (error) {
      results.push({ check_id: value?.id ?? null, command: [spec.executable, ...spec.args].join(' '), exit_code: error.exitCode ?? null, expected_exit_code: expectedExitCode, passed: false, duration_ms: error.durationMs ?? null, stdout: String(error.stdout ?? '').slice(-16_000), stderr: String(error.stderr ?? error.message).slice(-16_000) });
      break;
    }
  }
  return results;
}

function executionResultObject(execution) {
  if (execution.result && typeof execution.result === 'object') return execution.result;
  if (typeof execution.result === 'string') {
    try { return JSON.parse(execution.result); } catch { return { agent_output: execution.result }; }
  }
  return {};
}

async function writeExecutionEvidence(taskDir, execution) {
  const processResult = execution?.process ?? execution ?? {};
  const events = Array.isArray(execution?.events) ? execution.events : [];
  const malformed = Array.isArray(execution?.malformed) ? execution.malformed : [];
  await writeFile(
    path.join(taskDir, 'executor-events.jsonl'),
    events.map((event) => JSON.stringify(redactSecrets(event))).join('\n') + (events.length ? '\n' : ''),
    { mode: 0o600 },
  );
  await writeFile(
    path.join(taskDir, 'executor-malformed-events.jsonl'),
    malformed.map((event) => JSON.stringify(redactSecrets(event))).join('\n') + (malformed.length ? '\n' : ''),
    { mode: 0o600 },
  );
  await writeFile(path.join(taskDir, 'executor-stdout.log'), redactText(processResult.stdout ?? ''), { mode: 0o600 });
  await writeFile(path.join(taskDir, 'executor-stderr.log'), redactText(processResult.stderr ?? ''), { mode: 0o600 });
  return {
    events: path.join(taskDir, 'executor-events.jsonl'),
    malformed_events: path.join(taskDir, 'executor-malformed-events.jsonl'),
    stdout: path.join(taskDir, 'executor-stdout.log'),
    stderr: path.join(taskDir, 'executor-stderr.log'),
  };
}

async function loadRun(root, runId) {
  const runDir = runDirectory(root, runId);
  const [plan, state] = await Promise.all([
    readJson(path.join(runDir, 'plan.json')),
    loadState(path.join(runDir, 'state.json')),
  ]);
  if (!state.runtime_plan_hash) throw new Error('Run is missing immutable runtime plan hash');
  const actualRuntimeHash = planHash(runtimePlanForHash(plan));
  if (actualRuntimeHash !== state.runtime_plan_hash) {
    throw new Error(`Run plan drift detected: expected ${state.runtime_plan_hash}, found ${actualRuntimeHash}`);
  }
  return { runDir, plan, state };
}

async function saveRunState(runDir, state) {
  await saveState(path.join(runDir, 'state.json'), state);
}

async function reopenForResume(runDir, state) {
  if (state.status === 'completed') throw new Error('Cannot resume a completed run');
  if (!['blocked', 'failed', 'cancelled'].includes(state.status)) return { state, scoreOnly: false };
  const incomplete = Object.entries(state.tasks ?? {}).filter(([, task]) => task.status !== 'succeeded');
  const now = new Date().toISOString();
  if (incomplete.length) {
    const tasks = { ...state.tasks };
    for (const [taskId, task] of incomplete) {
      tasks[taskId] = { ...task, status: 'pending', error: null, repairable: false };
    }
    await unlink(path.join(runDir, 'cancel.requested')).catch((error) => {
      if (error.code !== 'ENOENT') throw error;
    });
    return {
      scoreOnly: false,
      state: {
        ...state,
        status: 'prepared',
        cancel_requested: false,
        tasks,
        updated_at: now,
        state_history: [
          ...(state.state_history ?? []),
          { from: state.status, to: 'prepared', at: now, reason: 'explicit resume of incomplete tasks' },
        ],
      },
    };
  }
  if (state.status === 'blocked' && await pathExists(path.join(runDir, 'integration-result.json'))) {
    return {
      scoreOnly: true,
      state: {
        ...state,
        status: 'reviewing',
        updated_at: now,
        state_history: [
          ...(state.state_history ?? []),
          { from: state.status, to: 'reviewing', at: now, reason: 'explicit retry of integration checks' },
        ],
      },
    };
  }
  throw new Error(`Run ${state.status} cannot resume without a revised approved plan or external unblock`);
}

export async function runPreparedRun(root, runId, options = {}) {
  const loaded = await loadRun(root, runId);
  const { runDir, plan } = loaded;
  let state = loaded.state;
  if (options.resume) {
    const reopened = await reopenForResume(runDir, state);
    state = reopened.state;
    if (state !== loaded.state) {
      await saveRunState(runDir, state);
      await appendEvent(runDir, 'run.reopened', { prior_status: loaded.state.status, score_only: reopened.scoreOnly });
    }
    if (reopened.scoreOnly) return scorePreparedRun(root, runId);
  } else if (['completed', 'blocked', 'failed', 'cancelled'].includes(state.status)) {
    throw new Error(`Cannot run terminal state: ${state.status}`);
  }
  const repairCycle = state.status === 'repairing';
  if (repairCycle) {
    for (const task of plan.tasks) {
      const taskState = state.tasks[task.id];
      if (['implementation', 'repair'].includes(task.role)) {
        state.tasks[task.id] = { ...taskState, status: 'pending', error: null };
      } else if (['testing', 'review'].includes(task.role)) {
        state.tasks[task.id] = { ...taskState, status: 'pending', error: null, session_id: null };
        if (task.role === 'review') {
          await writeJsonAtomic(path.join(runDir, 'tasks', task.id, 'review-scorecard.json'), emptyScorecard(task));
        }
      }
    }
  }
  if (state.status === 'prepared' || state.status === 'repairing') state = transitionState(state, 'running', { reason: options.resume ? 'resume requested' : 'execution started' });
  else if (state.status !== 'running') throw new Error(`Run must be prepared, repairing, or running; found ${state.status}`);
  let stateWriteQueue = Promise.resolve();
  const persistState = () => {
    const snapshot = structuredClone(state);
    stateWriteQueue = stateWriteQueue.then(() => saveRunState(runDir, snapshot));
    return stateWriteQueue;
  };
  await persistState();
  await appendEvent(runDir, 'run.started', { resume: Boolean(options.resume) });

  const catalog = await resolveCatalog(plan);
  await validateApprovedRoutes(plan, plan.tasks, catalog);
  const adapters = createAdapters(catalog);
  const tasks = repairCycle
    ? plan.tasks.filter((task) => task.role !== 'planning')
    : plan.tasks.filter((task) => task.role !== 'repair');
  const active = new Map();
  const cancelMarker = path.join(runDir, 'cancel.requested');
  let cancelSeen = false;
  let candidateQueue = Promise.resolve();

  const cancelPoll = setInterval(async () => {
    if (cancelSeen || !(await pathExists(cancelMarker))) return;
    cancelSeen = true;
    for (const running of active.values()) running.adapter.cancel(running.sessionId);
  }, 250);
  cancelPoll.unref?.();

  const execute = async (task) => {
    const taskDir = path.join(runDir, 'tasks', task.id);
    const taskState = state.tasks[task.id];
    const adapter = adapters.get(task.executor_key);
    state = transitionTask(state, task.id, 'running', { session_id: taskState.session_id ?? `${runId}-${task.id}` });
    await persistState();
    await appendEvent(runDir, 'task.started', { task_id: task.id, executor_key: task.executor_key, attempt: state.tasks[task.id].attempts });
    const sessionId = state.tasks[task.id].session_id;
    let executionEvidenceWritten = false;
    if (adapter) active.set(task.id, { ...(active.get(task.id) ?? {}), adapter, sessionId, task });
    try {
      if (!adapter) throw new Error(`No adapter configured for task ${task.id}: ${task.executor_key ?? 'missing executor'}`);
      const commits = await dependencyCommits(runDir, plan, task);
      let executionCwd = task.worktree ?? root;
      if (commits.length) {
        const target = task.read_only ? state.integration?.worktree : task.worktree;
        if (!target) throw new Error(`Task ${task.id} has dependency commits but no candidate worktree`);
        let dependencyIntegration;
        candidateQueue = candidateQueue.then(async () => {
          dependencyIntegration = await integrateCommits(target, commits);
          if (dependencyIntegration.blocked) throw new Error(`Dependency integration conflict for task ${task.id}`);
        });
        await candidateQueue;
        executionCwd = target;
        if (task.read_only) {
          state.integration = {
            ...state.integration,
            ...dependencyIntegration,
            applied_source_commits: [...new Set([...(state.integration?.applied_source_commits ?? []), ...commits])],
          };
        }
      }
      if (!task.read_only) {
        state.tasks[task.id].execution_base_commit = await currentHead(executionCwd);
      }
      await writeEvidencePackage(runDir, plan, task);
      const outputSchemaPath = path.resolve(SCRIPT_DIR, '..', 'schemas', task.role === 'review' ? 'scorecard.schema.json' : 'result.schema.json');
      const shouldResumeTask = options.resume || (repairCycle && ['implementation', 'repair'].includes(task.role));
      const request = {
        sessionId,
        resumeSession: shouldResumeTask ? taskState.session_id : undefined,
        prompt: buildTaskPrompt(task, taskDir),
        promptFile: path.join(taskDir, 'task-brief.md'),
        taskFile: path.join(taskDir, 'task.json'),
        resultFile: path.join(taskDir, 'result.json'),
        outputSchemaPath,
        outputSchema: JSON.parse(await readFile(outputSchemaPath, 'utf8')),
        cwd: executionCwd,
        model: task.model,
        profile: task.profile,
        effort: task.effort,
        sandbox: task.sandbox,
        permissionMode: task.permission_mode,
        timeoutMs: task.timeout_ms ?? 900_000,
        retries: 1,
        worktree: executionCwd,
        onRetry: (event) => appendEvent(runDir, 'task.retry', { task_id: task.id, ...event }),
      };
      const execution = shouldResumeTask && taskState.session_id ? await adapter.resume(request) : await adapter.start(request);
      const logPaths = await writeExecutionEvidence(taskDir, execution);
      executionEvidenceWritten = true;
      const agentResult = executionResultObject(execution);
      assertAgentResult(agentResult, task);
      let gitResult = {};
      if (!task.read_only) {
        gitResult = await collectWorktreeResult(task.worktree, state.tasks[task.id].execution_base_commit ?? task.base_commit);
        const outside = gitResult.changed_paths.filter((changedPath) => !pathAllowed(changedPath, task.allowed_paths));
        if (outside.length) throw new Error(`Task ${task.id} modified paths outside its contract: ${outside.join(', ')}`);
      }
      const tests = await runTaskTests(task, executionCwd);
      const testsPassed = tests.every((test) => test.passed !== false && test.exit_code === test.expected_exit_code);
      const result = redactSecrets({
        ...agentResult,
        status: testsPassed ? (agentResult.status ?? 'succeeded') : 'failed',
        task_id: task.id,
        session_id: execution.sessionId,
        executor: task.executor_key,
        model: task.model,
        commit: !task.read_only && gitResult.commit !== task.base_commit ? gitResult.commit : null,
        patch: gitResult.patch || null,
        worktree_status: gitResult.status || null,
        changed_paths: gitResult.changed_paths ?? [],
        tests,
        logs: logPaths,
        usage: adapter.collectUsage(execution),
        duration_ms: execution.process?.durationMs,
      });
      await writeJsonAtomic(path.join(taskDir, 'result.json'), result);
      await writeDeliveryReport(taskDir, task, result);
      if (task.role === 'review' && agentResult.scores) {
        await writeReviewScorecard(taskDir, task, {
          ...agentResult,
          reviewer: { provider: task.provider ?? null, model: task.model_key ?? task.model ?? null },
          reviewer_route: { provider: task.provider ?? null, model_key: task.model_key ?? task.model ?? null },
        });
      }
      if (!testsPassed || result.status !== 'succeeded') throw Object.assign(new Error(`Task ${task.id} validation failed`), { resultWritten: true });
      state = transitionTask(state, task.id, 'succeeded', { error: null });
      await appendEvent(runDir, 'task.succeeded', { task_id: task.id, session_id: execution.sessionId, duration_ms: execution.process?.durationMs });
    } catch (error) {
      if (!executionEvidenceWritten) await writeExecutionEvidence(taskDir, error);
      const cancelled = cancelSeen || error.code === 'ABORT_ERR';
      const next = cancelled ? 'cancelled' : 'failed';
      state = transitionTask(state, task.id, next, { error: redactText(error.message), repairable: Boolean(error.resultWritten) });
      if (!error.resultWritten) {
        const result = redactSecrets({
          status: next,
          task_id: task.id,
          session_id: sessionId,
          executor: task.executor_key,
          model: task.model,
          changes: [],
          tests: [],
          blockers: [error.message],
          usage: null,
          cost: null,
        });
        await writeJsonAtomic(path.join(taskDir, 'result.json'), result);
        await writeDeliveryReport(taskDir, task, result);
      }
      await appendEvent(runDir, `task.${next}`, { task_id: task.id, reason: error.message });
    } finally {
      active.delete(task.id);
      await persistState();
    }
  };

  try {
    while (true) {
      if (cancelSeen || await pathExists(cancelMarker)) {
        cancelSeen = true;
        if (active.size === 0) break;
      }
      const unfinished = tasks.filter((task) => ['pending', ...(options.resume ? ['failed'] : [])].includes(state.tasks[task.id].status));
      for (const task of unfinished) {
        if (active.has(task.id)) continue;
        const dependencyStates = task.depends_on.map((id) => state.tasks[id].status);
        if (dependencyStates.some((status) => ['failed', 'blocked', 'cancelled'].includes(status))) {
          state = transitionTask(state, task.id, 'blocked', { error: 'dependency did not succeed' });
          await appendEvent(runDir, 'task.blocked', { task_id: task.id, reason: 'dependency did not succeed' });
          continue;
        }
        if (!dependencyStates.every((status) => status === 'succeeded')) continue;
        const activeTasks = [...active.values()].map((entry) => entry.task);
        if (task.read_only) {
          if (activeTasks.filter((item) => item.read_only).length >= 3) continue;
        } else {
          const writers = activeTasks.filter((item) => !item.read_only);
          if (writers.length >= 2 || writers.some((writer) => pathsOverlap(writer.allowed_paths, task.allowed_paths))) continue;
        }
        const promise = execute(task);
        active.set(task.id, { adapter: { cancel: () => false }, sessionId: state.tasks[task.id].session_id, task, promise });
        promise.finally(() => {
          const current = active.get(task.id);
          if (current?.promise === promise) active.delete(task.id);
        });
      }
      if (active.size === 0) {
        const remaining = tasks.filter((task) => ['pending', 'running', ...(options.resume ? ['failed'] : [])].includes(state.tasks[task.id].status));
        if (!remaining.length) break;
        if (cancelSeen) break;
        throw new Error(`No runnable tasks remain: ${remaining.map((task) => task.id).join(', ')}`);
      }
      await Promise.race([...active.values()].map((entry) => entry.promise).filter(Boolean));
    }
  } finally {
    clearInterval(cancelPoll);
    if (active.size) await Promise.allSettled([...active.values()].map((entry) => entry.promise).filter(Boolean));
  }

  if (cancelSeen) {
    state = transitionState(state, 'cancelled', { reason: 'cancel requested' });
  } else if (Object.values(state.tasks).some((task) => ['failed', 'blocked', 'cancelled'].includes(task.status))) {
    const failures = Object.values(state.tasks).filter((task) => task.status === 'failed');
    if (failures.length && failures.every((task) => task.repairable) && state.repair_count < state.max_repairs) {
      state = transitionState(state, 'verifying', { reason: 'objective validation failed' });
      state = transitionState(state, 'repairing', { reason: 'repairable task validation failure' });
    } else {
      state = transitionState(state, 'failed', { reason: 'one or more tasks failed' });
    }
  } else {
    state = transitionState(state, 'verifying', { reason: 'task execution and declared checks completed' });
    state = transitionState(state, 'reviewing', { reason: 'ready for score command' });
  }
  await persistState();
  await appendEvent(runDir, `run.${state.status}`, {});
  if (options.autoScore !== false && state.status === 'reviewing') {
    let scored = await scorePreparedRun(root, runId);
    while (scored.state.status === 'repairing') {
      await runPreparedRun(root, runId, { resume: true, autoScore: false });
      scored = await scorePreparedRun(root, runId);
    }
    return { run_id: runId, run_dir: runDir, state: scored.state, score: scored.score, outcomes_recorded: scored.outcomes_recorded };
  }
  if (options.autoScore !== false && state.status === 'repairing') {
    return runPreparedRun(root, runId, { resume: true, autoScore: true });
  }
  return { run_id: runId, run_dir: runDir, state };
}

export async function cancelRun(root, runId) {
  const { runDir, state: loaded } = await loadRun(root, runId);
  let state = loaded;
  await writeFile(path.join(runDir, 'cancel.requested'), `${new Date().toISOString()}\n`, { mode: 0o600 });
  state.cancel_requested = true;
  if (!['completed', 'blocked', 'failed', 'cancelled'].includes(state.status)) {
    state = transitionState(state, 'cancelled', { reason: 'cancel command' });
  }
  await saveRunState(runDir, state);
  await appendEvent(runDir, 'run.cancel_requested', {});
  return { run_id: runId, state };
}

export async function getRunStatus(root, runId) {
  const { runDir, plan, state } = await loadRun(root, runId);
  const counts = {};
  for (const task of Object.values(state.tasks ?? {})) counts[task.status] = (counts[task.status] ?? 0) + 1;
  return {
    run_id: runId,
    status: state.status,
    plan_hash: state.plan_hash,
    repair_count: state.repair_count,
    task_counts: counts,
    tasks: state.tasks,
    difficulty: plan.assessment?.difficulty ?? plan.difficulty ?? null,
    run_dir: runDir,
    integration_branch: state.integration?.branch ?? null,
  };
}

async function recordOutcomes(runDir, plan, state, aggregate) {
  if (!['completed', 'blocked', 'failed', 'cancelled'].includes(state.status)) return [];
  const marker = path.join(runDir, 'outcomes.recorded');
  if (await pathExists(marker)) return [];
  const catalog = await resolveCatalog(plan);
  const globalEnabled = plan.history?.global_enabled
    ?? catalog.routing_policy?.history?.global_enabled
    ?? true;
  const recorded = [];
  for (const task of plan.tasks) {
    const result = await readJson(path.join(runDir, 'tasks', task.id, 'result.json'));
    const role = ({ planning: 'planner', implementation: 'implementer', testing: 'tester', review: 'reviewer', repair: 'implementer' })[task.role] ?? task.role;
    const outcome = {
      schema_version: '1.0',
      completed_at: new Date().toISOString(),
      features: {
        languages: task.languages ?? plan.languages ?? [],
        task_type: task.task_type ?? task.role,
        risk_tags: plan.risk_tags ?? Object.keys(plan.assessment?.risks ?? {}),
        test_types: task.test_types ?? task.test_plan?.levels ?? [],
        context_tier: plan.context_tier ?? null,
        role,
      },
      route: {
        executor_key: task.executor_key,
        model_key: task.model_key ?? task.model,
        provider: task.provider ?? null,
      },
      task_class: plan.assessment?.difficulty ?? plan.difficulty,
      quality_score: aggregate.total,
      required_tests_passed: aggregate.tests_passed,
      repair_cycles: state.repair_count,
      final_status: state.status,
      usage: {
        cache_miss_input_tokens: result.usage?.input_tokens ?? null,
        cache_hit_input_tokens: result.usage?.cached_input_tokens ?? null,
        output_tokens: result.usage?.output_tokens ?? null,
        credits: result.usage?.credits ?? null,
        estimated_cost: result.usage?.cost ?? null,
        currency: result.usage?.cost === undefined || result.usage?.cost === null ? null : 'USD',
        duration_ms: result.duration_ms ?? null,
      },
      escalated: state.repair_count > 0,
      human_effectiveness_score: null,
    };
    const safe = globalEnabled ? await appendOutcome(outcome) : redactOutcome(outcome);
    recorded.push(safe);
    await appendJsonLine(path.join(runDir, 'outcome.jsonl'), safe);
  }
  await writeFile(marker, `${new Date().toISOString()}\n`, { mode: 0o600 });
  return recorded;
}

export async function scorePreparedRun(root, runId) {
  const loaded = await loadRun(root, runId);
  const { runDir, plan } = loaded;
  let state = loaded.state;
  const aggregate = await scoreRun(runDir, { plan, state });
  if (state.status === 'reviewing') {
    if (aggregate.passed) {
      state = transitionState(state, 'integrating', { reason: 'quality gates passed' });
      await saveRunState(runDir, state);
      const commits = [];
      let unsafe = false;
      for (const task of plan.tasks.filter((item) => !item.read_only)) {
        const result = await readJson(path.join(runDir, 'tasks', task.id, 'result.json'));
        if (result.commit && !result.worktree_status) commits.push(result.commit);
        else if (result.patch || result.worktree_status) unsafe = true;
      }
      if (unsafe) {
        state = transitionState(state, 'blocked', { reason: 'writer changes are not fully committed; patches preserved for manual integration' });
      } else if (commits.length && state.integration?.worktree) {
        const pendingCommits = commits.filter((commit) => !(state.integration.applied_source_commits ?? []).includes(commit));
        const integration = await integrateCommits(state.integration.worktree, pendingCommits);
        state.integration = { ...state.integration, ...integration };
        if (integration.blocked) {
          state = transitionState(state, 'blocked', { reason: 'integration conflict; commits preserved' });
        } else {
          const integrationChecks = await runTaskTests({
            required_checks: plan.integration_checks ?? [],
            test_timeout_ms: plan.integration_test_timeout_ms,
          }, state.integration.worktree);
          await writeJsonAtomic(path.join(runDir, 'integration-result.json'), {
            branch: state.integration.branch,
            head: await currentHead(state.integration.worktree),
            checks: integrationChecks,
            passed: integrationChecks.every((check) => check.passed),
          });
          state = transitionState(
            state,
            integrationChecks.every((check) => check.passed) ? 'completed' : 'blocked',
            { reason: integrationChecks.every((check) => check.passed) ? 'verified commits integrated on isolated branch' : 'integration checks failed; evidence preserved' },
          );
        }
      } else {
        state = transitionState(state, 'completed', { reason: commits.length ? 'integration worktree unavailable' : 'no writer commits required' });
      }
    } else if (aggregate.verdict === 'repair') {
      state = transitionState(state, 'repairing', { reason: aggregate.reasons.join('; ') });
    } else if (aggregate.verdict === 'blocked') {
      state = transitionState(state, 'blocked', { reason: aggregate.reasons.join('; ') });
    } else {
      state = transitionState(state, 'failed', { reason: aggregate.reasons.join('; ') });
    }
    await saveRunState(runDir, state);
    await appendEvent(runDir, `score.${aggregate.verdict}`, { total: aggregate.total, reasons: aggregate.reasons });
  }
  const outcomes = await recordOutcomes(runDir, plan, state, aggregate);
  return { run_id: runId, score: aggregate, state, outcomes_recorded: outcomes.length };
}
