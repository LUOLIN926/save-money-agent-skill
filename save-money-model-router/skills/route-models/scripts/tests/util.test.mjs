import assert from 'node:assert/strict';
import test from 'node:test';

import { normalizePathList, pathAllowed, pathsOverlap } from '../lib/util.mjs';

test('path contracts treat repository root as overlapping and reject reserved scopes', () => {
  assert.equal(pathsOverlap(['.'], ['src']), true);
  assert.equal(pathsOverlap(['src/**'], ['src/lib']), true);
  assert.equal(pathAllowed('src/lib/file.mjs', ['src/**']), true);
  assert.equal(pathAllowed('README.md', ['src/**']), false);
  assert.throws(() => normalizePathList(['../outside']), /escapes repository/i);
  assert.throws(() => normalizePathList(['.git/config']), /reserved/i);
  assert.throws(() => normalizePathList(['.agent-routing/runs']), /reserved/i);
});
