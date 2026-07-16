import { spawn } from 'node:child_process';
import { redactText } from './artifacts.mjs';
import { sleep } from './util.mjs';

export class ProcessExecutionError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = 'ProcessExecutionError';
    Object.assign(this, details);
  }
}

export class TransientProcessError extends ProcessExecutionError {
  constructor(message, details = {}) {
    super(message, details);
    this.name = 'TransientProcessError';
    this.transient = true;
  }
}

const TRANSIENT_CODES = new Set(['EAGAIN', 'EBUSY', 'ECONNRESET', 'ETIMEDOUT']);
const TRANSIENT_EXITS = new Set([69, 75]);

export function isTransientFailure(error) {
  return error?.transient === true || TRANSIENT_CODES.has(error?.code) || TRANSIENT_EXITS.has(error?.exitCode);
}

export class JsonlParser {
  constructor() {
    this.buffer = '';
    this.malformed = [];
  }

  push(chunk) {
    this.buffer += String(chunk);
    const lines = this.buffer.split(/\r?\n/);
    this.buffer = lines.pop() ?? '';
    const events = [];
    for (const line of lines) {
      if (!line.trim()) continue;
      try {
        events.push(JSON.parse(line));
      } catch (error) {
        this.malformed.push({ line: redactText(line), error: error.message });
      }
    }
    return events;
  }

  finish({ parseRemainder = true } = {}) {
    const events = [];
    const remainder = this.buffer;
    if (parseRemainder && remainder.trim()) {
      try {
        events.push(JSON.parse(remainder));
        this.buffer = '';
      } catch (error) {
        this.malformed.push({ line: redactText(remainder), error: error.message, partial: true });
      }
    }
    return { events, malformed: [...this.malformed], remainder: this.buffer };
  }
}

export function parseJsonLines(text, options = {}) {
  const parser = new JsonlParser();
  const events = parser.push(text);
  const final = parser.finish({ parseRemainder: options.parseRemainder ?? true });
  return { events: [...events, ...final.events], malformed: final.malformed, remainder: final.remainder };
}

function assertExecutable(executable, args) {
  if (typeof executable !== 'string' || executable.length === 0 || executable.includes('\0')) {
    throw new Error('Executable must be a non-empty string');
  }
  if (!Array.isArray(args) || args.some((arg) => typeof arg !== 'string' || arg.includes('\0'))) {
    throw new Error('Process arguments must be an array of strings without NUL bytes');
  }
}

async function runOnce(executable, args, options) {
  assertExecutable(executable, args);
  const startedAt = Date.now();
  let child;
  try {
    child = spawn(executable, args, {
      cwd: options.cwd,
      env: options.env,
      shell: false,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      detached: false,
    });
  } catch (error) {
    const ErrorType = TRANSIENT_CODES.has(error.code) ? TransientProcessError : ProcessExecutionError;
    throw new ErrorType(`Unable to start ${executable}: ${error.message}`, { code: error.code, cause: error });
  }

  let stdout = '';
  let stderr = '';
  let timedOut = false;
  let cancelled = false;
  let timeout;
  let forceKill;

  const terminate = (reason) => {
    if (child.exitCode !== null || child.signalCode !== null) return;
    if (reason === 'timeout') timedOut = true;
    if (reason === 'cancel') cancelled = true;
    child.kill('SIGTERM');
    forceKill = setTimeout(() => child.kill('SIGKILL'), options.killGraceMs ?? 1_000);
    forceKill.unref?.();
  };

  const abortListener = () => terminate('cancel');
  if (options.signal?.aborted) abortListener();
  else options.signal?.addEventListener('abort', abortListener, { once: true });
  if (Number.isFinite(options.timeoutMs) && options.timeoutMs > 0) {
    timeout = setTimeout(() => terminate('timeout'), options.timeoutMs);
    timeout.unref?.();
  }

  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    stdout += chunk;
    options.onStdout?.(redactText(chunk));
  });
  child.stderr.on('data', (chunk) => {
    stderr += chunk;
    options.onStderr?.(redactText(chunk));
  });

  let launchError;
  if (options.input !== undefined) child.stdin.end(String(options.input));
  else child.stdin.end();

  const [exitCode, signal] = await new Promise((resolve) => {
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    child.once('error', (error) => {
      launchError = error;
      setImmediate(() => finish([null, null]));
    });
    child.once('close', (code, closeSignal) => finish([code, closeSignal]));
  });
  clearTimeout(timeout);
  clearTimeout(forceKill);
  options.signal?.removeEventListener('abort', abortListener);

  const details = {
    executable,
    args: args.map((argument) => redactText(argument)),
    exitCode,
    signal,
    timedOut,
    cancelled,
    durationMs: Date.now() - startedAt,
    stdout: redactText(stdout),
    stderr: redactText(stderr),
    pid: child.pid,
  };
  if (launchError) {
    const ErrorType = TRANSIENT_CODES.has(launchError.code) ? TransientProcessError : ProcessExecutionError;
    throw new ErrorType(`Unable to run ${executable}: ${launchError.message}`, { ...details, code: launchError.code });
  }
  if (timedOut) throw new TransientProcessError(`${executable} timed out`, { ...details, code: 'ETIMEDOUT' });
  if (cancelled) throw new ProcessExecutionError(`${executable} was cancelled`, { ...details, code: 'ABORT_ERR' });
  if (exitCode !== 0 && !options.allowNonZero) {
    const ErrorType = TRANSIENT_EXITS.has(exitCode) ? TransientProcessError : ProcessExecutionError;
    throw new ErrorType(`${executable} exited with code ${exitCode}`, details);
  }
  return details;
}

export async function runProcess(executable, args = [], options = {}) {
  const retries = Math.max(0, Math.min(Number(options.retries ?? 0), 1));
  let attempt = 0;
  while (true) {
    try {
      return await runOnce(executable, args, options);
    } catch (error) {
      if (attempt >= retries || !isTransientFailure(error) || options.signal?.aborted) throw error;
      attempt += 1;
      options.onRetry?.({ attempt, error: { name: error.name, code: error.code, message: redactText(error.message) } });
      await sleep(Math.min(250 * attempt, 500));
    }
  }
}

export async function* streamJsonLines(readable) {
  const parser = new JsonlParser();
  readable.setEncoding?.('utf8');
  for await (const chunk of readable) {
    for (const event of parser.push(chunk)) yield { type: 'event', event };
  }
  const final = parser.finish();
  for (const event of final.events) yield { type: 'event', event };
  for (const malformed of final.malformed) yield { type: 'malformed', ...malformed };
}
