import { canonicalize, sha256 } from './util.mjs';
import { selectRoutes } from './catalog.mjs';
import { resolveCapabilityRequirements } from './artificial-analysis.mjs';

export { canonicalize } from './util.mjs';

export const DIMENSIONS = [
  'ambiguity',
  'repo_breadth',
  'implementation_risk',
  'test_debug_burden',
  'security_data_risk',
  'context_size',
  'task_dependencies',
  'external_environment',
];

const ALIASES = {
  ambiguity: ['ambiguity', 'requirements_ambiguity'],
  repo_breadth: ['repo_breadth', 'repository_breadth', 'breadth'],
  implementation_risk: ['implementation_risk', 'risk'],
  test_debug_burden: ['test_debug_burden', 'test_burden', 'testing'],
  security_data_risk: ['security_data_risk', 'security', 'data_risk'],
  context_size: ['context_size', 'context_length', 'context'],
  task_dependencies: ['task_dependencies', 'dependencies', 'dependency'],
  external_environment: ['external_environment', 'external', 'environment'],
};

function clampScore(value) {
  const score = Number(value);
  if (!Number.isFinite(score)) return 0;
  return Math.max(0, Math.min(3, Math.round(score)));
}

function explicitScore(source, dimension) {
  for (const key of ALIASES[dimension]) {
    if (source[key] !== undefined) {
      const value = Number(source[key]);
      if (!Number.isInteger(value) || value < 0 || value > 3) {
        throw new Error(`${dimension} must be an integer from 0 to 3`);
      }
      return value;
    }
  }
  return undefined;
}

function keywordScore(text, groups) {
  let score = 0;
  for (const [value, pattern] of groups) {
    if (pattern.test(text)) score = Math.max(score, value);
  }
  return score;
}

function heuristicScores(input) {
  const text = [input.task, input.prompt, input.goal, input.summary, input.description]
    .filter((value) => typeof value === 'string')
    .join(' ')
    .toLowerCase();
  const files = Array.isArray(input.files) ? input.files.length : 0;
  const tasks = Array.isArray(input.tasks) ? input.tasks.length : 0;
  return {
    ambiguity: keywordScore(text, [[3, /unknown requirements|highly ambiguous|research spike/], [2, /ambiguous|unclear|design decision|explore/], [1, /choose|investigate|consider/]]),
    repo_breadth: files > 30 ? 3 : files > 10 ? 2 : files > 1 ? 1 : keywordScore(text, [[3, /multi[- ]repo|whole repository/], [2, /cross[- ]module|multiple services|monorepo/], [1, /several files|module/]]),
    implementation_risk: keywordScore(text, [[3, /irreversible|destructive|production migration|breaking public api/], [2, /migration|concurrency|public api|performance critical/], [1, /refactor|behavior change|dependency upgrade/]]),
    test_debug_burden: keywordScore(text, [[3, /flaky|race condition|production-only|hard to reproduce/], [2, /integration test|end-to-end|debug unknown|distributed/], [1, /unit test|regression|debug/]]),
    security_data_risk: keywordScore(text, [[3, /authentication|authorization|payment|secret|pii|sensitive data|security critical/], [2, /permission|privacy|encryption|credential/], [1, /user data|access control/]]),
    context_size: text.length > 30_000 ? 3 : text.length > 10_000 ? 2 : text.length > 3_000 ? 1 : 0,
    task_dependencies: tasks > 12 ? 3 : tasks > 5 ? 2 : tasks > 1 ? 1 : keywordScore(text, [[3, /complex dag|many dependent tasks/], [2, /depends on several|multi[- ]phase/], [1, /depends on|prerequisite/]]),
    external_environment: keywordScore(text, [[3, /production deploy|external state|third-party outage/], [2, /external api|cloud service|remote environment/], [1, /network|external tool|database/]]),
  };
}

export function scoreAssessment(input = {}) {
  const explicit = input.dimensions ?? input.scores ?? input.assessment?.dimensions ?? input;
  const heuristics = heuristicScores(input);
  const dimensions = {};
  for (const dimension of DIMENSIONS) {
    dimensions[dimension] = explicitScore(explicit, dimension) ?? heuristics[dimension] ?? 0;
  }
  const total = DIMENSIONS.reduce((sum, dimension) => sum + dimensions[dimension], 0);
  const risks = { ...(input.risks ?? {}), ...(input.assessment?.risks ?? {}) };
  const forceCritical = dimensions.security_data_risk === 3
    || (dimensions.implementation_risk === 3 && /irreversible|destructive|production migration/.test(
      [input.task, input.prompt, input.goal, input.summary, input.description].filter((value) => typeof value === 'string').join(' ').toLowerCase(),
    ))
    || clampScore(risks.security) === 3
    || clampScore(risks.data) === 3
    || clampScore(risks.irreversible) === 3
    || clampScore(risks.authentication ?? risks.auth) === 3
    || clampScore(risks.payment) === 3
    || clampScore(risks.secrets ?? risks.secret) === 3
    || clampScore(risks.sensitive_data) === 3
    || clampScore(risks.destructive_data_handling ?? risks.destructive) === 3
    || input.irreversible === true;
  const result = { dimensions, total, forceCritical, risks };
  result.difficulty = classifyDifficulty(result);
  return result;
}

