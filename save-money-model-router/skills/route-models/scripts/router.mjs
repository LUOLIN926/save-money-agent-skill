#!/usr/bin/env node

import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAdapters, probeAdapters } from './lib/adapters.mjs';
import {
  artificialAnalysisDoctorStatus,
  benchmarkCacheStatus,
  DEFAULT_BENCHMARK_CACHE,
  syncArtificialAnalysis,
  validateBenchmarkSnapshot,
} from './lib/artificial-analysis.mjs';
import { assessPlan, planHash } from './lib/assessment.mjs';
import {
  compareVersions,
  loadCatalog,
  syncCatalogMarkdown,
  validateCatalog,
} from './lib/catalog.mjs';
import { redactText } from './lib/artifacts.mjs';
import {
  historyAdjustment,
  importMarkdownFile,
  readHistory,
  summarizeHistory,
} from './lib/history.mjs';
import {
  cancelRun,
  DEFAULT_CATALOG_PATH,
  getRunStatus,
  prepareRun,
  runPreparedRun,
  scorePreparedRun,
} from './lib/orchestrator.mjs';
import { parseCliArgs, readJson, requireFlag } from './lib/util.mjs';

const SCRIPT_PATH = fileURLToPath(import.meta.url);

function assertNodeVersion() {
  const [major, minor] = process.versions.node.split('.').map(Number);
  if (major < 18 || (major === 18 && minor < 18)) {
    throw new Error(`Node.js 18.18+ is required; found ${process.versions.node}`);
  }
}

function usage() {
  return `Codex-led multi-agent model router

Usage:
  router.mjs doctor [--catalog PATH] [--paid-smoke MODEL_KEY[,MODEL_KEY...]] [--json]
  router.mjs assess --input PATH|- [--catalog PATH] [--doctor-report PATH] [--paid-smoke MODEL_KEY[,MODEL_KEY...]] [--json]
  router.mjs prepare --plan PATH --approved-plan-hash HASH [--root DIR]
  router.mjs run --run-id ID [--root DIR]
  router.mjs status --run-id ID [--root DIR]
  router.mjs cancel --run-id ID [--root DIR]
  router.mjs resume --run-id ID [--root DIR]
  router.mjs score --run-id ID [--root DIR]
  router.mjs history summarize [--path PATH] [--json]
  router.mjs history import-md --input PATH [--output PATH]
  router.mjs catalog validate [PATH|--catalog PATH] [--json]
  router.mjs catalog sync-md [PATH|--catalog PATH] [--output PATH]
  router.mjs benchmarks sync artificial-analysis [--tier free|pro] [--cache PATH] [--json]
  router.mjs benchmarks status artificial-analysis [--cache PATH] [--json]
  router.mjs benchmarks validate SNAPSHOT [--json]
`;
}

async function readInput(inputPath) {
  const text = inputPath === '-'
    ? await new Promise((resolve, reject) => {
        let data = '';
        process.stdin.setEncoding('utf8');
        process.stdin.on('data', (chunk) => { data += chunk; });
        process.stdin.on('end', () => resolve(data));
        process.stdin.on('error', reject);
      })
    : await readFile(inputPath, 'utf8');
  try { return JSON.parse(text); }
  catch (error) { throw new Error(`Assessment input must be valid JSON: ${error.message}`); }
}

