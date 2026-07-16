#!/usr/bin/env node

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const args = process.argv.slice(2);
const option = (name, fallback = undefined) => {
  const index = args.indexOf(name);
  return index === -1 ? fallback : args[index + 1];
};
const mode = option('--mode', 'success');

if (mode === 'success') {
  process.stdout.write(`${JSON.stringify({ type: 'started', sessionId: 'mock-session' })}\n`);
  process.stdout.write(`${JSON.stringify({ type: 'result', status: 'completed', usage: { inputTokens: 10, outputTokens: 4 } })}\n`);
} else if (mode === 'malformed-jsonl') {
  process.stdout.write(`${JSON.stringify({ type: 'started', sessionId: 'partial-session' })}\n`);
  process.stdout.write('{"type":"delta"\n');
  process.stdout.write('not-json\n');
  process.stdout.write(`${JSON.stringify({ type: 'result', status: 'completed' })}\n`);
} else if (mode === 'partial-line') {
  process.stdout.write(JSON.stringify({ type: 'result', status: 'completed' }));
} else if (mode === 'permission-denied') {
  process.stderr.write('permission denied by fixture\n');
  process.exitCode = 77;
} else if (mode === 'fail') {
  process.stderr.write('fixture failure\n');
  process.exitCode = Number(option('--exit-code', '1'));
} else if (mode === 'transient-once') {
  const statePath = option('--state');
  if (!statePath) throw new Error('--state is required for transient-once');
  let attempts = 0;
  try {
    attempts = Number(await readFile(statePath, 'utf8')) || 0;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  attempts += 1;
  await writeFile(statePath, String(attempts));
  if (attempts === 1) {
    process.stderr.write('temporarily unavailable\n');
    process.exitCode = 75;
  } else {
    process.stdout.write(`${JSON.stringify({ type: 'result', status: 'completed', attempts })}\n`);
  }
} else if (mode === 'hang') {
  process.stdout.write(`${JSON.stringify({ type: 'started', sessionId: 'hanging-session' })}\n`);
  setInterval(() => {}, 1_000);
} else if (mode === 'cancel-aware') {
  const signalPath = option('--signal-file');
  process.stdout.write(`${JSON.stringify({ type: 'started', sessionId: 'cancel-session' })}\n`);
  process.on('SIGTERM', async () => {
    if (signalPath) await writeFile(signalPath, 'SIGTERM');
    process.exit(143);
  });
  setInterval(() => {}, 1_000);
} else if (mode === 'echo-args') {
  process.stdout.write(`${JSON.stringify({ args: args.slice(args.indexOf('--') + 1) })}\n`);
} else if (mode === 'implement-file') {
  const worktree = option('--worktree');
  const relativePath = option('--path', 'src/candidate.txt');
  const target = path.join(worktree, relativePath);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, 'candidate-visible\n');
  spawnSync('git', ['-C', worktree, 'add', relativePath], { stdio: 'inherit' });
  const committed = spawnSync('git', ['-C', worktree, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-m', 'fixture candidate'], { encoding: 'utf8' });
  if (committed.status !== 0) {
    process.stderr.write(committed.stderr || 'commit failed\n');
    process.exitCode = committed.status || 1;
  } else {
    process.stdout.write(`${JSON.stringify({ type: 'result', result: { status: 'succeeded', changes: [relativePath], tests: [], blockers: [] } })}\n`);
  }
} else if (mode === 'implement-cycle') {
  const worktree = option('--worktree');
  const statePath = option('--state');
  if (!statePath) throw new Error('--state is required for implement-cycle');
  let attempt = 0;
  try {
    attempt = Number(await readFile(statePath, 'utf8')) || 0;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  attempt += 1;
  await writeFile(statePath, String(attempt));
  const relativePath = 'src/candidate.txt';
  const target = path.join(worktree, relativePath);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, `candidate-attempt-${attempt}\n`);
  spawnSync('git', ['-C', worktree, 'add', relativePath], { stdio: 'inherit' });
  const committed = spawnSync('git', ['-C', worktree, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-m', `fixture candidate attempt ${attempt}`], { encoding: 'utf8' });
  if (committed.status !== 0) {
    process.stderr.write(committed.stderr || 'commit failed\n');
    process.exitCode = committed.status || 1;
  } else {
    process.stdout.write(`${JSON.stringify({ type: 'result', result: { status: 'succeeded', changes: [relativePath], tests: [], blockers: [] } })}\n`);
  }
} else if (mode === 'review-file') {
  const worktree = option('--worktree');
  let visible = false;
  try { visible = (await readFile(path.join(worktree, 'src', 'candidate.txt'), 'utf8')).includes('candidate-visible'); } catch {}
  process.stdout.write(`${JSON.stringify({
    type: 'result',
    result: {
      scores: {
        correctness: visible ? 40 : 0,
        test_evidence: visible ? 20 : 0,
        security_risk: visible ? 15 : 0,
        maintainability_scope: visible ? 15 : 0,
        delivery_documentation: visible ? 10 : 0,
      },
      findings: visible ? [] : [{ severity: 'high', message: 'candidate not visible' }],
      confidence: 1,
      verdict: visible ? 'pass' : 'block',
    },
  })}\n`);
} else if (mode === 'review-pass') {
  process.stdout.write(`${JSON.stringify({
    type: 'result',
    result: {
      scores: {
        correctness: 40,
        test_evidence: 20,
        security_risk: 15,
        maintainability_scope: 15,
        delivery_documentation: 10,
      },
      findings: [],
      confidence: 1,
      verdict: 'pass',
    },
  })}\n`);
} else if (mode === 'review-cycle') {
  const worktree = option('--worktree');
  let content = '';
  try { content = await readFile(path.join(worktree, 'src', 'candidate.txt'), 'utf8'); } catch {}
  const passed = content.includes('candidate-attempt-2');
  process.stdout.write(`${JSON.stringify({
    type: 'result',
    result: {
      scores: {
        correctness: passed ? 40 : 30,
        test_evidence: passed ? 20 : 15,
        security_risk: 15,
        maintainability_scope: 15,
        delivery_documentation: 10,
      },
      findings: passed ? [] : [{ severity: 'medium', message: 'candidate needs one repair cycle' }],
      confidence: 1,
      verdict: passed ? 'pass' : 'repair',
    },
  })}\n`);
} else {
  process.stderr.write(`unknown fixture mode: ${mode}\n`);
  process.exitCode = 64;
}
