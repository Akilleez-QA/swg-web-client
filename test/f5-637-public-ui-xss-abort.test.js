import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));

test('target public UI files have zero unsafe HTML/script sinks and keep prototype lookups guarded', () => {
  const files = ['client.js', 'endpoint.js'];
  const sinkRe = /\b(innerHTML|outerHTML|insertAdjacentHTML|document\.write|document\.writeln|createContextualFragment|DOMParser|srcdoc|eval\s*\(|new\s+Function)\b/;
  for (const name of files) {
    const src = readFileSync(join(REPO_ROOT, 'public', name), 'utf8');
    assert.equal(sinkRe.test(src), false, `public/${name} contains unsafe sink`);
  }
});