function modelDoctorStatus(model, probes, confirmedModels = new Set()) {
  const executorKey = model.executor_key ?? model.executor;
  const probe = probes[executorKey];
  const availability = model.availability ?? 'probe';
  const minimum = model.minimum_executor_version ?? model.minimum_version;
  const versionEligible = !minimum || (probe?.version && compareVersions(probe.version, minimum) >= 0);
  const executorEligible = availability !== 'disabled'
    && availability !== 'manual'
    && probe?.eligible === true
    && Boolean(versionEligible);
  const requiresModelAccess = (model.availability_requirements ?? []).some((requirement) => [
    'model_access',
    'exact_runtime_model_id_confirmed',
  ].includes(requirement));
  const modelAccessConfirmed = confirmedModels.has(model.model_key);
  const eligible = executorEligible && (!requiresModelAccess || modelAccessConfirmed);
  let reason = null;
  if (availability === 'disabled') reason = 'disabled';
  else if (availability === 'manual') reason = 'manual_confirmation_required';
  else if (!probe?.available) reason = probe?.reason ?? 'executor_unavailable';
  else if (!probe?.eligible) reason = probe?.reason ?? 'executor_ineligible';
  else if (!versionEligible) reason = 'minimum_executor_version_not_met';
  else if (requiresModelAccess && !modelAccessConfirmed) reason = 'model_access_unverified';
  return {
    model_key: model.model_key,
    executor_key: executorKey,
    provider: model.provider ?? null,
    availability,
    eligible,
    reason,
    minimum_executor_version: minimum ?? null,
    model_access: modelAccessConfirmed ? 'confirmed_by_paid_smoke' : requiresModelAccess ? 'runtime_unverified' : 'not_required',
    authentication: modelAccessConfirmed ? 'confirmed_by_paid_smoke' : probe?.authentication ?? 'unverified',
  };
}

async function doctor(catalogPath, options = {}) {
  const catalog = await loadCatalog(catalogPath);
  const adapters = createAdapters(catalog);
  const executorResults = await probeAdapters(adapters);
  const probes = Object.fromEntries(executorResults.map((item) => [item.executor_key, item]));
  const requestedSmoke = new Set(options.paidSmokeKeys ?? []);
  if (requestedSmoke.size && process.env.SAVE_MONEY_ROUTER_ENABLE_PAID_SMOKE !== '1') {
    throw new Error('Paid smoke tests require SAVE_MONEY_ROUTER_ENABLE_PAID_SMOKE=1 in addition to --paid-smoke');
  }
  const confirmedModels = new Set();
  const paidSmoke = [];
  for (const modelKey of requestedSmoke) {
    const model = catalog.models.find((candidate) => candidate.model_key === modelKey);
    if (!model) throw new Error(`Unknown paid-smoke model: ${modelKey}`);
    const executorKey = model.executor_key ?? model.executor;
    const adapter = adapters.get(executorKey);
    if (!adapter || probes[executorKey]?.eligible !== true) {
      paidSmoke.push({ model_key: modelKey, confirmed: false, reason: 'executor_ineligible' });
      continue;
    }
    try {
      await adapter.start({
        model: model.model,
        profile: model.profile,
        prompt: 'Availability smoke test only. Return the single word OK. Do not inspect or modify files.',
        cwd: process.cwd(),
        sandbox: 'read-only',
        permissionMode: 'plan',
        timeoutMs: 60_000,
      });
      confirmedModels.add(modelKey);
      paidSmoke.push({ model_key: modelKey, confirmed: true });
    } catch (error) {
      paidSmoke.push({ model_key: modelKey, confirmed: false, reason: 'smoke_failed', error: redactText(error.message) });
    }
  }
  const models = catalog.models.map((model) => modelDoctorStatus(model, probes, confirmedModels));
  const benchmarkPolicy = catalog.routing_policy?.external_benchmarks?.artificial_analysis ?? {};
  const externalBenchmarks = await artificialAnalysisDoctorStatus(
    options.benchmarkCache ?? DEFAULT_BENCHMARK_CACHE,
    benchmarkFreshnessOptions(benchmarkPolicy),
  );
  return {
    ok: true,
    catalog: path.resolve(catalogPath),
    catalog_hash: planHash(catalog),
    generated_at: new Date().toISOString(),
    node: { version: process.versions.node, eligible: true },
    executors: executorResults,
    models,
    model_statuses: Object.fromEntries(models.map((model) => [model.model_key, model])),
    paid_smoke: paidSmoke,
    external_benchmarks: { artificial_analysis: externalBenchmarks },
    probes,
  };
}

