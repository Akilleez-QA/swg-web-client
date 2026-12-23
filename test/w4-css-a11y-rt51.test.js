import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const READ = rel => readFileSync(new URL('../' + rel, import.meta.url), 'utf8');

test('style.css stops spinner animation under prefers-reduced-motion', () => {
  const css = READ('public/style.css');
  assert.match(
    css,
    /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{[\s\S]*?#client-files\[aria-busy="true"\]\s+\.folder-heading::before\s*\{\s*animation:\s*none\s*;?\s*\}/,
  );
});

test('native/index.html labels #canvas without breaking native.css flex layout contract', () => {
  const html = READ('public/native/index.html');
  const css = READ('public/native/native.css');

  assert.match(html, /<canvas\s+id="canvas"[^>]*\baria-label="SWG native game view"/);
  // native.css keeps body as a column flex container with #stage at 100vh and #status flex:none;
  // wrapping in a block <main> without editing native.css would clip #status offscreen.
  assert.doesNotMatch(html, /<main\b/i);
  assert.match(css, /#stage\s*\{[^}]*\bheight:\s*100vh;/);
});

test('edited CSS stylesheets keep balanced braces', () => {
  for (const rel of ['public/style.css', 'public/native/native.css']) {
    const css = READ(rel);
    assert.equal((css.match(/\{/g) || []).length, (css.match(/\}/g) || []).length, `${rel} unbalanced braces`);
  }
});
