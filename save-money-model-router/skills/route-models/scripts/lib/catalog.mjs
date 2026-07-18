import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { benchmarkFitForModel, isDynamicBenchmarkRoute } from './artificial-analysis.mjs';
import { asArray, parseNumber, readJson } from './util.mjs';

const CONTEXT_RANK = { small: 0, medium: 1, large: 2, xlarge: 3, 'very-large': 3, very_large: 3, huge: 3 };
const DIFFICULTY_THRESHOLD = { Tiny: 2, Standard: 3, Hard: 4, Critical: 5 };
const DIFFICULTY_RANK = { Tiny: 0, Standard: 1, Hard: 2, Critical: 3 };

export const DEFAULT_EXECUTORS = [
  { executor_key: 'codex', adapter: 'codex', type: 'codex', command: 'codex', availability: 'enabled' },
  { executor_key: 'claude-code', adapter: 'claude-code', type: 'claude-code', command: 'claude', availability: 'enabled' },
  { executor_key: 'qoder', adapter: 'qoder', type: 'qoder', command: 'qodercli', availability: 'enabled' },
];

function executorKey(executor) {
  return executor.executor_key ?? executor.key ?? executor.id ?? executor.name ?? executor.type;
}

function modelExecutor(model) {
  return model.executor ?? model.executor_key ?? (model.claude_code_model ? 'claude-code' : undefined);
}

function capabilityFor(model, role) {
  const roles = model.roles ?? model.capabilities ?? {};
  const scores = model.scores ?? {};
  const aliases = {
    planning: ['planning', 'reasoning'],
    implementation: ['implementation', 'coding'],
    testing: ['testing', 'review', 'coding'],
    review: ['review', 'reasoning'],
    repair: ['repair', 'coding'],
  };
  for (const key of aliases[role] ?? [role]) {
    const value = roles[key] ?? scores[key];
    if (Number.isFinite(Number(value))) return Number(value);
  }
  return 0;
}

function normalizePricing(pricing = {}) {
  return {
    input_cache_miss_per_1m: parseNumber(pricing.input_cache_miss_per_1m),
    input_cache_hit_per_1m: parseNumber(pricing.input_cache_hit_per_1m),
    output_per_1m: parseNumber(pricing.output_per_1m),
  };
}

function normalizeExecutor(executor) {
  const key = executorKey(executor);
  return {
    ...executor,
    executor_key: key,
    type: executor.type ?? key,
    command: executor.command !== undefined ? executor.command : (key === 'qoder' ? 'qodercli' : key),
    availability: executor.availability ?? 'probe',
  };
}

function migrateV1Model(model) {
  const scores = model.scores ?? {};
  return {
    ...model,
    executor_key: modelExecutor(model) ?? 'claude-code',
    executor: modelExecutor(model) ?? 'claude-code',
    model: model.model ?? model.claude_code_model ?? model.model_key,
    roles: {
      planning: Number(scores.reasoning ?? 0),
      implementation: Number(scores.coding ?? 0),
      testing: Math.round((Number(scores.coding ?? 0) + Number(scores.review ?? scores.coding ?? 0)) / 2),
      review: Number(scores.review ?? 0),
      repair: Number(scores.coding ?? 0),
    },
    context_tier: model.context_tier ?? 'medium',
    pricing: normalizePricing(model.pricing),
    availability: model.availability ?? 'enabled',
  };
}

export function migrateCatalog(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('Catalog must be a JSON object');
  }
  const major = Number.parseInt(String(input.version ?? '1').split('.')[0], 10);
  if (major >= 2) {
    return {
      ...input,
      version: String(input.version ?? '2.0'),
      executors: asArray(input.executors).map(normalizeExecutor),
      models: asArray(input.models).map((model) => ({
        ...model,
        executor_key: modelExecutor(model),
        executor: modelExecutor(model),
        pricing: normalizePricing(model.pricing),
        availability: model.availability ?? 'enabled',
      })),
      routing_policy: input.routing_policy ?? {},
      outcome_schema: input.outcome_schema ?? {},
    };
  }
  return {
    ...input,
    version: '2.0',
    migrated_from: String(input.version ?? '1.0'),
    executors: DEFAULT_EXECUTORS.map((executor) => ({ ...executor })),
    models: asArray(input.models).map(migrateV1Model),
    routing_policy: {
      ...(input.routing_policy ?? {}),
      thresholds: { Tiny: 2, Standard: 3, Hard: 4, Critical: 5 },
      history: { minimum_similar_samples: 3, prior_samples: 5, half_life_days: 90 },
    },
    outcome_schema: input.outcome_schema ?? {},
  };
}