function printDoctor(result, json) {
  if (json) return console.log(JSON.stringify({ ...result, probes: undefined }, null, 2));
  console.log(`Node ${result.node.version} (eligible)`);
  for (const executor of result.executors) {
    console.log(`${executor.executor_key}: ${executor.eligible ? 'enabled' : 'disabled'}${executor.version ? ` (${executor.version})` : ''}${executor.reason ? ` — ${executor.reason}` : ''}`);
  }
  const eligibleModels = result.models.filter((model) => model.eligible).map((model) => model.model_key);
  console.log(`Eligible catalog models: ${eligibleModels.length ? eligibleModels.join(', ') : 'none confirmed'}`);
  const benchmark = result.external_benchmarks?.artificial_analysis;
  if (benchmark) console.log(`Artificial Analysis: cache ${benchmark.cache_state}, API key ${benchmark.api_key_configured ? 'configured' : 'not configured'}`);
}

function printAssessment(result, json) {
  if (json) return console.log(JSON.stringify(result, null, 2));
  console.log(`Task class: ${result.assessment.difficulty} (${result.assessment.total}/24)`);
  console.log(`Plan hash: ${result.plan_hash}`);
  for (const [role, route] of Object.entries(result.routes)) {
    console.log(`${role}: ${route.selected?.model_key ?? 'no eligible model'}`);
  }
  const evidence = result.external_capability_evidence;
  console.log(`External capability evidence: ${evidence?.snapshot_digest ? `Artificial Analysis ${evidence.intelligence_index_version ?? 'unversioned'} (${evidence.freshness?.state ?? 'unknown freshness'})` : evidence?.reason ?? 'unavailable'}`);
}

async function handleDoctor(flags) {
  const paidSmokeKeys = parsePaidSmokeKeys(flags);
  const result = await doctor(path.resolve(String(flags.catalog ?? DEFAULT_CATALOG_PATH)), { paidSmokeKeys });
  printDoctor(result, Boolean(flags.json));
}

function parsePaidSmokeKeys(flags) {
  if (flags['paid-smoke'] === true) throw new Error('--paid-smoke requires one or more comma-separated model keys');
  return typeof flags['paid-smoke'] === 'string'
    ? flags['paid-smoke'].split(',').map((value) => value.trim()).filter(Boolean)
    : [];
}

async function handleAssess(flags) {
  const input = await readInput(requireFlag(flags, 'input'));
  const catalogPath = path.resolve(String(flags.catalog ?? DEFAULT_CATALOG_PATH));
  const catalog = await loadCatalog(catalogPath);
  if (flags['doctor-report'] && flags['paid-smoke']) {
    throw new Error('Use either --doctor-report or --paid-smoke, not both');
  }
  const diagnosis = flags['doctor-report']
    ? await readJson(path.resolve(String(flags['doctor-report'])))
    : await doctor(catalogPath, { paidSmokeKeys: parsePaidSmokeKeys(flags) });
  if (diagnosis.catalog_hash !== planHash(catalog)) {
    throw new Error('Doctor report does not match the selected catalog');
  }
  const probes = diagnosis.probes ?? Object.fromEntries(
    (diagnosis.executors ?? []).map((executor) => [executor.executor_key, executor]),
  );
  const history = await readHistory();
  const target = {
    languages: input.languages ?? input.language,
    task_type: input.task_type,
    risk_tags: input.risk_tags ?? Object.keys(input.risks ?? {}),
    test_types: input.test_types,
    context_tier: input.context_tier,
    role: 'planning',
  };
  const historyAdjustments = historyAdjustment(history, target);
  if (flags['benchmark-snapshot'] && flags['ignore-benchmarks']) {
    throw new Error('Use either --benchmark-snapshot or --ignore-benchmarks, not both');
  }
  let benchmarkSnapshot;
  let benchmarkStatus = 'ignored';
  let benchmarkReason = flags['ignore-benchmarks'] ? 'explicitly_ignored' : 'no_usable_snapshot';
  let benchmarkFreshnessResult;
  const benchmarkPolicy = catalog.routing_policy?.external_benchmarks?.artificial_analysis ?? {};
  if (benchmarkPolicy.enabled === false) {
    benchmarkReason = 'catalog_policy_disabled';
  } else if (!flags['ignore-benchmarks']) {
    const snapshotPath = flags['benchmark-snapshot']
      ? path.resolve(String(flags['benchmark-snapshot']))
      : DEFAULT_BENCHMARK_CACHE;
    const status = await benchmarkCacheStatus(snapshotPath, benchmarkFreshnessOptions(benchmarkPolicy));
    benchmarkStatus = status.state;
    benchmarkFreshnessResult = { state: status.state, age_ms: status.age_ms ?? null, usable: status.usable };
    if (status.usable) benchmarkSnapshot = status.snapshot;
    else benchmarkReason = status.state === 'missing' ? 'snapshot_missing' : `snapshot_${status.state}`;
  }
  const result = assessPlan(input, catalog, {
    probes,
    modelStatuses: diagnosis.model_statuses,
    historyAdjustments,
    benchmarkSnapshot,
    benchmarkStatus,
    benchmarkReason,
    benchmarkFreshness: benchmarkFreshnessResult,
  });
  result.doctor_evidence = {
    catalog_hash: diagnosis.catalog_hash,
    generated_at: diagnosis.generated_at ?? null,
    executors: diagnosis.executors ?? Object.values(probes),
    model_statuses: diagnosis.model_statuses ?? {},
    paid_smoke: diagnosis.paid_smoke ?? [],
  };
  result.plan_hash = planHash(result);
  printAssessment(result, Boolean(flags.json));
}

