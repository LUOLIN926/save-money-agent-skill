import assert from 'node:assert/strict';
import test from 'node:test';

import {
  STATES,
  canTransition,
  createInitialState,
  transitionState,
  transitionTask,
} from '../lib/state.mjs';

test('run state machine exposes the fixed workflow and accepts the happy path', () => {
  assert.deepEqual(STATES, [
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
  ]);

  const path = [
    'assessed',
    'planned',
    'awaiting_approval',
    'prepared',
    'running',
    'verifying',
    'reviewing',
    'integrating',
    'completed',
  ];
  let current = path[0];
  for (const next of path.slice(1)) {
    assert.equal(canTransition(current, next), true, `${current} -> ${next}`);
    current = transitionState(current, next);
    assert.equal(current, next);
  }
});

test('state machine rejects shortcuts, unknown states, and terminal-state mutation', () => {
  assert.equal(canTransition('assessed', 'running'), false);
  assert.equal(canTransition('unknown', 'planned'), false);
  assert.equal(canTransition('completed', 'running'), false);
  assert.throws(() => transitionState('assessed', 'running'), /invalid state transition/i);
  for (const terminal of ['completed', 'blocked', 'failed', 'cancelled']) {
    assert.throws(() => transitionState(terminal, 'running'), /terminal state/i);
  }
});

test('repair loop allows at most two repair entries', () => {
  let run = {
    status: 'reviewing',
    repair_count: 0,
    max_repairs: 2,
    state_history: [],
  };
  const cycle = () => {
    run = transitionState(run, 'repairing', { now: '2026-07-15T00:00:00Z' });
    run = transitionState(run, 'running', { now: '2026-07-15T00:00:01Z' });
    run = transitionState(run, 'verifying', { now: '2026-07-15T00:00:02Z' });
    run = transitionState(run, 'reviewing', { now: '2026-07-15T00:00:03Z' });
  };
  cycle();
  assert.equal(run.repair_count, 1);
  cycle();
  assert.equal(run.repair_count, 2);
  assert.equal(canTransition(run, 'repairing'), false);
  assert.throws(() => transitionState(run, 'repairing'), /repair limit/i);
});

test('prepared state records approval history and task attempts deterministically', () => {
  let state = createInitialState('run-1', 'a'.repeat(64), [{ id: 'implement' }], {
    now: '2026-07-15T00:00:00Z',
  });
  assert.equal(state.status, 'prepared');
  assert.equal(state.plan_hash, 'a'.repeat(64));
  assert.deepEqual(state.state_history.map(({ from, to }) => [from, to]), [
    ['assessed', 'planned'],
    ['planned', 'awaiting_approval'],
    ['awaiting_approval', 'prepared'],
  ]);

  state = transitionTask(state, 'implement', 'running', { session_id: 'session-1' });
  assert.equal(state.tasks.implement.attempts, 1);
  assert.equal(state.tasks.implement.session_id, 'session-1');
  state = transitionTask(state, 'implement', 'failed', { error: 'transient' });
  state = transitionTask(state, 'implement', 'running', { session_id: 'session-2' });
  assert.equal(state.tasks.implement.attempts, 2);
  state = transitionTask(state, 'implement', 'succeeded');
  assert.throws(() => transitionTask(state, 'implement', 'running'), /invalid task transition/i);
});