export function validateCatalog(input) {
  const catalog = migrateCatalog(input);
  const errors = [];
  if (Number.parseInt(catalog.version, 10) !== 2) errors.push('version must have major version 2');
  if (!Array.isArray(catalog.executors)) errors.push('executors must be an array');
  if (!Array.isArray(catalog.models)) errors.push('models must be an array');
  if (!catalog.routing_policy || typeof catalog.routing_policy !== 'object') errors.push('routing_policy must be an object');
  if (!catalog.outcome_schema || typeof catalog.outcome_schema !== 'object') errors.push('outcome_schema must be an object');
  const executorKeys = new Set();
  for (const [index, executor] of catalog.executors.entries()) {
    const key = executorKey(executor);
    if (!key) errors.push(`executors[${index}] is missing executor_key`);
    else if (executorKeys.has(key)) errors.push(`duplicate executor_key: ${key}`);
    else executorKeys.add(key);
    if ((executor.type === 'generic' || executor.adapter === 'generic') && !executor.command && !['manual', 'disabled'].includes(executor.availability)) {
      errors.push(`generic executor ${key ?? index} is missing command`);
    }
    if ((executor.type === 'generic' || executor.adapter === 'generic') && executor.command && !path.isAbsolute(executor.command)) {
      errors.push(`generic executor ${key ?? index} command must be an absolute path`);
    }
  }
  const modelKeys = new Set();
  for (const [index, model] of catalog.models.entries()) {
    const key = model.model_key ?? model.key ?? model.id;
    if (!key) errors.push(`models[${index}] is missing model_key`);
    else if (modelKeys.has(key)) errors.push(`duplicate model_key: ${key}`);
    else modelKeys.add(key);
    if (!modelExecutor(model)) errors.push(`model ${key ?? index} is missing executor`);
    else if (!executorKeys.has(modelExecutor(model))) errors.push(`model ${key ?? index} references unknown executor ${modelExecutor(model)}`);
    if (model.availability && !['enabled', 'probe', 'disabled', 'manual'].includes(model.availability)) {
      errors.push(`model ${key ?? index} has invalid availability`);
    }
    const mapping = model.external_evidence?.artificial_analysis;
    if (mapping !== undefined && mapping !== null) {
      if (!mapping || typeof mapping !== 'object' || Array.isArray(mapping)) {
        errors.push(`model ${key ?? index} Artificial Analysis mapping must be an object or null`);
      } else {
        if (isDynamicBenchmarkRoute(model)) {
          errors.push(`model ${key ?? index} uses a dynamic alias/tier and cannot bind static Artificial Analysis evidence`);
        }
        if (typeof mapping.model_id !== 'string' || !mapping.model_id.trim()) {
          errors.push(`model ${key ?? index} Artificial Analysis mapping requires stable model_id`);
        }
        if (mapping.slug !== undefined && mapping.slug !== null && typeof mapping.slug !== 'string') {
          errors.push(`model ${key ?? index} Artificial Analysis slug must be a string or null`);
        }
        for (const field of ['variant', 'reasoning_effort']) {
          if (mapping[field] !== undefined && mapping[field] !== null && typeof mapping[field] !== 'string') {
            errors.push(`model ${key ?? index} Artificial Analysis ${field} must be a string or null`);
          }
        }
        if (mapping.identity_confirmed !== true) {
          errors.push(`model ${key ?? index} Artificial Analysis mapping requires identity_confirmed: true`);
        }
      }
    }
  }
  const benchmarkPolicy = catalog.routing_policy?.external_benchmarks?.artificial_analysis;
  if (benchmarkPolicy !== undefined) {
    if (!benchmarkPolicy || typeof benchmarkPolicy !== 'object' || Array.isArray(benchmarkPolicy)) {
      errors.push('Artificial Analysis routing policy must be an object');
    } else {
      for (const field of ['cache_ttl_hours', 'maximum_stale_hours']) {
        if (!Number.isFinite(Number(benchmarkPolicy[field])) || Number(benchmarkPolicy[field]) <= 0) {
          errors.push(`Artificial Analysis ${field} must be a positive number`);
        }
      }
      if (Number(benchmarkPolicy.maximum_stale_hours) < Number(benchmarkPolicy.cache_ttl_hours)) {
        errors.push('Artificial Analysis maximum_stale_hours must be at least cache_ttl_hours');
      }
      for (const taskClass of ['Tiny', 'Standard', 'Hard', 'Critical']) {
        const target = benchmarkPolicy.fit_targets?.[taskClass];
        if (!Number.isFinite(Number(target)) || Number(target) < 0 || Number(target) > 1) {
          errors.push(`Artificial Analysis fit target ${taskClass} must be between 0 and 1`);
        }
      }
    }
  }
  return { valid: errors.length === 0, errors, catalog };
}