function benchmarkFreshnessOptions(policy = {}) {
  const cacheHours = Number(policy.cache_ttl_hours);
  const staleHours = Number(policy.maximum_stale_hours);
  return {
    ...(Number.isFinite(cacheHours) && cacheHours > 0 ? { freshMs: cacheHours * 60 * 60 * 1000 } : {}),
    ...(Number.isFinite(staleHours) && staleHours > 0 ? { maxStaleMs: staleHours * 60 * 60 * 1000 } : {}),
  };
}

function benchmarkSummary(result) {
  const snapshot = result.snapshot;
  return {
    synced: result.synced,
    fallback: result.fallback,
    reason: result.reason ?? null,
    cache: result.cache,
    freshness: result.freshness,
    source: snapshot?.source ?? 'artificial-analysis',
    attribution: snapshot?.attribution ?? 'Data source: Artificial Analysis',
    source_url: snapshot?.source_url ?? 'https://artificialanalysis.ai/',
    fetched_at: snapshot?.fetched_at ?? null,
    endpoint_tier: snapshot?.endpoint_tier ?? null,
    served_tier: snapshot?.served_tier ?? null,
    intelligence_index_version: snapshot?.intelligence_index_version ?? null,
    digest: snapshot?.digest ?? null,
    models: snapshot?.models?.length ?? 0,
    quota: snapshot?.quota ?? null,
  };
}

async function handleBenchmarks(positionals, flags) {
  const action = positionals[1];
  if (action === 'validate') {
    const snapshotPath = positionals[2] ?? (typeof flags.snapshot === 'string' ? flags.snapshot : null);
    if (!snapshotPath) throw new Error('benchmarks validate requires a snapshot path');
    const validation = validateBenchmarkSnapshot(await readJson(path.resolve(snapshotPath)));
    const output = {
      valid: validation.valid,
      errors: validation.errors,
      source: validation.snapshot?.source ?? null,
      fetched_at: validation.snapshot?.fetched_at ?? null,
      digest: validation.snapshot?.digest ?? null,
      models: validation.snapshot?.models?.length ?? 0,
    };
    printJson(output);
    if (!validation.valid) process.exitCode = 1;
    return;
  }
  const source = positionals[2];
  if (source !== 'artificial-analysis') throw new Error(`benchmarks ${action ?? ''} requires source artificial-analysis`);
  const cachePath = flags.cache ? path.resolve(String(flags.cache)) : DEFAULT_BENCHMARK_CACHE;
  if (action === 'sync') {
    const result = await syncArtificialAnalysis({ tier: String(flags.tier ?? 'free'), cachePath });
    printJson(benchmarkSummary(result));
    return;
  }
  if (action === 'status') {
    const status = await benchmarkCacheStatus(cachePath);
    printJson({ ...status, snapshot: undefined, api_key_configured: Boolean(process.env.ARTIFICIAL_ANALYSIS_API_KEY) });
    return;
  }
  throw new Error('benchmarks requires sync, status, or validate');
}

