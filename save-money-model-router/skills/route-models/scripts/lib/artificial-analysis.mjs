import { homedir } from 'node:os';
import path from 'node:path';

import { asArray, readJson, sha256, sleep, writeJsonAtomic } from './util.mjs';

export const ARTIFICIAL_ANALYSIS_SOURCE = 'artificial-analysis';
export const ARTIFICIAL_ANALYSIS_URL = 'https://artificialanalysis.ai/';
export const ARTIFICIAL_ANALYSIS_API_BASE = 'https://artificialanalysis.ai/api/v2';
export const DEFAULT_BENCHMARK_CACHE = path.join(
  homedir(),
  '.codex',
  'model-routing',
  'benchmarks',
  'artificial-analysis.json',
);
export const BENCHMARK_FRESH_MS = 7 * 24 * 60 * 60 * 1000;
export const BENCHMARK_MAX_STALE_MS = 30 * 24 * 60 * 60 * 1000;

export const DEFAULT_FIT_TARGETS = { Tiny: 0.25, Standard: 0.40, Hard: 0.60, Critical: 0.75 };
const ROLE_ALIASES = {
  planner: 'planning',
  planning: 'planning',
  implementer: 'implementation',
  implementation: 'implementation',
  repair: 'repair',
  tester: 'testing',
  testing: 'testing',
  reviewer: 'review',
  review: 'review',
};

export const ASPECT_FIELDS = {
  intelligence: 'artificial_analysis_intelligence_index',
  coding: 'artificial_analysis_coding_index',
  agentic: 'artificial_analysis_agentic_index',
  terminal_use: 'terminalbench_v2_1',
  scientific_coding: 'scicode',
  long_context_reasoning: 'aa_lcr',
  instruction_following: 'ifbench',
  knowledge_reliability: 'aa_omniscience_non_hallucination_rate',
};

export const DEFAULT_CAPABILITY_REQUIREMENTS = {
  planning: [
    { aspect: 'intelligence', weight: 0.50, rationale: 'Planning requires broad reasoning and decision quality.' },
    { aspect: 'agentic', weight: 0.30, rationale: 'Planning must account for multi-step tool execution.' },
    { aspect: 'coding', weight: 0.20, rationale: 'Repository plans must remain technically grounded.' },
  ],
  implementation: [
    { aspect: 'coding', weight: 0.50, rationale: 'Implementation primarily depends on code-change quality.' },
    { aspect: 'agentic', weight: 0.35, rationale: 'Implementation requires effective tool and repository work.' },
    { aspect: 'intelligence', weight: 0.15, rationale: 'Reasoning supports design and debugging choices.' },
  ],
  repair: [
    { aspect: 'coding', weight: 0.50, rationale: 'Repair primarily depends on code diagnosis and correction.' },
    { aspect: 'agentic', weight: 0.35, rationale: 'Repair requires iterative tools and verification.' },
    { aspect: 'intelligence', weight: 0.15, rationale: 'Reasoning supports root-cause analysis.' },
  ],
  testing: [
    { aspect: 'agentic', weight: 0.40, rationale: 'Testing requires multi-step execution and evidence collection.' },
    { aspect: 'coding', weight: 0.35, rationale: 'Testing requires understanding code behavior and failure modes.' },
    { aspect: 'intelligence', weight: 0.25, rationale: 'Reasoning supports coverage and edge-case selection.' },
  ],
  review: [
    { aspect: 'intelligence', weight: 0.40, rationale: 'Review requires broad correctness and risk reasoning.' },
    { aspect: 'coding', weight: 0.35, rationale: 'Review requires code-level defect detection.' },
    { aspect: 'agentic', weight: 0.25, rationale: 'Review benefits from tool-backed evidence inspection.' },
  ],
};

