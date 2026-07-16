import { createHash, randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';

export function canonicalize(value) {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalize(item)).join(',')}]`;
  }
  const entries = Object.entries(value)
    .filter(([, item]) => item !== undefined)
    .sort(([left], [right]) => left.localeCompare(right));
  return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonicalize(item)}`).join(',')}}`;
}

export function sha256(value) {
  const input = typeof value === 'string' ? value : canonicalize(value);
  return createHash('sha256').update(input).digest('hex');
}

export async function readJson(filePath) {
  return JSON.parse(await readFile(filePath, 'utf8'));
}

export async function writeJsonAtomic(filePath, value) {
  await mkdir(path.dirname(filePath), { recursive: true });
  const temporary = `${filePath}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  await rename(temporary, filePath);
}

export async function appendJsonLine(filePath, value) {
  await mkdir(path.dirname(filePath), { recursive: true });
  const { appendFile } = await import('node:fs/promises');
  await appendFile(filePath, `${JSON.stringify(value)}\n`, { mode: 0o600 });
}

export function makeRunId(now = new Date()) {
  const stamp = now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
  return `${stamp}-${randomBytes(4).toString('hex')}`;
}

export function assertSafeId(value, label = 'identifier') {
  if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(value)) {
    throw new Error(`Invalid ${label}: use letters, numbers, dot, underscore, or hyphen`);
  }
  return value;
}

export function resolveInside(root, ...segments) {
  const resolvedRoot = path.resolve(root);
  const resolved = path.resolve(resolvedRoot, ...segments);
  if (resolved !== resolvedRoot && !resolved.startsWith(`${resolvedRoot}${path.sep}`)) {
    throw new Error(`Path escapes root: ${segments.join('/')}`);
  }
  return resolved;
}

export function asArray(value) {
  if (value === undefined || value === null) return [];
  return Array.isArray(value) ? value : [value];
}

export function parseCliArgs(argv) {
  const positionals = [];
  const flags = {};
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === '--') {
      positionals.push(...argv.slice(index + 1));
      break;
    }
    if (!token.startsWith('--')) {
      positionals.push(token);
      continue;
    }
    const equal = token.indexOf('=');
    if (equal !== -1) {
      flags[token.slice(2, equal)] = token.slice(equal + 1);
      continue;
    }
    const name = token.slice(2);
    const next = argv[index + 1];
    if (next !== undefined && !next.startsWith('--')) {
      flags[name] = next;
      index += 1;
    } else {
      flags[name] = true;
    }
  }
  return { positionals, flags };
}

export function requireFlag(flags, name) {
  if (typeof flags[name] !== 'string' || flags[name].length === 0) {
    throw new Error(`Missing required option --${name}`);
  }
  return flags[name];
}

export function parseNumber(value, fallback = null) {
  if (value === null || value === undefined || value === '') return fallback;
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

export function sleep(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

export function normalizePathList(paths) {
  return asArray(paths).map((entry) => {
    if (typeof entry !== 'string' || entry.length === 0 || path.isAbsolute(entry)) {
      throw new Error('Task paths must be non-empty repository-relative paths');
    }
    const normalized = path.posix.normalize(entry.replaceAll('\\', '/'));
    if (normalized === '..' || normalized.startsWith('../')) {
      throw new Error(`Task path escapes repository: ${entry}`);
    }
    const cleaned = normalized.replace(/^\.\//, '');
    if (cleaned === '.git' || cleaned.startsWith('.git/') || cleaned === '.agent-routing' || cleaned.startsWith('.agent-routing/')) {
      throw new Error(`Task path is reserved: ${entry}`);
    }
    return cleaned;
  });
}

export function pathsOverlap(leftPaths, rightPaths) {
  const left = normalizePathList(leftPaths);
  const right = normalizePathList(rightPaths);
  if (left.length === 0 || right.length === 0) return true;
  if (left.includes('.') || right.includes('.')) return true;
  const scope = (entry) => entry.endsWith('/**') ? entry.slice(0, -3) : entry;
  return left.some((leftEntry) => right.some((rightEntry) => {
    const a = scope(leftEntry);
    const b = scope(rightEntry);
    return a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`);
  }));
}

export function pathAllowed(filePath, allowedPaths) {
  const normalizedFile = normalizePathList([filePath])[0];
  const allowed = normalizePathList(allowedPaths);
  if (!allowed.length) return false;
  return allowed.some((entry) => {
    if (entry === '.') return true;
    const prefix = entry.endsWith('/**') ? entry.slice(0, -3) : entry;
    return normalizedFile === prefix || normalizedFile.startsWith(`${prefix}/`);
  });
}