export async function loadCatalog(filePath) {
  const raw = await readJson(filePath);
  const validation = validateCatalog(raw);
  if (!validation.valid) throw new Error(`Invalid catalog: ${validation.errors.join('; ')}`);
  return validation.catalog;
}

export function compareVersions(left, right) {
  const parse = (value) => String(value ?? '0')
    .match(/\d+(?:\.\d+)*/)?.[0]
    ?.split('.')
    .map((part) => Number.parseInt(part, 10)) ?? [0];
  const a = parse(left);
  const b = parse(right);
  const length = Math.max(a.length, b.length);
  for (let index = 0; index < length; index += 1) {
    const difference = (a[index] ?? 0) - (b[index] ?? 0);
    if (difference !== 0) return Math.sign(difference);
  }
  return 0;
}

function probeFor(probes, key) {
  if (!probes) return undefined;
  if (Array.isArray(probes)) return probes.find((probe) => (probe.executor_key ?? probe.key ?? probe.type) === key);
  return probes[key];
}

function modelStatusFor(statuses, key) {
  if (!statuses) return undefined;
  if (Array.isArray(statuses)) return statuses.find((status) => status.model_key === key);
  return statuses[key];
}

export function modelCost(model, cachePosture = 'cold') {
  const pricing = normalizePricing(model.pricing);
  const miss = pricing.input_cache_miss_per_1m;
  const hit = pricing.input_cache_hit_per_1m;
  const output = pricing.output_per_1m;
  if (miss === null || hit === null || output === null) return Number.POSITIVE_INFINITY;
  const hitShare = cachePosture === 'hot' ? 0.8 : cachePosture === 'warm' ? 0.4 : 0;
  const input = ((miss ?? hit ?? 0) * (1 - hitShare)) + ((hit ?? miss ?? 0) * hitShare);
  return input + (output ?? 0);
}

export function filterEligibleModels(models, requirements = {}) {
  const role = requirements.role ?? 'implementation';
  const difficulty = requirements.difficulty ?? 'Standard';
  const threshold = requirements.threshold ?? DIFFICULTY_THRESHOLD[difficulty] ?? 3;
  const requestedContext = CONTEXT_RANK[String(requirements.contextTier ?? 'small').toLowerCase()] ?? 0;
  const executors = requirements.executors ?? [];
  const executorMap = new Map(asArray(executors).map((item) => [executorKey(item), item]));
  return asArray(models).filter((model) => {
    const availability = model.availability ?? 'probe';
    if (availability === 'disabled') return false;
    if (availability === 'manual' && !requirements.allowManual) return false;
    const key = modelExecutor(model);
    const executor = executorMap.get(key);
    if (executor && executor.availability === 'disabled') return false;
    const probe = probeFor(requirements.probes, key);
    if ((requirements.probes || availability === 'probe') && (!probe || probe.available === false || probe.eligible === false)) return false;
    const modelStatus = modelStatusFor(requirements.modelStatuses, model.model_key);
    if (requirements.modelStatuses && (!modelStatus || modelStatus.eligible !== true)) return false;
    const installedVersion = probe?.version;
    const minimumVersion = model.minimum_executor_version ?? model.minimum_version ?? model.min_version ?? executor?.minimum_version ?? executor?.min_version;
    if (minimumVersion && (!installedVersion || compareVersions(installedVersion, minimumVersion) < 0)) return false;
    const modelContext = CONTEXT_RANK[String(model.context_tier ?? model.context ?? 'medium').toLowerCase()] ?? 1;
    if (modelContext < requestedContext) return false;
    const declaredRoles = Array.isArray(model.roles) ? model.roles.map((item) => String(item).toLowerCase()) : [];
    const roleAliases = {
      planning: ['planning', 'planner'],
      implementation: ['implementation', 'implementer', 'coding'],
      testing: ['testing', 'tester'],
      review: ['review', 'reviewer'],
      repair: ['repair', 'implementer', 'coding'],
    };
    if (declaredRoles.length && !(roleAliases[role] ?? [role]).some((item) => declaredRoles.includes(item))) return false;
    if (capabilityFor(model, role) < threshold) return false;
    const maximumClass = model.risk_policy?.max_task_class;
    if (maximumClass && (DIFFICULTY_RANK[difficulty] ?? 0) > (DIFFICULTY_RANK[maximumClass] ?? -1)) return false;
    const restrictions = [
      ...asArray(model.risk_restrictions ?? model.disallow_risks),
      ...asArray(model.risk_policy?.disallow),
    ].map((item) => String(item).toLowerCase());
    if (asArray(requirements.risks).some((risk) => restrictions.some((restriction) => restriction === String(risk).toLowerCase() || restriction.includes(String(risk).toLowerCase())))) return false;
    if (role === 'planning' && requirements.codexPlanner !== false && key !== 'codex') return false;
    return true;
  });
}