const ALLOWED_EVALUATIONS = new Set(Object.values(ASPECT_FIELDS));
const ALLOWED_PRICING = new Set([
  'price_1m_input_tokens',
  'price_1m_output_tokens',
  'price_1m_cache_hit_tokens',
  'price_1m_cache_write_tokens',
]);
const ALLOWED_PERFORMANCE = new Set([
  'median_output_tokens_per_second',
  'median_time_to_first_token_seconds',
  'median_time_to_first_answer_token_seconds',
  'median_end_to_end_response_time_seconds',
]);
const ALLOWED_SNAPSHOT_KEYS = new Set([
  'schema_version', 'source', 'source_url', 'attribution', 'fetched_at', 'endpoint_tier',
  'served_tier', 'intelligence_index_version', 'quota', 'models', 'digest',
]);
const ALLOWED_MODEL_KEYS = new Set([
  'id', 'slug', 'name', 'release_date', 'model_creator', 'evaluations', 'pricing', 'performance',
]);

function hasOnlyKeys(value, allowed) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).every((key) => allowed.has(key));
}

function finiteOrNull(value) {
  if (value === null || value === undefined) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function selectNumericFields(value, allowed) {
  return Object.fromEntries([...allowed].map((key) => [key, finiteOrNull(value?.[key])]));
}

function snapshotDigest(snapshot) {
  const { digest: _digest, ...content } = snapshot;
  return sha256(content);
}

function normalizeApiModel(model) {
  return {
    id: typeof model?.id === 'string' ? model.id : null,
    slug: typeof model?.slug === 'string' ? model.slug : null,
    name: typeof model?.name === 'string' ? model.name : null,
    release_date: typeof model?.release_date === 'string' ? model.release_date : null,
    model_creator: {
      id: typeof model?.model_creator?.id === 'string' ? model.model_creator.id : null,
      name: typeof model?.model_creator?.name === 'string' ? model.model_creator.name : null,
    },
    evaluations: selectNumericFields(model?.evaluations, ALLOWED_EVALUATIONS),
    pricing: selectNumericFields(model?.pricing, ALLOWED_PRICING),
    performance: selectNumericFields(model?.performance, ALLOWED_PERFORMANCE),
  };
}

export function createBenchmarkSnapshot(pages, metadata = {}) {
  const models = pages.flatMap((page) => asArray(page?.data)).map(normalizeApiModel);
  const snapshot = {
    schema_version: '1.0',
    source: ARTIFICIAL_ANALYSIS_SOURCE,
    source_url: ARTIFICIAL_ANALYSIS_URL,
    attribution: 'Data source: Artificial Analysis',
    fetched_at: (metadata.now ?? new Date()).toISOString(),
    endpoint_tier: metadata.tier ?? 'free',
    served_tier: metadata.servedTier ?? pages[0]?.tier ?? null,
    intelligence_index_version: finiteOrNull(metadata.intelligenceIndexVersion ?? pages[0]?.intelligence_index_version),
    quota: {
      limit: finiteOrNull(metadata.quota?.limit),
      remaining: finiteOrNull(metadata.quota?.remaining),
      reset: finiteOrNull(metadata.quota?.reset),
    },
    models,
  };
  return { ...snapshot, digest: snapshotDigest(snapshot) };
}

export function validateBenchmarkSnapshot(input) {
  const errors = [];
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { valid: false, errors: ['snapshot must be a JSON object'], snapshot: input };
  }
  if (input.schema_version !== '1.0') errors.push('schema_version must be 1.0');
  if (input.source !== ARTIFICIAL_ANALYSIS_SOURCE) errors.push(`source must be ${ARTIFICIAL_ANALYSIS_SOURCE}`);
  if (!hasOnlyKeys(input, ALLOWED_SNAPSHOT_KEYS)) errors.push('snapshot contains unsupported fields');
  if (input.source_url !== ARTIFICIAL_ANALYSIS_URL) errors.push(`source_url must be ${ARTIFICIAL_ANALYSIS_URL}`);
  if (input.attribution !== 'Data source: Artificial Analysis') errors.push('snapshot attribution is invalid');
  if (!Number.isFinite(Date.parse(input.fetched_at))) errors.push('fetched_at must be an ISO-8601 timestamp');
  if (!['free', 'pro', 'commercial'].includes(input.endpoint_tier)) errors.push('endpoint_tier must be free, pro, or commercial');
  if (input.served_tier !== null && input.served_tier !== undefined && !['free', 'pro', 'commercial'].includes(input.served_tier)) {
    errors.push('served_tier must be free, pro, commercial, or null');
  }
  if (input.intelligence_index_version !== null && !Number.isFinite(Number(input.intelligence_index_version))) {
    errors.push('intelligence_index_version must be numeric or null');
  }
  if (!hasOnlyKeys(input.quota ?? {}, new Set(['limit', 'remaining', 'reset']))) errors.push('quota contains unsupported fields');
  if (Object.values(input.quota ?? {}).some((value) => value !== null && !Number.isFinite(Number(value)))) {
    errors.push('quota contains a non-numeric value');
  }
  if (!Array.isArray(input.models)) errors.push('models must be an array');
  const ids = new Set();
  for (const [index, model] of asArray(input.models).entries()) {
    if (!model || typeof model !== 'object') {
      errors.push(`models[${index}] must be an object`);
      continue;
    }
    if (!hasOnlyKeys(model, ALLOWED_MODEL_KEYS)) errors.push(`models[${index}] contains unsupported fields`);
    if (typeof model.id !== 'string' || !model.id) errors.push(`models[${index}] is missing stable id`);
    else if (ids.has(model.id)) errors.push(`duplicate Artificial Analysis model id: ${model.id}`);
    else ids.add(model.id);
    for (const field of ['slug', 'name', 'release_date']) {
      if (model[field] !== null && typeof model[field] !== 'string') errors.push(`models[${index}].${field} must be a string or null`);
    }
    if (!hasOnlyKeys(model.evaluations ?? {}, ALLOWED_EVALUATIONS)) errors.push(`models[${index}].evaluations contains unsupported fields`);
    for (const [key, value] of Object.entries(model.evaluations ?? {})) {
      if (!ALLOWED_EVALUATIONS.has(key)) errors.push(`models[${index}] has an unsupported evaluation field`);
      if (value !== null && !Number.isFinite(Number(value))) errors.push(`models[${index}].evaluations contains a non-numeric value`);
    }
    for (const [group, allowed] of [['pricing', ALLOWED_PRICING], ['performance', ALLOWED_PERFORMANCE]]) {
      if (!hasOnlyKeys(model[group] ?? {}, allowed)) errors.push(`models[${index}].${group} contains unsupported fields`);
      for (const value of Object.values(model[group] ?? {})) {
        if (value !== null && !Number.isFinite(Number(value))) errors.push(`models[${index}].${group} contains a non-numeric value`);
      }
    }
    if (!hasOnlyKeys(model.model_creator ?? {}, new Set(['id', 'name']))) errors.push(`models[${index}].model_creator contains unsupported fields`);
    if (![model.model_creator?.id, model.model_creator?.name].every((value) => value === null || typeof value === 'string')) {
      errors.push(`models[${index}].model_creator values must be strings or null`);
    }
  }
  if (typeof input.digest !== 'string' || input.digest !== snapshotDigest(input)) errors.push('snapshot digest does not match content');
  return { valid: errors.length === 0, errors, snapshot: input };
}