function printJson(value) {
  console.log(JSON.stringify(value, null, 2));
}

async function handleHistory(positionals, flags) {
  const action = positionals[1];
  if (action === 'summarize') {
    const summary = summarizeHistory(await readHistory(flags.path ? path.resolve(String(flags.path)) : undefined));
    if (flags.json) printJson(summary);
    else {
      console.log(`Outcomes: ${summary.samples} valid, ${summary.malformed} malformed`);
      for (const [model, item] of Object.entries(summary.by_model)) console.log(`${model}: ${item.samples} samples, average quality ${item.average_quality ?? 'unknown'}`);
    }
    return;
  }
  if (action === 'import-md') {
    const outcomes = await importMarkdownFile(path.resolve(requireFlag(flags, 'input')), flags.output ? path.resolve(String(flags.output)) : undefined);
    printJson({ imported: outcomes.length });
    return;
  }
  throw new Error('history requires summarize or import-md');
}

async function handleCatalog(positionals, flags) {
  const action = positionals[1];
  const catalogPath = path.resolve(String(flags.catalog ?? positionals[2] ?? DEFAULT_CATALOG_PATH));
  if (action === 'validate') {
    const validation = validateCatalog(await readJson(catalogPath));
    const output = { valid: validation.valid, errors: validation.errors, version: validation.catalog.version, executors: validation.catalog.executors.length, models: validation.catalog.models.length };
    if (flags.json) printJson(output);
    else console.log(validation.valid ? `Valid catalog v${output.version}: ${output.executors} executors, ${output.models} models` : `Invalid catalog:\n${validation.errors.join('\n')}`);
    if (!validation.valid) process.exitCode = 1;
    return;
  }
  if (action === 'sync-md') {
    const output = path.resolve(String(flags.output ?? catalogPath.replace(/\.json$/i, '.md')));
    await syncCatalogMarkdown(catalogPath, output);
    printJson({ catalog: catalogPath, output });
    return;
  }
  throw new Error('catalog requires validate or sync-md');
}

async function main(argv) {
  assertNodeVersion();
  const { positionals, flags } = parseCliArgs(argv);
  const command = positionals[0];
  if (!command || flags.help || command === 'help') {
    console.log(usage());
    return;
  }
  const root = path.resolve(String(flags.root ?? process.cwd()));
  if (command === 'doctor') return handleDoctor(flags);
  if (command === 'assess') return handleAssess(flags);
  if (command === 'prepare') return printJson(await prepareRun(path.resolve(requireFlag(flags, 'plan')), requireFlag(flags, 'approved-plan-hash'), { root }));
  if (command === 'run') return printJson(await runPreparedRun(root, requireFlag(flags, 'run-id')));
  if (command === 'resume') return printJson(await runPreparedRun(root, requireFlag(flags, 'run-id'), { resume: true }));
  if (command === 'status') return printJson(await getRunStatus(root, requireFlag(flags, 'run-id')));
  if (command === 'cancel') return printJson(await cancelRun(root, requireFlag(flags, 'run-id')));
  if (command === 'score') return printJson(await scorePreparedRun(root, requireFlag(flags, 'run-id')));
  if (command === 'history') return handleHistory(positionals, flags);
  if (command === 'catalog') return handleCatalog(positionals, flags);
  if (command === 'benchmarks') return handleBenchmarks(positionals, flags);
  throw new Error(`Unknown command: ${command}\n${usage()}`);
}

if (path.resolve(process.argv[1] ?? '') === path.resolve(SCRIPT_PATH)) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(`router: ${redactText(error.message)}`);
    process.exitCode = 1;
  });
}

export { doctor, main };