export function rankEligibleModels(models, requirements = {}) {
  const history = requirements.historyAdjustments ?? {};
  const benchmarkEvidence = requirements.benchmarkEvidence ?? {};
  const nonExcluded = models.filter((model) => history[model.model_key]?.exclude_when_alternative !== true);
  const candidates = nonExcluded.length ? nonExcluded : models;
  const speedRank = { fast: 0, balanced: 1, slower: 2 };
  return candidates.map((model) => {
    const outcome = history[model.model_key];
    const evidence = benchmarkEvidence[model.model_key];
    const enriched = evidence ? { ...model, external_capability_evidence: evidence } : model;
    return outcome?.review_escalation ? { ...enriched, review_escalation: true, routing_history: outcome } : enriched;
  }).sort((left, right) => {
    const leftEvidence = left.external_capability_evidence;
    const rightEvidence = right.external_capability_evidence;
    const comparableEvidence = leftEvidence?.snapshot_digest
      && leftEvidence.snapshot_digest === rightEvidence?.snapshot_digest
      && leftEvidence.intelligence_index_version === rightEvidence?.intelligence_index_version
      && ['meets', 'below'].includes(leftEvidence.status)
      && ['meets', 'below'].includes(rightEvidence.status);
    if (comparableEvidence && leftEvidence.status !== rightEvidence.status) {
      return leftEvidence.status === 'meets' ? -1 : 1;
    }
    const leftCost = modelCost(left, requirements.cachePosture);
    const rightCost = modelCost(right, requirements.cachePosture);
    if (Number.isFinite(leftCost) && Number.isFinite(rightCost) && leftCost !== rightCost) return leftCost - rightCost;
    const capabilityDifference = capabilityFor(left, requirements.role ?? 'implementation') - capabilityFor(right, requirements.role ?? 'implementation');
    if ((!Number.isFinite(leftCost) || !Number.isFinite(rightCost)) && capabilityDifference !== 0) return capabilityDifference;
    const speedDifference = (speedRank[left.speed_tier] ?? 1) - (speedRank[right.speed_tier] ?? 1);
    if (speedDifference !== 0) return speedDifference;
    return 0;
  });
}

export function selectRoutes(catalogOrModels, requirements = {}) {
  const catalog = Array.isArray(catalogOrModels)
    ? { models: catalogOrModels, executors: requirements.executors ?? [] }
    : migrateCatalog(catalogOrModels);
  const roles = requirements.roles ?? ['planning', 'implementation', 'testing', 'review'];
  const benchmarkPolicy = catalog.routing_policy?.external_benchmarks?.artificial_analysis ?? {};
  const routes = {};
  for (const role of roles) {
    const eligible = filterEligibleModels(catalog.models, { ...requirements, role, executors: catalog.executors });
    const profile = requirements.capabilityRequirements?.[role];
    const benchmarkEvidence = requirements.benchmarkSnapshot && profile
      ? Object.fromEntries(eligible.map((model) => [
          model.model_key,
          benchmarkFitForModel(model, requirements.benchmarkSnapshot, role, profile, requirements.difficulty, {
            fitTargets: benchmarkPolicy.fit_targets,
          }),
        ]))
      : {};
    const ranked = rankEligibleModels(eligible, { ...requirements, role, benchmarkEvidence });
    routes[role] = {
      selected: ranked[0] ?? null,
      eligible: ranked,
      external_capability_evidence: requirements.benchmarkSnapshot ? {
        source: 'artificial-analysis',
        source_url: requirements.benchmarkSnapshot.source_url,
        attribution: requirements.benchmarkSnapshot.attribution,
        fetched_at: requirements.benchmarkSnapshot.fetched_at,
        snapshot_digest: requirements.benchmarkSnapshot.digest,
        intelligence_index_version: requirements.benchmarkSnapshot.intelligence_index_version,
        profile,
        candidates: benchmarkEvidence,
      } : null,
    };
  }
  return routes;
}