export function benchmarkFreshness(snapshot, options = {}) {
  const now = options.now ?? new Date();
  const ageMs = now.getTime() - Date.parse(snapshot?.fetched_at ?? '');
  if (!Number.isFinite(ageMs)) return { state: 'invalid', age_ms: null, usable: false };
  if (ageMs <= (options.freshMs ?? BENCHMARK_FRESH_MS)) return { state: 'fresh', age_ms: Math.max(0, ageMs), usable: true };
  if (ageMs <= (options.maxStaleMs ?? BENCHMARK_MAX_STALE_MS)) return { state: 'stale', age_ms: ageMs, usable: true };
  return { state: 'expired', age_ms: ageMs, usable: false };
}

export async function benchmarkCacheStatus(cachePath = DEFAULT_BENCHMARK_CACHE, options = {}) {
  try {
    const snapshot = await readJson(cachePath);
    const validation = validateBenchmarkSnapshot(snapshot);
    if (!validation.valid) return { source: ARTIFICIAL_ANALYSIS_SOURCE, cache: cachePath, state: 'invalid', usable: false, errors: validation.errors };
    return {
      source: ARTIFICIAL_ANALYSIS_SOURCE,
      cache: cachePath,
      ...benchmarkFreshness(snapshot, options),
      fetched_at: snapshot.fetched_at,
      digest: snapshot.digest,
      endpoint_tier: snapshot.endpoint_tier,
      intelligence_index_version: snapshot.intelligence_index_version,
      models: snapshot.models.length,
      attribution: snapshot.attribution,
      snapshot,
    };
  } catch (error) {
    if (error?.code === 'ENOENT') return { source: ARTIFICIAL_ANALYSIS_SOURCE, cache: cachePath, state: 'missing', usable: false };
    return { source: ARTIFICIAL_ANALYSIS_SOURCE, cache: cachePath, state: 'invalid', usable: false, errors: ['cache could not be read'] };
  }
}

