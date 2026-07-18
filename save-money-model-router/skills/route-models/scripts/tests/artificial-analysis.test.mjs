import assert from 'node:assert/strict';
import { readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

import {
  benchmarkCacheStatus,
  benchmarkFitForModel,
  benchmarkFreshness,
  createBenchmarkSnapshot,
  resolveCapabilityRequirements,
  syncArtificialAnalysis,
  validateBenchmarkSnapshot,
} from '../lib/artificial-analysis.mjs';
import { withTempDir } from './helpers.mjs';

function apiModel(id, evaluations = {}) {
  return {
    id,
    slug: `model-${id}`,
    name: `Model ${id}`,
    release_date: '2026-07-01',
    model_creator: { id: `creator-${id}`, name: `Creator ${id}` },
    evaluations: {
      artificial_analysis_intelligence_index: null,
      artificial_analysis_coding_index: null,
      artificial_analysis_agentic_index: null,
      ...evaluations,
      unsupported_private_field: 999,
    },
    pricing: { price_1m_input_tokens: 1, price_1m_output_tokens: 2 },
    performance: { median_output_tokens_per_second: 100 },
  };
}

function page(data, options = {}) {
  return {
    tier: options.tier ?? 'free',
    intelligence_index_version: options.version ?? 4.1,
    pagination: { page: options.page ?? 1, page_size: data.length, total_pages: options.totalPages ?? 1, has_more: options.hasMore ?? false },
    data,
  };
}

function response(body, options = {}) {
  const headers = new Map(Object.entries(options.headers ?? {}).map(([key, value]) => [key.toLowerCase(), String(value)]));
  return {
    ok: (options.status ?? 200) >= 200 && (options.status ?? 200) < 300,
    status: options.status ?? 200,
    headers: { get: (key) => headers.get(String(key).toLowerCase()) ?? null },
    json: async () => body,
  };
}

test('snapshot normalization keeps only documented routing fields and distinguishes null from zero', () => {
  const snapshot = createBenchmarkSnapshot([page([
    apiModel('one', { artificial_analysis_coding_index: 0, artificial_analysis_agentic_index: 25 }),
  ])], { now: new Date('2026-07-18T00:00:00.000Z'), quota: { limit: '100', remaining: '99', reset: '123' } });
  assert.equal(snapshot.models[0].evaluations.artificial_analysis_coding_index, 0);
  assert.equal(snapshot.models[0].evaluations.artificial_analysis_intelligence_index, null);
  assert.equal('unsupported_private_field' in snapshot.models[0].evaluations, false);
  assert.deepEqual(snapshot.quota, { limit: 100, remaining: 99, reset: 123 });
  assert.equal(validateBenchmarkSnapshot(snapshot).valid, true);

  const tampered = structuredClone(snapshot);
  tampered.models[0].name = 'tampered';
  assert.match(validateBenchmarkSnapshot(tampered).errors.join('\n'), /digest/i);

  const unexpected = structuredClone(snapshot);
  unexpected.models[0].evaluations.private_token = 'must-not-appear-in-errors';
  const unexpectedErrors = validateBenchmarkSnapshot(unexpected).errors.join('\n');
  assert.match(unexpectedErrors, /unsupported/i);
  assert.doesNotMatch(unexpectedErrors, /must-not-appear-in-errors/);
});

test('cache freshness uses seven-day fresh and thirty-day maximum stale windows', () => {
  const snapshot = createBenchmarkSnapshot([page([apiModel('one')])], { now: new Date('2026-07-01T00:00:00Z') });
  assert.equal(benchmarkFreshness(snapshot, { now: new Date('2026-07-07T00:00:00Z') }).state, 'fresh');
  assert.equal(benchmarkFreshness(snapshot, { now: new Date('2026-07-20T00:00:00Z') }).state, 'stale');
  assert.equal(benchmarkFreshness(snapshot, { now: new Date('2026-08-02T00:00:00Z') }).state, 'expired');
});

test('sync paginates the official API, sends the key only as a header, and writes a valid cache', async (t) => {
  const root = await withTempDir(t, 'aa-sync-');
  const cachePath = path.join(root, 'snapshot.json');
  const calls = [];
  const bodies = [
    page([apiModel('one')], { page: 1, totalPages: 2, hasMore: true }),
    page([apiModel('two')], { page: 2, totalPages: 2, hasMore: false }),
  ];
  const result = await syncArtificialAnalysis({
    apiKey: 'secret-test-key',
    cachePath,
    now: new Date('2026-07-18T00:00:00Z'),
    retryDelayMs: 0,
    fetchFn: async (url, options) => {
      calls.push({ url: String(url), options });
      return response(bodies[calls.length - 1], { headers: { 'x-ratelimit-limit': 100, 'x-ratelimit-remaining': 98 } });
    },
  });
  assert.equal(result.synced, true);
  assert.equal(result.snapshot.models.length, 2);
  assert.equal(result.snapshot.endpoint_tier, 'free');
  assert.equal(result.snapshot.served_tier, 'free');
  assert.deepEqual(calls.map((call) => new URL(call.url).searchParams.get('page')), ['1', '2']);
  assert.equal(calls[0].options.headers['x-api-key'], 'secret-test-key');
  assert.doesNotMatch(JSON.stringify(result), /secret-test-key/);
  const stored = JSON.parse(await readFile(cachePath, 'utf8'));
  assert.equal(validateBenchmarkSnapshot(stored).valid, true);
  assert.equal((await stat(cachePath)).mode & 0o777, 0o600);
});

test('pro sync is explicit and uses the documented Pro list endpoint', async (t) => {
  const root = await withTempDir(t, 'aa-pro-');
  let requestedUrl;
  const result = await syncArtificialAnalysis({
    apiKey: 'key',
    tier: 'pro',
    cachePath: path.join(root, 'pro.json'),
    fetchFn: async (url) => {
      requestedUrl = String(url);
      return response(page([apiModel('pro')], { tier: 'pro' }));
    },
  });
  assert.equal(new URL(requestedUrl).pathname, '/api/v2/language/models');
  assert.equal(result.snapshot.endpoint_tier, 'pro');
  assert.equal(result.snapshot.served_tier, 'pro');
});

test('sync retries one transient failure but never retries authentication or rate-limit failures', async (t) => {
  const root = await withTempDir(t, 'aa-retry-');
  let transientCalls = 0;
  const recovered = await syncArtificialAnalysis({
    apiKey: 'key',
    cachePath: path.join(root, 'recovered.json'),
    retryDelayMs: 0,
    fetchFn: async () => {
      transientCalls += 1;
      return transientCalls === 1 ? response({}, { status: 500 }) : response(page([apiModel('one')]));
    },
  });
  assert.equal(recovered.synced, true);
  assert.equal(transientCalls, 2);

  for (const status of [401, 403, 429]) {
    let calls = 0;
    await assert.rejects(syncArtificialAnalysis({
      apiKey: 'key',
      cachePath: path.join(root, `failure-${status}.json`),
      retryDelayMs: 0,
      fetchFn: async () => { calls += 1; return response({}, { status }); },
    }), new RegExp(`HTTP ${status}`));
    assert.equal(calls, 1);
  }

  let malformedCalls = 0;
  await assert.rejects(syncArtificialAnalysis({
    apiKey: 'key',
    cachePath: path.join(root, 'malformed.json'),
    retryDelayMs: 0,
    fetchFn: async () => {
      malformedCalls += 1;
      return { ok: true, status: 200, headers: { get: () => null }, json: async () => { throw new Error('invalid JSON'); } };
    },
  }), /invalid response/i);
  assert.equal(malformedCalls, 1);
});

test('failed sync preserves and returns a usable stale cache without exposing response bodies', async (t) => {
  const root = await withTempDir(t, 'aa-fallback-');
  const cachePath = path.join(root, 'snapshot.json');
  const snapshot = createBenchmarkSnapshot([page([apiModel('cached')])], { now: new Date('2026-07-01T00:00:00Z') });
  await writeFile(cachePath, JSON.stringify(snapshot));
  const result = await syncArtificialAnalysis({
    apiKey: 'secret',
    cachePath,
    now: new Date('2026-07-20T00:00:00Z'),
    fetchFn: async () => response({ error: 'secret should not be copied' }, { status: 429 }),
  });
  assert.equal(result.fallback, true);
  assert.equal(result.reason, 'http_429');
  assert.equal(result.snapshot.models[0].id, 'cached');
  assert.doesNotMatch(JSON.stringify(result), /secret should not be copied/);
  assert.equal((await benchmarkCacheStatus(cachePath, { now: new Date('2026-07-20T00:00:00Z') })).state, 'stale');
});

test('timeouts retry once and return only a stable, secret-free error', async (t) => {
  const root = await withTempDir(t, 'aa-timeout-');
  let calls = 0;
  await assert.rejects(syncArtificialAnalysis({
    apiKey: 'secret-timeout-key',
    cachePath: path.join(root, 'missing.json'),
    timeoutMs: 5,
    retryDelayMs: 0,
    fetchFn: async (_url, options) => new Promise((_resolve, reject) => {
      calls += 1;
      options.signal.addEventListener('abort', () => {
        const error = new Error('secret-timeout-key must not escape');
        error.name = 'AbortError';
        reject(error);
      }, { once: true });
    }),
  }), (error) => {
    assert.match(error.message, /timed out/i);
    assert.doesNotMatch(error.message, /secret-timeout-key/);
    return true;
  });
  assert.equal(calls, 2);
});

test('atomic cache write failure leaves the old usable snapshot available', async (t) => {
  const root = await withTempDir(t, 'aa-atomic-');
  const cachePath = path.join(root, 'snapshot.json');
  const oldSnapshot = createBenchmarkSnapshot([page([apiModel('old')])], { now: new Date('2026-07-01T00:00:00Z') });
  await writeFile(cachePath, JSON.stringify(oldSnapshot));
  const result = await syncArtificialAnalysis({
    apiKey: 'key',
    cachePath,
    now: new Date('2026-07-20T00:00:00Z'),
    fetchFn: async () => response(page([apiModel('new')])),
    writeSnapshot: async () => { throw new Error('simulated rename failure'); },
  });
  assert.equal(result.fallback, true);
  assert.equal(result.reason, 'cache_write_failed');
  assert.equal(result.snapshot.models[0].id, 'old');
  assert.equal(JSON.parse(await readFile(cachePath, 'utf8')).models[0].id, 'old');
});

test('capability profiles require supported unique aspects, rationales, and weights summing to one', () => {
  const defaults = resolveCapabilityRequirements();
  assert.equal(defaults.implementation.reduce((sum, item) => sum + item.weight, 0), 1);
  assert.throws(() => resolveCapabilityRequirements({ implementation: [
    { aspect: 'coding', weight: 0.8, rationale: 'code' },
  ] }), /sum to 1/i);
  assert.throws(() => resolveCapabilityRequirements({ implementation: [
    { aspect: 'unknown', weight: 1, rationale: 'invalid' },
  ] }), /unsupported/i);
  assert.throws(() => resolveCapabilityRequirements({ implementation: [
    { aspect: 'coding', weight: 1, rationale: '' },
  ] }), /rationale/i);
});

test('benchmark fit uses exact stable ids, weighted percentiles, primary coverage, and class targets', () => {
  const snapshot = createBenchmarkSnapshot([page([
    apiModel('low', { artificial_analysis_coding_index: 10, artificial_analysis_agentic_index: 10, artificial_analysis_intelligence_index: 10 }),
    apiModel('mid', { artificial_analysis_coding_index: 50, artificial_analysis_agentic_index: 50, artificial_analysis_intelligence_index: 50 }),
    apiModel('high', { artificial_analysis_coding_index: 90, artificial_analysis_agentic_index: 90, artificial_analysis_intelligence_index: 90 }),
  ])]);
  const mapped = { external_evidence: { artificial_analysis: { model_id: 'high', identity_confirmed: true } } };
  const fit = benchmarkFitForModel(mapped, snapshot, 'implementation', null, 'Critical');
  assert.equal(fit.status, 'meets');
  assert.equal(fit.fit_percentile, 1);
  assert.equal(fit.model_id, 'high');

  const customTarget = benchmarkFitForModel(mapped, snapshot, 'implementation', null, 'Critical', {
    fitTargets: { Critical: 1 },
  });
  assert.equal(customTarget.target_percentile, 1);
  assert.equal(customTarget.status, 'meets');

  const unmapped = benchmarkFitForModel({}, snapshot, 'implementation', null, 'Standard');
  assert.equal(unmapped.status, 'unknown');
  assert.equal(unmapped.reason, 'model_unmapped');

  const unconfirmed = benchmarkFitForModel({
    external_evidence: { artificial_analysis: { model_id: 'high', identity_confirmed: false } },
  }, snapshot, 'implementation', null, 'Standard');
  assert.equal(unconfirmed.status, 'unknown');
  assert.equal(unconfirmed.reason, 'model_identity_unconfirmed');

  const dynamicAlias = benchmarkFitForModel({
    executor_key: 'claude-code',
    model: 'sonnet',
    external_evidence: { artificial_analysis: { model_id: 'high', identity_confirmed: true } },
  }, snapshot, 'implementation', null, 'Standard');
  assert.equal(dynamicAlias.status, 'unknown');
  assert.equal(dynamicAlias.reason, 'dynamic_route_identity_unconfirmed');

  const missingPrimarySnapshot = createBenchmarkSnapshot([page([
    apiModel('missing', { artificial_analysis_coding_index: null, artificial_analysis_agentic_index: 90, artificial_analysis_intelligence_index: 90 }),
  ])]);
  const missingPrimary = benchmarkFitForModel(
    { external_evidence: { artificial_analysis: { model_id: 'missing', identity_confirmed: true } } },
    missingPrimarySnapshot,
    'implementation',
    null,
    'Tiny',
  );
  assert.equal(missingPrimary.status, 'unknown');
  assert.equal(missingPrimary.reason, 'primary_aspect_missing');
});
