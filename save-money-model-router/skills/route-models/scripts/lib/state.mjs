import { readJson, writeJsonAtomic } from './util.mjs';

export const STATES = [
  'assessed',
  'planned',
  'awaiting_approval',
  'prepared',
  'running',
  'verifying',
  'reviewing',
  'repairing',
  'integrating',
  'completed',
  'blocked',
  'failed',
  'cancelled',
];

export const TERMINAL_STATES = new Set(['completed', 'blocked', 'failed', 'cancelled']);

const TRANSITIONS = {
  assessed: ['planned', 'blocked', 'cancelled'],
  planned: ['awaiting_approval', 'blocked', 'cancelled'],
  awaiting_approval: ['prepared', 'blocked', 'cancelled'],
  prepared: ['running', 'blocked', 'failed', 'cancelled'],
  running: ['verifying', 'blocked', 'failed', 'cancelled'],
  verifying: ['reviewing', 'repairing', 'blocked', 'failed', 'cancelled'],
  reviewing: ['repairing', 'integrating', 'blocked', 'failed', 'cancelled'],
  repairing: ['running', 'verifying', 'blocked', 'failed', 'cancelled'],
  integrating: ['completed', 'blocked', 'failed', 'cancelled'],
  completed: [],
  blocked: [],
  failed: [],
  cancelled: [],
};

export function canTransition(current, next, context = {}) {
  const currentName = typeof current === 'string' ? current : current?.status;
  if (!STATES.includes(currentName) || !STATES.includes(next)) return false;
  if (!(TRANSITIONS[currentName] ?? []).includes(next)) return false;
  if (next === 'repairing') {
    const repairCount = Number(context.repairCount ?? current?.repair_count ?? 0);
    const maxRepairs = Number(context.maxRepairs ?? current?.max_repairs ?? 2);
    if (repairCount >= maxRepairs) return false;
  }
  return true;
}

export function transitionState(current, next, context = {}) {
  const currentName = typeof current === 'string' ? current : current?.status;
  if (!canTransition(current, next, context)) {
    if (TERMINAL_STATES.has(currentName)) throw new Error(`Terminal state ${currentName} cannot transition to ${next}`);
    if (next === 'repairing') throw new Error(`Repair limit reached; cannot transition from ${currentName} to repairing`);
    throw new Error(`Invalid state transition: ${currentName} -> ${next}`);
  }
  if (typeof current === 'string') return next;
  const now = context.now ? new Date(context.now).toISOString() : new Date().toISOString();
  const repairCount = next === 'repairing' ? Number(current.repair_count ?? 0) + 1 : Number(current.repair_count ?? 0);
  return {
    ...current,
    status: next,
    repair_count: repairCount,
    updated_at: now,
    state_history: [
      ...(current.state_history ?? []),
      { from: currentName, to: next, at: now, reason: context.reason ?? null },
    ],
  };
}

export function createInitialState(runId, planHash, tasks, options = {}) {
  const now = options.now ? new Date(options.now).toISOString() : new Date().toISOString();
  return {
    schema_version: 1,
    run_id: runId,
    plan_hash: planHash,
    status: 'prepared',
    repair_count: 0,
    max_repairs: 2,
    cancel_requested: false,
    created_at: now,
    updated_at: now,
    state_history: [
      { from: 'assessed', to: 'planned', at: now, reason: 'approved plan loaded' },
      { from: 'planned', to: 'awaiting_approval', at: now, reason: 'approval hash required' },
      { from: 'awaiting_approval', to: 'prepared', at: now, reason: 'approval hash verified' },
    ],
    tasks: Object.fromEntries(tasks.map((task) => [task.id, {
      status: 'pending',
      attempts: 0,
      session_id: null,
      worktree: task.worktree ?? null,
      branch: task.branch ?? null,
      error: null,
    }])),
  };
}

export function transitionTask(state, taskId, next, details = {}) {
  const allowed = {
    pending: ['running', 'cancelled', 'blocked'],
    running: ['succeeded', 'failed', 'cancelled', 'blocked'],
    failed: ['running', 'blocked'],
    succeeded: [],
    cancelled: [],
    blocked: [],
  };
  const task = state.tasks?.[taskId];
  if (!task) throw new Error(`Unknown task: ${taskId}`);
  if (!(allowed[task.status] ?? []).includes(next)) throw new Error(`Invalid task transition: ${task.status} -> ${next}`);
  const nextTask = {
    ...task,
    ...details,
    status: next,
    attempts: next === 'running' ? Number(task.attempts ?? 0) + 1 : Number(task.attempts ?? 0),
  };
  return { ...state, updated_at: new Date().toISOString(), tasks: { ...state.tasks, [taskId]: nextTask } };
}

export async function loadState(filePath) {
  return readJson(filePath);
}

export async function saveState(filePath, state) {
  await writeJsonAtomic(filePath, state);
  return state;
}