async function requestPage(url, apiKey, options = {}) {
  const attempts = options.attempts ?? 2;
  let lastError;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 15_000);
    try {
      const response = await (options.fetchFn ?? fetch)(url, {
        headers: { 'x-api-key': apiKey },
        signal: controller.signal,
      });
      if (!response.ok) {
        const error = new Error(`Artificial Analysis API returned HTTP ${response.status}`);
        error.status = response.status;
        if ([401, 403, 429].includes(response.status) || response.status < 500 || attempt + 1 >= attempts) throw error;
        lastError = error;
      } else {
        let body;
        try {
          body = await response.json();
        } catch {
          const error = new Error('Artificial Analysis API returned malformed JSON');
          error.nonRetryable = true;
          error.kind = 'invalid_response';
          throw error;
        }
        return { body, headers: response.headers };
      }
    } catch (error) {
      lastError = error;
      if (error?.nonRetryable || [401, 403, 429].includes(error?.status) || attempt + 1 >= attempts) throw error;
    } finally {
      clearTimeout(timer);
    }
    await sleep(options.retryDelayMs ?? 250);
  }
  throw lastError ?? new Error('Artificial Analysis API request failed');
}

export async function syncArtificialAnalysis(options = {}) {
  const tier = options.tier ?? 'free';
  if (!['free', 'pro'].includes(tier)) throw new Error('Artificial Analysis tier must be free or pro');
  const apiKey = options.apiKey ?? process.env.ARTIFICIAL_ANALYSIS_API_KEY;
  if (!apiKey) throw new Error('ARTIFICIAL_ANALYSIS_API_KEY is not configured');
  const cachePath = options.cachePath ?? DEFAULT_BENCHMARK_CACHE;
  const endpoint = tier === 'pro' ? '/language/models' : '/language/models/free';
  try {
    const pages = [];
    let page = 1;
    let quota = {};
    do {
      const url = new URL(`${ARTIFICIAL_ANALYSIS_API_BASE}${endpoint}`);
      url.searchParams.set('page', String(page));
      const response = await requestPage(url, apiKey, options);
      pages.push(response.body);
      quota = {
        limit: response.headers?.get?.('x-ratelimit-limit'),
        remaining: response.headers?.get?.('x-ratelimit-remaining'),
        reset: response.headers?.get?.('x-ratelimit-reset'),
      };
      if (page > 1000) throw new Error('Artificial Analysis pagination exceeded safety limit');
      page += 1;
    } while (pages.at(-1)?.pagination?.has_more === true);
    const snapshot = createBenchmarkSnapshot(pages, {
      now: options.now,
      tier,
      servedTier: pages[0]?.tier,
      intelligenceIndexVersion: pages[0]?.intelligence_index_version,
      quota,
    });
    const validation = validateBenchmarkSnapshot(snapshot);
    if (!validation.valid) {
      const error = new Error('Artificial Analysis response failed snapshot validation');
      error.kind = 'invalid_response';
      throw error;
    }
    try {
      await (options.writeSnapshot ?? writeJsonAtomic)(cachePath, snapshot);
    } catch {
      const error = new Error('Artificial Analysis cache write failed');
      error.kind = 'cache_write_failed';
      throw error;
    }
    return { synced: true, fallback: false, cache: cachePath, snapshot, freshness: benchmarkFreshness(snapshot, options) };
  } catch (error) {
    const fallback = await benchmarkCacheStatus(cachePath, options);
    if (fallback.usable) {
      const reason = error?.status
        ? `http_${error.status}`
        : error?.name === 'AbortError'
          ? 'timeout'
          : error?.kind ?? 'sync_failed';
      return {
        synced: false,
        fallback: true,
        cache: cachePath,
        reason,
        snapshot: fallback.snapshot,
        freshness: { state: fallback.state, age_ms: fallback.age_ms, usable: true },
      };
    }
    if (error?.status) throw new Error(`Artificial Analysis sync failed with HTTP ${error.status}`);
    if (error?.name === 'AbortError') throw new Error('Artificial Analysis sync failed: request timed out');
    if (error?.kind === 'invalid_response') throw new Error('Artificial Analysis sync failed: invalid response');
    if (error?.kind === 'cache_write_failed') throw new Error('Artificial Analysis sync failed: cache write error');
    throw new Error('Artificial Analysis sync failed: request error');
  }
}

