import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { compareVersions } from './catalog.mjs';
import { parseJsonLines, runProcess } from './process.mjs';
import { redactSecrets, redactText } from './artifacts.mjs';

const SAFE_PLACEHOLDERS = new Set(['prompt_file', 'task_file', 'result_file', 'schema_file', 'worktree', 'session_id', 'model']);
const UNSAFE_TEMPLATE = /[;&|<>`\r\n]|\$\(|\$\{/;

function keyOf(executor) {
  return executor.executor_key ?? executor.key ?? executor.id ?? executor.name ?? executor.type;
}

function extractVersion(output) {
  return String(output).match(/\d+(?:\.\d+){1,3}(?:[-+][0-9A-Za-z.-]+)?/)?.[0] ?? null;
}

export function rejectUnsafeGenericConfig(config) {
  if (!config || typeof config !== 'object') throw new Error('Generic executor configuration is required');
  if (typeof config.command !== 'string' || !config.command || /[\0\r\n;&|<>`$]/.test(config.command)) {
    throw new Error('Generic executable must be a non-empty string without control characters');
  }
  if (!path.isAbsolute(config.command)) throw new Error('Generic executable must be an absolute path');
  if (!Array.isArray(config.args ?? [])) throw new Error('Generic args must be an array');
  if (!['text', 'json', 'jsonl'].includes(config.output_format ?? 'text')) {
    throw new Error('Generic output_format must be text, json, or jsonl');
  }
  for (const argument of config.args ?? []) {
    if (typeof argument !== 'string' || argument.includes('\0')) throw new Error('Generic arguments must be strings without NUL bytes');
    if (UNSAFE_TEMPLATE.test(argument)) throw new Error(`Unsafe generic argument template: ${redactText(argument)}`);
    for (const match of argument.matchAll(/\{([^{}]+)\}/g)) {
      if (!SAFE_PLACEHOLDERS.has(match[1])) throw new Error(`Unsupported generic placeholder: ${match[1]}`);
    }
    if (argument.replace(/\{[^{}]+\}/g, '').match(/[{}]/)) throw new Error('Malformed generic placeholder');
  }
  return true;
}

export function substituteGenericArgs(templates, values) {
  return templates.map((template) => template.replace(/\{([^{}]+)\}/g, (_whole, key) => String(values[key] ?? '')));
}

function usageFromEvents(events) {
  const usage = {};
  const visit = (value) => {
    if (!value || typeof value !== 'object') return;
    for (const [key, item] of Object.entries(value)) {
      if (['input_tokens', 'inputTokens'].includes(key) && Number.isFinite(Number(item))) usage.input_tokens = Number(item);
      else if (['output_tokens', 'outputTokens'].includes(key) && Number.isFinite(Number(item))) usage.output_tokens = Number(item);
      else if (['cached_input_tokens', 'cache_read_input_tokens', 'cachedInputTokens'].includes(key) && Number.isFinite(Number(item))) usage.cached_input_tokens = Number(item);
      else if (['cost', 'total_cost_usd', 'cost_usd'].includes(key) && Number.isFinite(Number(item))) usage.cost = Number(item);
      else if (typeof item === 'object') visit(item);
    }
  };
  for (const event of events) visit(event);
  return Object.keys(usage).length ? usage : null;
}

function resultFromEvents(events, fallbackText = '') {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index];
    const candidate = event.result ?? event.output ?? event.message?.content ?? event.content;
    if (candidate !== undefined) return redactSecrets(candidate);
  }
  return fallbackText ? redactText(fallbackText) : null;
}

export class BaseAdapter {
  constructor(config) {
    this.config = config;
    this.key = keyOf(config);
    this.command = config.command;
    this.active = new Map();
  }