export function classifyDifficulty(totalOrAssessment, options = {}) {
  const assessment = typeof totalOrAssessment === 'object'
    ? totalOrAssessment
    : { total: Number(totalOrAssessment), ...options };
  const total = Number(assessment.total ?? 0);
  const scores = assessment.dimensions ?? assessment.scores ?? options.scores ?? {};
  const risks = assessment.risks ?? options.risks ?? {};
  const forceCritical = assessment.forceCritical === true
    || options.forceCritical === true
    || assessment.irreversible === true
    || options.irreversible === true
    || Number(scores.security_data_risk ?? scores.security ?? 0) === 3
    || ['security', 'data', 'irreversible', 'authentication', 'auth', 'payment', 'secrets', 'secret', 'sensitive_data', 'destructive_data_handling', 'destructive']
      .some((key) => Number(risks[key] ?? 0) === 3);
  if (forceCritical || total >= 17) return 'Critical';
  if (total >= 11) return 'Hard';
  if (total >= 6) return 'Standard';
  return 'Tiny';
}

function stripHashFields(value) {
  if (Array.isArray(value)) return value.map(stripHashFields);
  if (!value || typeof value !== 'object') return value;
  const result = {};
  for (const [key, item] of Object.entries(value)) {
    if (['plan_hash', 'approved_plan_hash'].includes(key)) continue;
    result[key] = stripHashFields(item);
  }
  return result;
}

export function planHash(plan) {
  return sha256(canonicalize(stripHashFields(plan)));
}

export function contextTierFor(score) {
  if (score >= 3) return 'xlarge';
  if (score === 2) return 'large';
  if (score === 1) return 'medium';
  return 'small';
}

function applyReviewerIndependence(routes, difficulty) {
  const review = routes.review;
  if (!review) return;
  const implementer = routes.implementation?.selected;
  const implementerKey = implementer?.model_key;
  const implementerProvider = implementer?.provider;
  const required = ['Hard', 'Critical'].includes(difficulty) ? 2 : 1;
  const candidates = (review.eligible ?? []).filter((model) => model.model_key !== implementerKey);
  candidates.sort((left, right) => {
    const leftDifferent = implementerProvider && left.provider !== implementerProvider ? 0 : 1;
    const rightDifferent = implementerProvider && right.provider !== implementerProvider ? 0 : 1;
    return leftDifferent - rightDifferent;
  });
  const selectedReviewers = candidates.slice(0, required);
  const hasDifferentProvider = !implementerProvider
    || selectedReviewers.some((model) => model.provider && model.provider !== implementerProvider);
  const enough = selectedReviewers.length >= required;
  const providerValid = !['Hard', 'Critical'].includes(difficulty) || hasDifferentProvider;
  review.required_reviewers = required;
  review.selected_reviewers = selectedReviewers;
  review.independence_downgrade = Boolean(
    ['Tiny', 'Standard'].includes(difficulty)
    && implementerProvider
    && enough
    && !hasDifferentProvider,
  );
  review.blocked_reason = enough && providerValid
    ? null
    : !enough
      ? `requires ${required} reviewer route(s) distinct from the implementer`
      : 'Hard/Critical review requires a different-provider reviewer';
  review.selected = enough && providerValid ? selectedReviewers[0] : null;
}

export function assessPlan(input, catalog, options = {}) {
  const assessment = scoreAssessment(input);
  const difficulty = classifyDifficulty(assessment);
  const capabilityRequirements = resolveCapabilityRequirements(input.capability_requirements ?? {});
  const riskNames = Object.entries(assessment.risks)
    .filter(([, value]) => Number(value) > 0)
    .map(([key]) => key);
  if (assessment.dimensions.security_data_risk > 0) riskNames.push('security_data');
  const requirements = {
    difficulty,
    contextTier: contextTierFor(assessment.dimensions.context_size),
    cachePosture: input.cache_posture ?? input.cachePosture ?? 'cold',
    risks: [...new Set(riskNames)],
    probes: options.probes,
    modelStatuses: options.modelStatuses,
    historyAdjustments: options.historyAdjustments,
    benchmarkSnapshot: options.benchmarkSnapshot,
    capabilityRequirements,
    roles: options.roles,
  };
  const result = {
    ...input,
    assessment: { ...assessment, difficulty },
    capability_requirements: capabilityRequirements,
    routes: selectRoutes(catalog, requirements),
  };
  result.external_capability_evidence = options.benchmarkSnapshot ? {
    source: options.benchmarkSnapshot.source,
    source_url: options.benchmarkSnapshot.source_url,
    attribution: options.benchmarkSnapshot.attribution,
    fetched_at: options.benchmarkSnapshot.fetched_at,
    endpoint_tier: options.benchmarkSnapshot.endpoint_tier,
    intelligence_index_version: options.benchmarkSnapshot.intelligence_index_version,
    snapshot_digest: options.benchmarkSnapshot.digest,
    freshness: options.benchmarkFreshness ?? null,
    capability_requirements: capabilityRequirements,
  } : {
    source: 'artificial-analysis',
    status: options.benchmarkStatus ?? 'unavailable',
    reason: options.benchmarkReason ?? 'no_usable_snapshot',
  };
  applyReviewerIndependence(result.routes, difficulty);
  result.plan_hash = planHash(result);
  return result;
}