function normalizedRole(role) {
  return ROLE_ALIASES[String(role ?? '').toLowerCase()] ?? String(role ?? '').toLowerCase();
}

function normalizeProfile(entries, role) {
  const normalized = asArray(entries).map((entry) => ({
    aspect: String(entry?.aspect ?? '').trim(),
    weight: Number(entry?.weight),
    rationale: String(entry?.rationale ?? '').trim(),
  }));
  if (!normalized.length) throw new Error(`Capability requirements for ${role} must not be empty`);
  const seen = new Set();
  let total = 0;
  for (const entry of normalized) {
    if (!ASPECT_FIELDS[entry.aspect]) throw new Error(`Unsupported Artificial Analysis aspect for ${role}: ${entry.aspect}`);
    if (seen.has(entry.aspect)) throw new Error(`Duplicate capability aspect for ${role}: ${entry.aspect}`);
    seen.add(entry.aspect);
    if (!Number.isFinite(entry.weight) || entry.weight <= 0 || entry.weight > 1) throw new Error(`Capability weight for ${role}/${entry.aspect} must be greater than 0 and at most 1`);
    if (!entry.rationale) throw new Error(`Capability rationale for ${role}/${entry.aspect} is required`);
    total += entry.weight;
  }
  if (Math.abs(total - 1) > 1e-9) throw new Error(`Capability weights for ${role} must sum to 1`);
  return normalized;
}

export function resolveCapabilityRequirements(input = {}) {
  const source = input.capability_requirements ?? input;
  const result = {};
  for (const [role, defaults] of Object.entries(DEFAULT_CAPABILITY_REQUIREMENTS)) {
    const aliases = Object.entries(ROLE_ALIASES).filter(([, canonical]) => canonical === role).map(([alias]) => alias);
    const explicit = aliases.map((alias) => source?.[alias]).find((value) => value !== undefined);
    result[role] = normalizeProfile(explicit ?? defaults, role);
  }
  return result;
}

export function isDynamicBenchmarkRoute(model) {
  const executor = String(model?.executor_key ?? model?.executor ?? '').toLowerCase();
  const route = String(model?.model ?? '').toLowerCase();
  if (executor === 'claude-code' && ['haiku', 'sonnet', 'opus'].includes(route)) return true;
  if (executor === 'qoder' && ['lite', 'efficient', 'auto', 'performance', 'ultimate'].includes(route)) return true;
  return false;
}

function percentile(values, selected) {
  const sorted = values.filter(Number.isFinite).sort((left, right) => left - right);
  if (!sorted.length || !Number.isFinite(selected)) return null;
  if (sorted.length === 1) return 1;
  const less = sorted.filter((value) => value < selected).length;
  const equal = sorted.filter((value) => value === selected).length;
  return (less + Math.max(0, equal - 1) / 2) / (sorted.length - 1);
}