  async probe() {
    if (this.config.availability === 'disabled') {
      return { executor_key: this.key, available: false, eligible: false, reason: 'disabled' };
    }
    const versionArgs = this.config.version_args ?? this.config.probe?.version_args ?? ['--version'];
    try {
      const result = await runProcess(this.command, versionArgs, { timeoutMs: 5_000 });
      const version = extractVersion(`${result.stdout}\n${result.stderr}`);
      const minimum = this.config.minimum_version ?? this.config.min_version;
      const versionEligible = !minimum || (version && compareVersions(version, minimum) >= 0);
      const manual = this.config.availability === 'manual';
      const authentication = await this.probeAuthentication();
      return {
        executor_key: this.key,
        adapter: this.config.adapter ?? this.config.type,
        command: this.command,
        available: true,
        version,
        authentication,
        minimum_version: minimum ?? null,
        eligible: Boolean(versionEligible && !manual && ['confirmed', 'not_required'].includes(authentication)),
        reason: manual
          ? 'manual_configuration_required'
          : !versionEligible
            ? 'minimum_version_not_met'
            : !['confirmed', 'not_required'].includes(authentication)
              ? 'authentication_unconfirmed'
              : null,
      };
    } catch (error) {
      return {
        executor_key: this.key,
        adapter: this.config.adapter ?? this.config.type,
        command: this.command,
        available: false,
        eligible: false,
        version: null,
        authentication: 'unverified',
        reason: error.code === 'ENOENT' ? 'not_installed' : 'probe_failed',
        error: redactText(error.message),
      };
    }
  }

  async probeAuthentication() {
    const type = String(this.config.adapter ?? this.config.type ?? this.key).toLowerCase();
    const strategy = this.config.probe?.auth_strategy;
    if (type === 'generic') return 'not_required';
    if (this.config.auth_not_required === true || strategy === 'none' || strategy === 'not-required') return 'not_required';
    let args = this.config.probe?.auth_args;
    if (!args && type === 'codex') args = ['login', 'status'];
    if (!args && ['claude', 'claude-code', 'claudecode'].includes(type)) args = ['auth', 'status', '--json'];
    if (!Array.isArray(args) || args.length === 0) return 'unconfirmed';
    try {
      const result = await runProcess(this.command, args, { timeoutMs: 5_000 });
      if (type === 'codex') return /logged in/i.test(`${result.stdout}\n${result.stderr}`) ? 'confirmed' : 'unconfirmed';
      if (['claude', 'claude-code', 'claudecode'].includes(type)) {
        try { return JSON.parse(result.stdout).loggedIn === true ? 'confirmed' : 'unconfirmed'; }
        catch { return 'unconfirmed'; }
      }
      return result.exitCode === 0 ? 'confirmed' : 'unconfirmed';
    } catch {
      return 'unconfirmed';
    }
  }

  buildCommand() {
    throw new Error('buildCommand must be implemented');
  }

  async start(request) {
    const sessionId = request.sessionId ?? randomUUID();
    const controller = new AbortController();
    const forwardAbort = () => controller.abort();
    if (request.signal?.aborted) forwardAbort();
    else request.signal?.addEventListener('abort', forwardAbort, { once: true });
    this.active.set(sessionId, controller);
    const command = this.buildCommand(request);
    try {
      const processResult = await runProcess(command.executable, command.args, {
        cwd: request.cwd,
        input: command.input,
        timeoutMs: request.timeoutMs,
        retries: request.retries ?? 0,
        signal: controller.signal,
        onRetry: request.onRetry,
      });
      const parsed = command.format === 'jsonl'
        ? parseJsonLines(processResult.stdout)
        : command.format === 'json'
          ? (() => {
              try { return { events: [JSON.parse(processResult.stdout)], malformed: [], remainder: '' }; }
              catch (error) { return { events: [], malformed: [{ line: processResult.stdout, error: error.message }], remainder: '' }; }
            })()
          : { events: [{ type: 'text', text: processResult.stdout }], malformed: [], remainder: '' };
      return {
        sessionId,
        executor: this.key,
        process: processResult,
        events: parsed.events,
        malformed: parsed.malformed,
        usage: usageFromEvents(parsed.events),
        result: resultFromEvents(parsed.events, processResult.stdout),
      };
    } finally {
      this.active.delete(sessionId);
      request.signal?.removeEventListener('abort', forwardAbort);
    }
  }

  async *streamEvents(execution) {
    for (const event of execution.events ?? []) yield event;
    for (const malformed of execution.malformed ?? []) yield { type: 'malformed', ...malformed };
  }

  cancel(sessionId) {
    const controller = this.active.get(sessionId);
    if (!controller) return false;
    controller.abort();
    return true;
  }

  resume(request) {
    if (!request.sessionId && !request.resumeSession) throw new Error('resume requires a session id');
    return this.start({ ...request, resumeSession: request.resumeSession ?? request.sessionId });
  }

