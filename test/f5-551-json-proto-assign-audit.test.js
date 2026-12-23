import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';


const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));

test('tools/native-bench.mjs guards JSON.parse responses against non-object/array payloads', () => {
  const source = readFileSync(join(REPO_ROOT, 'tools/native-bench.mjs'), 'utf8');
  assert.match(source, /!parsed \|\| typeof parsed !== 'object' \|\| Array\.isArray\(parsed\) \|\| parsed\.ready !== true/);
  assert.match(source, /!parsed \|\| typeof parsed !== 'object' \|\| Array\.isArray\(parsed\) \|\| typeof parsed\.activeSessions !== 'number'/);
  assert.match(source, /!manifest \|\| typeof manifest !== 'object' \|\| Array\.isArray\(manifest\) \|\| !Array\.isArray\(manifest\.files\)/);
});
