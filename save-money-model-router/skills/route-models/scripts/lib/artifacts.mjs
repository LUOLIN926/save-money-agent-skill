import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { assertSafeId, resolveInside, writeJsonAtomic } from './util.mjs';

const SECRET_PATTERNS = [
  [/\b(sk-(?:proj-|ant-)?[A-Za-z0-9_-]{12,})\b/g, '[REDACTED_API_KEY]'],
  [/\b(gh[pousr]_[A-Za-z0-9]{20,})\b/g, '[REDACTED_GITHUB_TOKEN]'],
  [/\b(AKIA[0-9A-Z]{16})\b/g, '[REDACTED_AWS_KEY]'],
  [/((?:authorization|proxy-authorization)\s*[:=]\s*(?:bearer|basic)\s+)[^\s,"'}]+/gi, '$1[REDACTED]'],
  [/((?:api[_-]?key|access[_-]?token|auth[_-]?token|client[_-]?secret|password)\s*[:=]\s*)["']?[^\s,"'}]+["']?/gi, '$1[REDACTED]'],
  [/([?&](?:api[_-]?key|access[_-]?token|token|key)=)[^&\s]+/gi, '$1[REDACTED]'],
];

export function redactText(value) {
  let output = String(value ?? '');
  for (const [pattern, replacement] of SECRET_PATTERNS) output = output.replace(pattern, replacement);
  return output;
}

export function redactSecrets(value, seen = new WeakSet()) {
  if (typeof value === 'string') return redactText(value);
  if (value === null || typeof value !== 'object') return value;
  if (seen.has(value)) return '[CIRCULAR]';
  seen.add(value);
  if (Array.isArray(value)) return value.map((item) => redactSecrets(item, seen));
  const result = {};
  for (const [key, item] of Object.entries(value)) {
    if (/^(?:env|environment|headers)$/i.test(key)) {
      result[key] = '[REDACTED]';
    } else if (/(?:secret|password|api[_-]?key|access[_-]?token|authorization)/i.test(key)) {
      result[key] = '[REDACTED]';
    } else {
      result[key] = redactSecrets(item, seen);
    }
  }
  return result;
}

function markdownList(values, empty = 'None') {
  if (!Array.isArray(values) || values.length === 0) return `- ${empty}`;
  return values.map((value) => `- ${redactText(typeof value === 'string' ? value : JSON.stringify(value))}`).join('\n');
}

export function renderTaskBrief(task) {
  return `# Task Brief: ${redactText(task.title ?? task.id)}

## Objective

${redactText(task.objective ?? task.goal ?? task.description ?? '')}

## Confirmed decisions

${markdownList(task.decisions)}

## Context

${redactText(task.context ?? '')}

## In scope

${markdownList(task.in_scope ?? task.scope)}

## Out of scope

${markdownList(task.out_of_scope)}

## Allowed paths

${markdownList(task.allowed_paths ?? task.paths)}

## Interface constraints

${markdownList(task.interface_constraints)}

## Dependencies

${markdownList(task.depends_on)}

## Completion criteria

${markdownList(task.acceptance_criteria ?? task.completion_criteria)}

## Permissions and escalation

${markdownList(task.permissions)}
${markdownList(task.escalation_conditions)}
`;
}

export function renderTestPlan(task) {
  const plan = task.test_plan ?? {};
  return `# Test Plan: ${redactText(task.title ?? task.id)}

## Required commands

${markdownList(plan.commands ?? task.test_commands)}

## Test levels

${markdownList(plan.levels)}

## Boundary and failure scenarios

${markdownList(plan.scenarios ?? task.test_scenarios)}

## Required evidence

${markdownList(plan.evidence ?? ['Record each command, exit code, and relevant redacted output.'])}

Evidence must come from actual command execution. Do not invent passing results or usage data.
`;
}

export function emptyResult(task) {
  return {
    status: 'pending',
    task_id: task.id,
    session_id: null,
    executor: task.executor ?? null,
    model: task.model ?? null,
    changes: [],
    commit: null,
    patch: null,
    tests: [],
    blockers: [],
    usage: null,
    cost: null,
  };
}

export function emptyScorecard(task) {
  return {
    task_id: task.id,
    reviewer: { provider: null, model: null },
    scores: {
      correctness: 0,
      test_evidence: 0,
      security_risk: 0,
      maintainability_scope: 0,
      delivery_documentation: 0,
    },
    findings: [],
    confidence: 0,
    verdict: 'pending',
  };
}

export async function writeTaskArtifacts(runDir, task) {
  assertSafeId(task.id, 'task id');
  const taskDir = resolveInside(runDir, 'tasks', task.id);
  await mkdir(taskDir, { recursive: true });
  const redacted = redactSecrets({
    ...task,
    output_contract: {
      schema: task.role === 'review' ? 'scorecard.schema.json' : 'result.schema.json',
      required: true,
    },
  });
  await writeJsonAtomic(path.join(taskDir, 'task.json'), redacted);
  await writeFile(path.join(taskDir, 'task-brief.md'), renderTaskBrief(redacted), { mode: 0o600 });
  await writeFile(path.join(taskDir, 'test-plan.md'), renderTestPlan(redacted), { mode: 0o600 });
  await writeJsonAtomic(path.join(taskDir, 'result.json'), emptyResult(redacted));
  await writeJsonAtomic(path.join(taskDir, 'review-scorecard.json'), emptyScorecard(redacted));
  await writeFile(path.join(taskDir, 'delivery-report.md'), `# Delivery Report: ${redactText(task.title ?? task.id)}\n\nPending execution.\n`, { mode: 0o600 });
  await writeFile(path.join(taskDir, 'review-scorecard.md'), `# Review Scorecard: ${redactText(task.title ?? task.id)}\n\nPending review.\n`, { mode: 0o600 });
  return taskDir;
}

export async function writeDeliveryReport(taskDir, task, result) {
  const safe = redactSecrets(result);
  const tests = Array.isArray(safe.tests)
    ? safe.tests.map((test) => `- \`${redactText(test.command ?? 'unknown')}\`: exit ${test.exit_code ?? 'unknown'}`).join('\n')
    : '- None recorded';
  const content = `# Delivery Report: ${redactText(task.title ?? task.id)}

## Status

${redactText(safe.status)}

## Implementation

${markdownList(safe.changes)}

## Verification evidence

${tests}

## Remaining risks and blockers

${markdownList([...(safe.risks ?? []), ...(safe.blockers ?? [])])}

## Integration and rollback

${redactText(safe.integration ?? 'Integrate only from the isolated worker commit/patch after review. Roll back by omitting or reverting that commit.')}
`;
  await writeFile(path.join(taskDir, 'delivery-report.md'), content, { mode: 0o600 });
}

export function renderReviewScorecard(task, scorecard) {
  const safe = redactSecrets(scorecard);
  const scores = Object.entries(safe.scores ?? {})
    .map(([dimension, value]) => `| ${redactText(dimension)} | ${value} |`)
    .join('\n') || '| pending | 0 |';
  const findings = (safe.findings ?? []).map((finding, index) => {
    const evidenceItems = Array.isArray(finding.evidence) ? finding.evidence : finding.evidence ? [finding.evidence] : [];
    const evidence = evidenceItems
      .map((item) => `  - ${redactText(item.path ?? item.file ?? 'no path')}${item.line ? `:${item.line}` : ''}${item.check_id ? ` (check ${redactText(item.check_id)})` : ''}`)
      .join('\n');
    return `### ${redactText(finding.id ?? `F-${index + 1}`)} — ${redactText(finding.severity ?? 'Low')}

${redactText(finding.title ?? finding.message ?? finding.claim ?? 'Finding')}

- Claim: ${redactText(finding.claim ?? finding.message ?? '')}
- Confidence: ${finding.confidence ?? safe.confidence ?? 'unknown'}
- Recommendation: ${redactText(finding.recommendation ?? '')}
- Evidence:
${evidence || '  - none supplied'}`;
  }).join('\n\n') || 'No findings.';
  return `# Review Scorecard: ${redactText(task.title ?? task.id)}

## Verdict

${redactText(safe.verdict ?? 'pending')}

## Dimension scores

| Dimension | Score |
|---|---:|
${scores}

## Findings and evidence

${findings}

## Review confidence

${safe.confidence ?? 'unknown'}
`;
}

export async function writeReviewScorecard(taskDir, task, scorecard) {
  const safe = redactSecrets(scorecard);
  await writeJsonAtomic(path.join(taskDir, 'review-scorecard.json'), safe);
  await writeFile(path.join(taskDir, 'review-scorecard.md'), renderReviewScorecard(task, safe), { mode: 0o600 });
  return safe;
}