  collectUsage(execution) {
    return execution.usage ?? usageFromEvents(execution.events ?? []);
  }

  collectResult(execution) {
    return execution.result ?? resultFromEvents(execution.events ?? [], execution.process?.stdout);
  }
}

export class CodexAdapter extends BaseAdapter {
  buildCommand(request) {
    const args = ['exec'];
    args.push('--json');
    if (request.outputSchemaPath) args.push('--output-schema', request.outputSchemaPath);
    if (request.model) args.push('--model', request.model);
    if (request.effort) args.push('--config', `model_reasoning_effort=${JSON.stringify(request.effort)}`);
    if (request.profile) args.push('--profile', request.profile);
    if (request.sandbox) args.push('--sandbox', request.sandbox);
    if (request.cwd) args.push('--cd', request.cwd);
    if (request.resumeSession) args.push('resume', request.resumeSession, request.prompt ?? '');
    else args.push(request.prompt ?? '');
    return { executable: this.command, args, format: 'jsonl' };
  }
}

export class ClaudeAdapter extends BaseAdapter {
  buildCommand(request) {
    const args = ['-p', request.prompt ?? '', '--output-format', 'stream-json', '--verbose'];
    if (request.outputSchema) args.push('--json-schema', typeof request.outputSchema === 'string' ? request.outputSchema : JSON.stringify(request.outputSchema));
    if (request.model) args.push('--model', request.model);
    if (request.effort) args.push('--effort', request.effort);
    if (request.permissionMode) args.push('--permission-mode', request.permissionMode);
    if (request.resumeSession) args.push('--resume', request.resumeSession);
    if (request.profile) args.push('--settings', request.profile);
    return { executable: this.command, args, format: 'jsonl' };
  }
}

export class QoderAdapter extends BaseAdapter {
  buildCommand(request) {
    const args = ['-p', request.prompt ?? '', '--output-format=stream-json'];
    if (request.model) args.push('--model', request.model);
    if (request.tier) args.push('--model', request.tier);
    if (request.permissionMode) args.push('--permission-mode', request.permissionMode);
    if (request.resumeSession) args.push('--resume', request.resumeSession);
    if (request.worktree) args.push('--worktree', request.worktree);
    return { executable: this.command, args, format: 'jsonl' };
  }
}

export class GenericAdapter extends BaseAdapter {
  constructor(config) {
    rejectUnsafeGenericConfig(config);
    super(config);
  }

  buildCommand(request) {
    rejectUnsafeGenericConfig(this.config);
    const args = substituteGenericArgs(this.config.args ?? [], {
      prompt_file: request.promptFile,
      model: request.model,
      task_file: request.taskFile,
      result_file: request.resultFile,
      schema_file: request.outputSchemaPath,
      worktree: request.cwd,
      session_id: request.resumeSession ?? request.sessionId,
    });
    return {
      executable: this.command,
      args,
      input: this.config.stdin ? request.prompt ?? '' : undefined,
      format: this.config.output_format ?? 'text',
    };
  }
}

class UnconfiguredGenericAdapter extends BaseAdapter {
  async probe() {
    return {
      executor_key: this.key,
      adapter: 'generic',
      command: null,
      available: false,
      eligible: false,
      version: null,
      reason: 'manual_configuration_required',
    };
  }

  buildCommand() {
    throw new Error('Generic executor is not configured');
  }
}

export function createAdapter(config) {
  const type = String(config.adapter ?? config.type ?? keyOf(config)).toLowerCase();
  if (type === 'codex') return new CodexAdapter(config);
  if (['claude', 'claude-code', 'claudecode'].includes(type)) return new ClaudeAdapter(config);
  if (['qoder', 'qodercli'].includes(type)) return new QoderAdapter(config);
  if (type === 'generic') {
    if (!config.command && ['manual', 'disabled'].includes(config.availability)) return new UnconfiguredGenericAdapter(config);
    return new GenericAdapter(config);
  }
  throw new Error(`Unsupported executor adapter: ${type}`);
}

export function createAdapters(catalog) {
  return new Map((catalog.executors ?? []).map((config) => {
    const adapter = createAdapter(config);
    return [adapter.key, adapter];
  }));
}

export async function probeAdapters(adapters) {
  const entries = adapters instanceof Map ? [...adapters.values()] : adapters;
  return Promise.all(entries.map((adapter) => adapter.probe()));
}