export async function syncCatalogMarkdown(catalogPath, outputPath) {
  const catalog = await loadCatalog(catalogPath);
  const cell = (value) => {
    if (value === null || value === undefined) return 'unknown';
    const text = Array.isArray(value) ? value.join(', ') : typeof value === 'object' ? JSON.stringify(value) : String(value);
    return text.replaceAll('|', '\\|').replace(/\r?\n/g, ' ');
  };
  const lines = [
    '# Model Catalog',
    '',
    `Generated from \`${path.basename(catalogPath)}\` (version ${catalog.version}). The JSON file remains authoritative.`,
    '',
    '## Executors',
    '',
    '| Key | Adapter | Command | Minimum version | Availability | Roles | Capabilities |',
    '|---|---|---|---|---|---|---|',
    ...catalog.executors.map((executor) => `| ${cell(executor.executor_key)} | ${cell(executor.adapter ?? executor.type)} | ${cell(executor.command)} | ${cell(executor.minimum_version)} | ${cell(executor.availability)} | ${cell(executor.roles)} | ${cell(executor.capabilities)} |`),
    '',
    '## Models',
    '',
    '| Key | Display name | Provider | Executor | Model/profile | Availability | Minimum executor | Context | Speed | Plan | Code | Reason | Test | Review | Pricing (per 1M) | Artificial Analysis ID/slug | Max class | Disallow |',
    '|---|---|---|---|---|---|---|---|---|---:|---:|---:|---:|---:|---|---|---|---|',
  ];
  for (const model of catalog.models) {
    const artificialAnalysis = model.external_evidence?.artificial_analysis;
    lines.push(`| ${cell(model.model_key)} | ${cell(model.display_name)} | ${cell(model.provider)} | ${cell(modelExecutor(model))} | ${cell(model.model ?? model.model_key)} / ${cell(model.profile)} | ${cell(model.availability ?? 'probe')} | ${cell(model.minimum_executor_version ?? model.minimum_version)} | ${cell(model.context_tier ?? model.context)} | ${cell(model.speed_tier)} | ${cell(model.scores?.planning ?? capabilityFor(model, 'planning'))} | ${cell(model.scores?.coding ?? capabilityFor(model, 'implementation'))} | ${cell(model.scores?.reasoning)} | ${cell(model.scores?.testing ?? capabilityFor(model, 'testing'))} | ${cell(model.scores?.review ?? capabilityFor(model, 'review'))} | miss ${cell(model.pricing?.input_cache_miss_per_1m)} / hit ${cell(model.pricing?.input_cache_hit_per_1m)} / out ${cell(model.pricing?.output_per_1m)} | ${cell(artificialAnalysis?.model_id)} / ${cell(artificialAnalysis?.slug)} | ${cell(model.risk_policy?.max_task_class)} | ${cell(model.risk_policy?.disallow)} |`);
  }
  lines.push('', '## Model guidance', '');
  for (const model of catalog.models) {
    lines.push(`### ${model.display_name ?? model.model_key}`, '', `- Strengths: ${model.strengths ?? 'not specified'}`, `- Avoid for: ${model.avoid_for ?? 'not specified'}`, `- Notes: ${model.notes ?? 'none'}`, '');
  }
  if (asArray(catalog.sources).length) {
    lines.push('## Sources', '', ...asArray(catalog.sources).map((source) => `- ${source}`), '');
  }
  lines.push(
    '## Routing policy',
    '',
    '```json',
    JSON.stringify(catalog.routing_policy, null, 2),
    '```',
    '',
    '## Outcome schema',
    '',
    '```json',
    JSON.stringify(catalog.outcome_schema, null, 2),
    '```',
  );
  await writeFile(outputPath, `${lines.join('\n')}\n`);
  return outputPath;
}

export async function loadCatalogText(filePath) {
  return migrateCatalog(JSON.parse(await readFile(filePath, 'utf8')));
}
