import { appendFile, mkdir, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { redactSecrets, redactText } from './artifacts.mjs';

export const HISTORY_FEATURES = ['language', 'task_type', 'risk', 'test_type', 'context_tier', 'role'];

const FEATURE_ALIASES = {
  language: ['language', 'languages'],
  task_type: ['task_type', 'task_class'],
  risk: ['risk', 'risk_tags'],
  test_type: ['test_type', 'test_types'],
  context_tier: ['context_tier'],
  role: ['role'],
};

const USAGE_FIELDS = [
  'cache_miss_input_tokens',
  'cache_hit_input_tokens',
  'output_tokens',
  'credits',
  'estimated_cost',
  'currency',
  'duration_ms',
];

const FEATURE_WEIGHTS = {
  language: 0.20,
  task_type: 0.20,
  risk: 0.20,
  test_type: 0.15,
  context_tier: 0.10,
  role: 0.15,
};
const CONTEXT_ORDINAL = { small: 0, medium: 1, large: 2, 'very-large': 3 };

function safeToken(value, maximum = 64) {
  if (value === null || value === undefined) return null;
  const redacted = redactText(String(value).trim());
  if (!redacted || redacted.includes('[REDACTED') || /[\\/\r\n`{}\[\]<>]|:\/\//.test(redacted)) return null;
  const normalized = redacted.toLowerCase().replace(/\s+/g, '-');
  if (normalized.length > maximum || !/^[a-z0-9][a-z0-9._:+-]*$/.test(normalized)) return null;
  return normalized;
}

function safeTokenSet(value) {
  const values = Array.isArray(value) ? value : value === null || value === undefined ? [] : [value];
  return [...new Set(values.map((item) => safeToken(item)).filter(Boolean))].slice(0, 16);
}

export function defaultHistoryPath() {
  return path.join(os.homedir(), '.codex', 'model-routing', 'outcomes.jsonl');
}

export function decayWeight(ageDays, halfLifeDays = 90) {
  const age = Math.max(0, Number(ageDays) || 0);
  const halfLife = Math.max(1, Number(halfLifeDays) || 90);
  return 2 ** (-age / halfLife);
}

function normalizedSet(value) {
  const values = Array.isArray(value) ? value : value === undefined || value === null ? [] : [value];
  return new Set(values.map((item) => String(item).toLowerCase()));
}

function jaccard(left, right) {
  if (left.size === 0 && right.size === 0) return 1;
  if (left.size === 0 || right.size === 0) return 0;
  const intersection = [...left].filter((value) => right.has(value)).length;
  const union = new Set([...left, ...right]).size;
  return intersection / union;
}

export function similarity(left = {}, right = {}) {
  const value = (object, feature) => FEATURE_ALIASES[feature]
    .map((key) => object.features?.[key] ?? object[key])
    .find((item) => item !== undefined);
  const hasAny = [left, right].some((object) => HISTORY_FEATURES.some((feature) => value(object, feature) !== undefined));
  if (!hasAny) return 0;
  const language = jaccard(normalizedSet(value(left, 'language')), normalizedSet(value(right, 'language')));
  const risk = jaccard(normalizedSet(value(left, 'risk')), normalizedSet(value(right, 'risk')));
  const tests = jaccard(normalizedSet(value(left, 'test_type')), normalizedSet(value(right, 'test_type')));
  const exact = (feature) => String(value(left, feature) ?? '').toLowerCase() === String(value(right, feature) ?? '').toLowerCase() ? 1 : 0;
  const leftContext = CONTEXT_ORDINAL[String(value(left, 'context_tier') ?? '').toLowerCase()];
  const rightContext = CONTEXT_ORDINAL[String(value(right, 'context_tier') ?? '').toLowerCase()];
  const context = leftContext === undefined && rightContext === undefined
    ? 1
    : leftContext === undefined || rightContext === undefined
      ? 0
      : 1 - (Math.abs(leftContext - rightContext) / 3);
  return (language * FEATURE_WEIGHTS.language)
    + (exact('task_type') * FEATURE_WEIGHTS.task_type)
    + (risk * FEATURE_WEIGHTS.risk)
    + (tests * FEATURE_WEIGHTS.test_type)
    + (context * FEATURE_WEIGHTS.context_tier)
    + (exact('role') * FEATURE_WEIGHTS.role);
}

export function redactOutcome(outcome) {
  const legacyFeature = (canonical, aliases) => outcome.features?.[canonical]
    ?? aliases.map((key) => outcome[key]).find((value) => value !== undefined);
  const usageSource = outcome.usage && typeof outcome.usage === 'object' ? outcome.usage : {};
  const usage = {};
  for (const key of USAGE_FIELDS) {
    let value = usageSource[key];
    if (key === 'estimated_cost') value ??= usageSource.cost ?? outcome.estimated_cost ?? outcome.cost;
    if (key === 'duration_ms') value ??= outcome.duration_ms ?? outcome.latency_ms;
    if (key === 'currency') {
      usage[key] = safeToken(value, 8)?.toUpperCase() ?? null;
    } else if (value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value))) {
      const numeric = Math.max(0, Number(value));
      usage[key] = ['cache_miss_input_tokens', 'cache_hit_input_tokens', 'output_tokens', 'duration_ms'].includes(key)
        ? Math.floor(numeric)
        : numeric;
    } else {
      usage[key] = null;
    }
  }
  const human = outcome.human_effectiveness_score ?? outcome.human_score ?? null;
  const hasHuman = human !== null && human !== undefined && human !== '' && Number.isFinite(Number(human));
  const quality = outcome.quality_score ?? (hasHuman ? Number(human) * 20 : null);
  const numericOrNull = (value) => value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value))
    ? Number(value)
    : null;
  return redactSecrets({
    schema_version: String(outcome.schema_version ?? '1.0'),
    completed_at: outcome.completed_at ?? outcome.timestamp ?? outcome.date ?? null,
    features: {
      languages: safeTokenSet(legacyFeature('languages', ['languages', 'language'])),
      task_type: safeToken(legacyFeature('task_type', ['task_type'])) ?? '',
      risk_tags: safeTokenSet(legacyFeature('risk_tags', ['risk_tags', 'risk'])),
      test_types: safeTokenSet(legacyFeature('test_types', ['test_types', 'test_type'])),
      context_tier: Object.hasOwn(CONTEXT_ORDINAL, String(legacyFeature('context_tier', ['context_tier']) ?? '').toLowerCase())
        ? String(legacyFeature('context_tier', ['context_tier'])).toLowerCase()
        : null,
      role: safeToken(legacyFeature('role', ['role'])),
    },
    route: {
      executor_key: safeToken(outcome.route?.executor_key ?? outcome.executor_key ?? outcome.executor, 128),
      model_key: safeToken(outcome.route?.model_key ?? outcome.model_key ?? outcome.model, 128),
      provider: safeToken(outcome.route?.provider ?? outcome.provider, 128),
    },
    task_class: ['Tiny', 'Standard', 'Hard', 'Critical'].includes(outcome.task_class) ? outcome.task_class : null,
    quality_score: numericOrNull(quality) === null ? null : Math.max(0, Math.min(100, numericOrNull(quality))),
    required_tests_passed: typeof outcome.required_tests_passed === 'boolean' ? outcome.required_tests_passed : null,
    repair_cycles: Math.max(0, Math.min(2, Number(outcome.repair_cycles ?? outcome.rework_count ?? 0) || 0)),
    final_status: ['completed', 'blocked', 'failed', 'cancelled', 'imported'].includes(String(outcome.final_status ?? outcome.status).toLowerCase())
      ? String(outcome.final_status ?? outcome.status).toLowerCase()
      : null,
    usage,
    escalated: Boolean(outcome.escalated),
    human_effectiveness_score: numericOrNull(human) === null ? null : Math.max(1, Math.min(5, numericOrNull(human))),
  });
}

export function historyAdjustment(outcomes, target, options = {}) {
  const now = options.now ? new Date(options.now) : new Date();
  const minimumSimilarity = options.minimumSimilarity ?? 0.6;
  const minimumSamples = options.minimumSamples ?? 3;
  const priorSamples = options.priorSamples ?? 5;
  const priorQuality = options.priorQuality ?? 80;
  const halfLifeDays = options.halfLifeDays ?? 90;
  const grouped = new Map();
  for (const outcome of outcomes ?? []) {
    const closeness = similarity(outcome, target);
    if (closeness < minimumSimilarity) continue;
    const timestamp = new Date(outcome.timestamp ?? outcome.completed_at ?? outcome.date ?? now);
    const ageDays = Math.max(0, (now.getTime() - timestamp.getTime()) / 86_400_000);
    const weight = decayWeight(ageDays, halfLifeDays) * closeness;
    const key = outcome.route?.model_key ?? outcome.model ?? outcome.model_key;
    if (!key || !Number.isFinite(Number(outcome.quality_score))) continue;
    const group = grouped.get(key) ?? { model: key, samples: 0, weight: 0, quality: 0, rework: 0 };
    group.samples += 1;
    group.weight += weight;
    const failurePenalty = ['failed', 'blocked'].includes(String(outcome.final_status ?? outcome.status).toLowerCase()) ? 0.10 : 0;
    const success = Math.max(0, Math.min(1,
      (Number(outcome.quality_score) / 100)
      - (0.05 * Number(outcome.repair_cycles ?? outcome.rework_count ?? 0))
      - failurePenalty,
    ));
    group.quality += success * weight;
    group.rework += Number(outcome.repair_cycles ?? outcome.rework_count ?? (outcome.escalated ? 1 : 0)) * weight;
    grouped.set(key, group);
  }
  const result = {};
  for (const group of grouped.values()) {
    if (group.samples < minimumSamples) continue;
    const priorSuccess = priorQuality > 1 ? priorQuality / 100 : priorQuality;
    const posterior = ((priorSuccess * priorSamples) + group.quality) / (priorSamples + group.weight);
    const reworkRate = group.weight === 0 ? 0 : group.rework / group.weight;
    result[group.model] = {
      samples: group.samples,
      weighted_samples: group.weight,
      posterior,
      quality_score: posterior * 100,
      rework_rate: reworkRate,
      band: posterior >= 0.80 ? 'normal' : posterior >= 0.70 ? 'stronger_verification' : 'exclude',
      review_escalation: posterior >= 0.70 && posterior < 0.80,
      exclude_when_alternative: posterior < 0.70,
      adjustment: (posterior - priorSuccess) - Math.min(1, reworkRate),
    };
  }
  return result;
}

export async function readHistory(filePath = defaultHistoryPath()) {
  let text;
  try {
    text = await readFile(filePath, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
  const outcomes = [];
  for (const [index, line] of text.split(/\r?\n/).entries()) {
    if (!line.trim()) continue;
    try {
      outcomes.push(redactOutcome(JSON.parse(line)));
    } catch {
      outcomes.push({ status: 'malformed', line: index + 1 });
    }
  }
  return outcomes;
}

export async function appendOutcome(outcome, filePath = defaultHistoryPath()) {
  const safe = redactOutcome(outcome);
  await mkdir(path.dirname(filePath), { recursive: true });
  await appendFile(filePath, `${JSON.stringify(safe)}\n`, { mode: 0o600 });
  return safe;
}

export function summarizeHistory(outcomes) {
  const valid = (outcomes ?? []).filter((item) => item.status !== 'malformed');
  const byModel = {};
  for (const outcome of valid) {
    const key = outcome.route?.model_key ?? outcome.model ?? outcome.model_key ?? 'unknown';
    const entry = byModel[key] ?? { samples: 0, quality_total: 0, quality_samples: 0, cost_total: 0, latency_total_ms: 0, reworks: 0, escalations: 0 };
    entry.samples += 1;
    if (Number.isFinite(Number(outcome.quality_score))) {
      entry.quality_total += Number(outcome.quality_score);
      entry.quality_samples += 1;
    }
    const cost = outcome.usage?.estimated_cost ?? outcome.cost;
    const duration = outcome.usage?.duration_ms ?? outcome.latency_ms;
    if (Number.isFinite(Number(cost))) entry.cost_total += Number(cost);
    if (Number.isFinite(Number(duration))) entry.latency_total_ms += Number(duration);
    entry.reworks += Number(outcome.repair_cycles ?? outcome.rework_count ?? 0);
    if (outcome.escalated) entry.escalations += 1;
    byModel[key] = entry;
  }
  for (const entry of Object.values(byModel)) {
    entry.average_quality = entry.quality_samples ? entry.quality_total / entry.quality_samples : null;
    entry.average_latency_ms = entry.samples ? entry.latency_total_ms / entry.samples : null;
    delete entry.quality_total;
    delete entry.quality_samples;
    delete entry.latency_total_ms;
  }
  return { samples: valid.length, malformed: (outcomes?.length ?? 0) - valid.length, by_model: byModel };
}

function splitMarkdownRow(line) {
  return line.trim().replace(/^\||\|$/g, '').split('|').map((cell) => cell.trim());
}

export function importMarkdownHistory(text) {
  const lines = String(text).split(/\r?\n/);
  const output = [];
  for (let index = 0; index < lines.length - 1; index += 1) {
    if (!lines[index].includes('|') || !/^\s*\|?\s*:?-+/.test(lines[index + 1])) continue;
    const headers = splitMarkdownRow(lines[index]).map((value) => value.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, ''));
    for (index += 2; index < lines.length && lines[index].includes('|'); index += 1) {
      const cells = splitMarkdownRow(lines[index]);
      if (cells.length !== headers.length) continue;
      const row = Object.fromEntries(headers.map((header, cellIndex) => [header, cells[cellIndex]]));
      const score = Number(row.effect_score ?? row.human_effectiveness_score ?? row.quality_score);
      output.push(redactOutcome({
        date: row.date,
        task_type: row.task_class,
        model: row.actual_models ?? row.planned_models,
        cost: Number.isFinite(Number(row.estimated_cost)) ? Number(row.estimated_cost) : undefined,
        escalated: /yes|true|rework/i.test(row.escalated_or_reworked ?? ''),
        human_score: Number.isFinite(score) ? score : undefined,
        quality_score: Number.isFinite(score) ? score * 20 : undefined,
        status: 'imported',
      }));
    }
  }
  return output;
}

export async function importMarkdownFile(inputPath, outputPath = defaultHistoryPath()) {
  const outcomes = importMarkdownHistory(await readFile(inputPath, 'utf8'));
  await mkdir(path.dirname(outputPath), { recursive: true });
  for (const outcome of outcomes) await appendFile(outputPath, `${JSON.stringify(outcome)}\n`, { mode: 0o600 });
  return outcomes;
}
