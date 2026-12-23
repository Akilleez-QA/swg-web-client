import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = fileURLToPath(new URL('../', import.meta.url));
const utf8Fatal = new TextDecoder('utf-8', { fatal: true });

const readUtf8 = (rel) => utf8Fatal.decode(readFileSync(join(repoRoot, rel)));

function walkPublicAssets(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const abs = join(dir, entry.name);
    if (entry.isDirectory()) walkPublicAssets(abs, out);
    else if (/\.(js|mjs|html|css|svg)$/.test(entry.name)) out.push(abs);
  }
  return out;
}

test('public/ assets contain zero unsafe DOM/code sinks or inline HTML handlers', () => {
  const files = walkPublicAssets(join(repoRoot, 'public')).sort();
  assert.ok(files.length > 0);
  const sinkRe = /\b(innerHTML|outerHTML|insertAdjacentHTML|document\.write|document\.writeln|createContextualFragment|DOMParser|srcdoc|eval\s*\(|new\s+Function)\b/;
  const strTimerRe = /\b(setTimeout|setInterval)\s*\(\s*['"`]/;
  const failures = [];
  for (const abs of files) {
    const rel = relative(repoRoot, abs);
    const lines = utf8Fatal.decode(readFileSync(abs)).split(/\r?\n/);
    for (let i = 0; i < lines.length; i += 1) {
      if (sinkRe.test(lines[i])) failures.push(`${rel}:${i + 1}: unsafe sink`);
      if (strTimerRe.test(lines[i])) failures.push(`${rel}:${i + 1}: string timer`);
      if (rel.endsWith('.html')) {
        if (/\bon[a-z]+\s*=/i.test(lines[i])) failures.push(`${rel}:${i + 1}: inline event handler`);
        if (/<script(?![^>]*\bsrc=)[^>]*>/i.test(lines[i])) failures.push(`${rel}:${i + 1}: inline script tag`);
        if (/\bstyle\s*=/i.test(lines[i])) failures.push(`${rel}:${i + 1}: inline style attribute`);
      }
    }
  }
  assert.deepEqual(failures, []);
});

test('package.json scripts exist, pass hygiene, and contain no unexpected shell wrappers', () => {
  const raw = readUtf8('package.json');
  const pkg = JSON.parse(raw);
  assert.equal(typeof pkg.scripts, 'object');
  for (const [name, cmd] of Object.entries(pkg.scripts)) {
    assert.equal(typeof cmd, 'string', `script ${name}`);
    if (cmd.startsWith('node --test ')) {
      assert.match(cmd, /test\/\*\.test\.js$/);
      continue;
    }
    const m = /^node\s+([^\s]+)(?:\s|$)/.exec(cmd);
    if (m) {
      assert.ok(existsSync(join(repoRoot, m[1])), `script ${name} target missing: ${m[1]}`);
    }
  }
});

test('docs/*.md and README.md have zero broken decoded relative links and zero leaked paths/emails/secrets', () => {
  const mdFiles = [
    'README.md',
    ...readdirSync(join(repoRoot, 'docs')).filter((f) => f.endsWith('.md')).sort().map((f) => `docs/${f}`),
  ];
  const leakRes = [
    /\/home\//,
    /\/mnt\//,
    /\/tmp\//,
    /\/Users\//,
    /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/,
    /\bghp_/,
    /\bgithub_pat_/,
    /\bsk-/,
    /\bAKIA/,
  ];
  const failures = [];
  for (const rel of mdFiles) {
    const abs = join(repoRoot, rel);
    const lines = readUtf8(rel).split(/\r?\n/);
    let inFence = false;
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      for (const re of leakRes) {
        if (re.test(line)) failures.push(`${rel}:${i + 1}: matched ${re}`);
      }
      if (/^\s*(`{3,}|~{3,})/.test(line)) { inFence = !inFence; continue; }
      if (inFence) continue;
      const stripped = line.replace(/`[^`]*`/g, '');
      const re = /\[[^\]]*\]\(([^)]+)\)/g;
      let m;
      while ((m = re.exec(stripped)) !== null) {
        const raw = m[1].trim().split(/\s+/)[0];
        if (!raw || raw.startsWith('#') || /^(?:https?:|mailto:|data:)/.test(raw)) continue;
        const decoded = decodeURIComponent(raw.split('#', 1)[0]);
        const target = resolve(dirname(abs), decoded);
        const relOut = relative(repoRoot, target);
        if (relOut.startsWith('..') || isAbsolute(relOut) || !existsSync(target)) {
          failures.push(`${rel}:${i + 1}: broken link ${raw}`);
        }
      }
    }
  }
  assert.deepEqual(failures, []);
});

test('docs counts match lib/native-app.js OWN routes, tools/*.mjs, and flywheel-eval.mjs flags', () => {
  const nativeApp = readUtf8('lib/native-app.js');
  const ownBlock = /const\s+OWN\s*=\s*new\s+Map\(\s*\[([\s\S]*?)\]\s*\)\s*;/.exec(nativeApp);
  assert.ok(ownBlock);
  const ownRoutes = [...ownBlock[1].matchAll(/\[\s*'([^']+)'\s*,\s*\[/g)].map((m) => `/native/${m[1]}`);
  const secDoc = readUtf8('docs/SECURITY-ISOLATION.md');
  assert.ok(secDoc.includes(`reserves ${ownRoutes.length} routes`), `SECURITY-ISOLATION.md OWN count mismatch (expected ${ownRoutes.length})`);
  for (const r of ownRoutes) {
    assert.ok(secDoc.includes(`\`${r}\``), `SECURITY-ISOLATION.md missing OWN route ${r}`);
  }

  const tools = readdirSync(join(repoRoot, 'tools')).filter((f) => f.endsWith('.mjs')).sort();
  const cliRef = readUtf8('docs/TOOLS-CLI-REFERENCE.md');
  assert.ok(cliRef.includes(`all ${tools.length} scripts`), `TOOLS-CLI-REFERENCE.md tool count mismatch (expected ${tools.length})`);
  for (const t of tools) {
    assert.ok(cliRef.includes(`\`tools/${t}\``), `TOOLS-CLI-REFERENCE.md missing tools/${t}`);
  }
  assert.match(cliRef, /--test-concurrency=12/);

  const archDoc = readUtf8('docs/ARCHITECTURE-64BIT.md');
  assert.doesNotMatch(archDoc, /Run all `304`/);

  const tbDoc = readUtf8('docs/TESTING-AND-BENCH.md');
  assert.match(tbDoc, /--test-concurrency=12/);
  assert.doesNotMatch(tbDoc, /\b312\b|\ball 304\b/);
});
