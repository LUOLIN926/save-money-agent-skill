import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const editorPath = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../../assets/model-catalog-editor.html',
);

async function editorSource() {
  return readFile(editorPath, 'utf8');
}

test('static editor exposes local snapshot mapping and role/class fit without browser API access', async () => {
  const html = await editorSource();
  assert.match(html, /id="benchmarkFileInput"[^>]*type="file"/i);
  assert.match(html, /id="benchmarkRole"/);
  assert.match(html, /id="benchmarkDifficulty"/);
  assert.match(html, /Selected fit/);
  assert.match(html, /Data source: Artificial Analysis/);
  assert.match(html, /dynamic alias\/tier · unmapped/);
  assert.doesNotMatch(html, /\bfetch\s*\(|\bXMLHttpRequest\b|\bWebSocket\s*\(/);
});

test('static editor has no credential controls and tolerates unavailable browser storage', async () => {
  const html = await editorSource();
  const credentialControl = /<(?:input|textarea|select)\b[^>]*(?:id|name|placeholder)=["'][^"']*(?:api[_ -]?key|secret|credential|authorization)[^"']*["']/i;
  assert.doesNotMatch(html, credentialControl);
  assert.match(html, /try \{ localStorage\.setItem/);
  assert.match(html, /try \{\s*const draft = localStorage\.getItem/);
  assert.match(html, /function migrateV1\(/);
  assert.match(html, /version: "2\.1"/);
  assert.match(html, /function buildMarkdown\(/);
});
