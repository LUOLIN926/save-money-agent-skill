import { readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { readJson, writeJsonAtomic } from './util.mjs';
import { redactSecrets, redactText } from './artifacts.mjs';

export const SCORE_WEIGHTS = {
  correctness: 40,
  test_evidence: 20,
  security_risk: 15,
  maintainability_scope: 15,
  delivery_documentation: 10,
};

const SCORE_ALIASES = {
  correctness: ['correctness'],
  test_evidence: ['test_evidence', 'testEvidence', 'tests'],
  security_risk: ['security_risk', 'securityRisk', 'security', 'safety'],
  maintainability_scope: ['maintainability_scope', 'maintainabilityScope', 'maintainability'],
  delivery_documentation: ['delivery_documentation', 'deliveryDocumentation', 'delivery', 'contract'],
};

function scoreValue(scores, dimension, maximum) {
  for (const key of SCORE_ALIASES[dimension]) {
    if (scores?.[key] === undefined) continue;
    const raw = Number(scores[key]);
    if (!Number.isFinite(raw) || raw < 0) throw new Error(`Invalid ${dimension} score`);
    if (raw <= maximum) return raw;
    if (raw <= 100) return (raw / 100) * maximum;
    throw new Error(`Invalid ${dimension} score`);
  }
  return 0;
}

export function normalizeScorecard(scorecard) {
  const scores = {};
  for (const [dimension, maximum] of Object.entries(SCORE_WEIGHTS)) {
    scores[dimension] = scoreValue(scorecard.scores ?? scorecard, dimension, maximum);
  }
  const findings = (scorecard.findings ?? []).map((finding) => ({
    ...redactSecrets(finding),
    severity: String(finding.severity ?? 'low').toLowerCase(),
  }));
  const rawVerdict = String(scorecard.verdict ?? 'pass').toLowerCase();
  const verdict = ({ block: 'blocked', blocked: 'blocked', fail: 'failed', failed: 'failed', repair: 'repair', pass: 'pass' })[rawVerdict] ?? 'failed';
  return {
    ...redactSecrets(scorecard),
    reviewer: {
      ...(redactSecrets(scorecard.reviewer ?? {})),
      provider: scorecard.reviewer?.provider ?? scorecard.reviewer_route?.provider ?? scorecard.provider ?? null,
      model: scorecard.reviewer?.model ?? scorecard.reviewer_route?.model_key ?? scorecard.model ?? null,
    },
    scores,
    findings,
    verdict,
    total: Object.values(scores).reduce((sum, score) => sum + score, 0),
  };
}

export function aggregateScores(scorecards, options = {}) {
  const normalized = (scorecards ?? []).map(normalizeScorecard);
  const reviewerCount = normalized.length;
  const difficulty = options.difficulty ?? 'Standard';
  const requiredReviewers = ['Hard', 'Critical'].includes(difficulty) ? 2 : 1;
  const providers = new Set(normalized.map((card) => card.reviewer.provider).filter(Boolean));
  const implementerProviders = new Set([
    ...(options.implementerProviders ?? []),
    ...(options.implementerProvider ? [options.implementerProvider] : []),
  ].filter(Boolean));
  const crossProviderReviewer = [...providers].some((provider) => !implementerProviders.has(provider));
  const providerIndependent = !['Hard', 'Critical'].includes(difficulty)
    || (implementerProviders.size > 0 && crossProviderReviewer);
  const independenceDowngrade = ['Tiny', 'Standard'].includes(difficulty)
    && implementerProviders.size > 0
    && !crossProviderReviewer;
  const scores = {};
  for (const dimension of Object.keys(SCORE_WEIGHTS)) {
    scores[dimension] = reviewerCount
      ? Math.min(...normalized.map((card) => card.scores[dimension]))
      : 0;
  }
  const total = Object.values(scores).reduce((sum, value) => sum + value, 0);
  const findings = normalized.flatMap((card) => card.findings);
  const severeFindings = findings.filter((finding) => ['high', 'critical'].includes(finding.severity));
  const reviewerVerdicts = normalized.map((card) => card.verdict);
  const testsPassed = options.testsPassed !== false
    && normalized.every((card) => card.objective_checks_passed !== false);
  const repairCount = Number(options.repairCount ?? 0);
  const maxRepairs = Number(options.maxRepairs ?? 2);
  const reasons = [];
  if (reviewerCount < requiredReviewers) reasons.push(`requires ${requiredReviewers} independent reviewer(s)`);
  if (!providerIndependent) reasons.push('Hard/Critical review requires at least one provider different from the implementer');
  if (!testsPassed) reasons.push('required tests did not all pass');
  if (severeFindings.length) reasons.push('high or critical findings remain');
  if (total < 80) reasons.push(`quality score ${total.toFixed(1)} is below 80`);
  if (reviewerVerdicts.includes('blocked')) reasons.push('a reviewer blocked the candidate');
  else if (reviewerVerdicts.includes('failed')) reasons.push('a reviewer failed the candidate');
  else if (reviewerVerdicts.includes('repair')) reasons.push('a reviewer requires repair');
  const passed = reasons.length === 0;
  const repairAllowed = !passed && repairCount < maxRepairs && providerIndependent && reviewerCount >= requiredReviewers;
  let verdict = 'pass';
  if (!passed) {
    if (!providerIndependent || reviewerCount < requiredReviewers || reviewerVerdicts.includes('blocked')) verdict = 'blocked';
    else if (reviewerVerdicts.includes('failed')) verdict = 'failed';
    else if (repairAllowed) verdict = 'repair';
    else verdict = 'failed';
  }
  return {
    difficulty,
    reviewer_count: reviewerCount,
    required_reviewers: requiredReviewers,
    providers: [...providers],
    implementer_providers: [...implementerProviders],
    provider_independent: providerIndependent,
    independence_downgrade: independenceDowngrade,
    tests_passed: testsPassed,
    scores,
    total,
    findings,
    reviewer_verdicts: reviewerVerdicts,
    severe_findings: severeFindings,
    repair_count: repairCount,
    max_repairs: maxRepairs,
    repair_allowed: repairAllowed,
    passed,
    verdict,
    reasons,
  };
}

function scorecardMarkdown(result) {
  const scoreRows = Object.entries(result.scores).map(([key, value]) => `| ${key} | ${value.toFixed(1)} | ${SCORE_WEIGHTS[key]} |`).join('\n');
  const findings = result.findings.length
    ? result.findings.map((finding) => `- **${finding.severity}** ${redactText(finding.message ?? finding.title ?? 'Finding')}`).join('\n')
    : '- None';
  return `# Review Scorecard

## Verdict

${result.verdict.toUpperCase()} — ${result.total.toFixed(1)}/100

| Dimension | Score | Maximum |
|---|---:|---:|
${scoreRows}

## Findings

${findings}

## Gates

- Tests passed: ${result.tests_passed}
- Provider-independent review: ${result.provider_independent}
- Repair count: ${result.repair_count}/${result.max_repairs}
- Reasons: ${result.reasons.join('; ') || 'none'}
`;
}

async function discoverTaskDirs(runDir) {
  const tasksDir = path.join(runDir, 'tasks');
  try {
    const entries = await readdir(tasksDir, { withFileTypes: true });
    return entries.filter((entry) => entry.isDirectory()).map((entry) => path.join(tasksDir, entry.name));
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}

export async function scoreRun(runDir, options = {}) {
  const plan = options.plan ?? await readJson(path.join(runDir, 'plan.json'));
  const state = options.state ?? await readJson(path.join(runDir, 'state.json'));
  const taskDirs = await discoverTaskDirs(runDir);
  const scorecards = [];
  let testsPassed = true;
  for (const taskDir of taskDirs) {
    const taskId = path.basename(taskDir);
    const plannedTask = (plan.tasks ?? []).find((task) => task.id === taskId);
    try {
      const card = await readJson(path.join(taskDir, 'review-scorecard.json'));
      if (card.verdict !== 'pending' || Object.values(card.scores ?? {}).some((value) => Number(value) > 0)) {
        scorecards.push({
          ...card,
          reviewer: {
            provider: plannedTask?.provider ?? null,
            model: plannedTask?.model_key ?? plannedTask?.model ?? null,
          },
        });
      }
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    try {
      const result = await readJson(path.join(taskDir, 'result.json'));
      const requiredCommands = plannedTask?.required_checks ?? plannedTask?.test_plan?.commands ?? plannedTask?.test_commands ?? [];
      if ((result.tests ?? []).length < requiredCommands.length) testsPassed = false;
      for (const test of result.tests ?? []) {
        const expected = Number(test.expected_exit_code ?? 0);
        if (test.passed === false || Number(test.exit_code) !== expected) testsPassed = false;
      }
      if (result.status === 'failed') testsPassed = false;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  for (const [taskId, taskState] of Object.entries(state.tasks ?? {})) {
    const plannedTask = (plan.tasks ?? []).find((task) => task.id === taskId);
    if (plannedTask?.role !== 'repair' && taskState.status !== 'succeeded') testsPassed = false;
  }
  const aggregate = aggregateScores(scorecards, {
    difficulty: plan.assessment?.difficulty ?? plan.difficulty ?? 'Standard',
    testsPassed,
    repairCount: state.repair_count,
    maxRepairs: state.max_repairs,
    implementerProviders: (plan.tasks ?? [])
      .filter((task) => ['implementation', 'implementer', 'repair'].includes(String(task.role).toLowerCase()))
      .map((task) => task.provider)
      .filter(Boolean),
  });
  await writeJsonAtomic(path.join(runDir, 'review-scorecard.json'), aggregate);
  await writeFile(path.join(runDir, 'review-scorecard.md'), scorecardMarkdown(aggregate), { mode: 0o600 });
  return aggregate;
}