export function benchmarkFitForModel(model, snapshot, role, profile, difficulty = 'Standard', options = {}) {
  const mapping = model?.external_evidence?.artificial_analysis;
  const canonicalRole = normalizedRole(role);
  const selectedProfile = normalizeProfile(profile ?? DEFAULT_CAPABILITY_REQUIREMENTS[canonicalRole], canonicalRole);
  const base = {
    source: ARTIFICIAL_ANALYSIS_SOURCE,
    source_url: ARTIFICIAL_ANALYSIS_URL,
    snapshot_digest: snapshot?.digest ?? null,
    intelligence_index_version: snapshot?.intelligence_index_version ?? null,
    role: canonicalRole,
    target_percentile: Number.isFinite(Number(options.fitTargets?.[difficulty]))
      && Number(options.fitTargets[difficulty]) >= 0
      && Number(options.fitTargets[difficulty]) <= 1
      ? Number(options.fitTargets[difficulty])
      : DEFAULT_FIT_TARGETS[difficulty] ?? DEFAULT_FIT_TARGETS.Standard,
    profile: selectedProfile,
    mapping: mapping ? {
      model_id: mapping.model_id ?? null,
      slug: mapping.slug ?? null,
      variant: mapping.variant ?? null,
      reasoning_effort: mapping.reasoning_effort ?? null,
      identity_confirmed: mapping.identity_confirmed === true,
    } : null,
  };
  if (isDynamicBenchmarkRoute(model)) return { ...base, status: 'unknown', reason: 'dynamic_route_identity_unconfirmed', coverage: 0, fit_percentile: null, aspects: [] };
  if (!mapping?.model_id) return { ...base, status: 'unknown', reason: 'model_unmapped', coverage: 0, fit_percentile: null, aspects: [] };
  if (mapping.identity_confirmed !== true) return { ...base, status: 'unknown', reason: 'model_identity_unconfirmed', coverage: 0, fit_percentile: null, aspects: [] };
  const benchmarkModel = asArray(snapshot?.models).find((item) => item.id === mapping.model_id);
  if (!benchmarkModel) return { ...base, status: 'unknown', reason: 'mapped_model_missing_from_snapshot', coverage: 0, fit_percentile: null, aspects: [] };
  const primary = [...selectedProfile].sort((left, right) => right.weight - left.weight)[0];
  const aspects = selectedProfile.map((requirement) => {
    const field = ASPECT_FIELDS[requirement.aspect];
    const value = finiteOrNull(benchmarkModel.evaluations?.[field]);
    const values = asArray(snapshot.models).map((item) => finiteOrNull(item.evaluations?.[field]));
    return { ...requirement, field, value, percentile: percentile(values, value) };
  });
  const primaryResult = aspects.find((item) => item.aspect === primary.aspect);
  const available = aspects.filter((item) => item.percentile !== null);
  const coverage = available.reduce((sum, item) => sum + item.weight, 0);
  if (primaryResult?.percentile === null || coverage < 0.5) {
    return { ...base, status: 'unknown', reason: primaryResult?.percentile === null ? 'primary_aspect_missing' : 'insufficient_coverage', coverage, fit_percentile: null, aspects, model_id: benchmarkModel.id, slug: benchmarkModel.slug };
  }
  const fit = available.reduce((sum, item) => sum + item.percentile * item.weight, 0) / coverage;
  return {
    ...base,
    status: fit >= base.target_percentile ? 'meets' : 'below',
    reason: null,
    coverage,
    fit_percentile: fit,
    aspects,
    model_id: benchmarkModel.id,
    slug: benchmarkModel.slug,
    model_name: benchmarkModel.name,
  };
}

export function artificialAnalysisDoctorStatus(cachePath = DEFAULT_BENCHMARK_CACHE, options = {}) {
  return benchmarkCacheStatus(cachePath, options).then((status) => ({
    source: ARTIFICIAL_ANALYSIS_SOURCE,
    api_key_configured: Boolean(options.apiKey ?? process.env.ARTIFICIAL_ANALYSIS_API_KEY),
    cache: cachePath,
    cache_state: status.state,
    cache_usable: status.usable,
    fetched_at: status.fetched_at ?? null,
    intelligence_index_version: status.intelligence_index_version ?? null,
    models: status.models ?? 0,
    attribution: 'Data source: Artificial Analysis',
    source_url: ARTIFICIAL_ANALYSIS_URL,
  }));
}
