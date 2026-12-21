import test from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  formatMarkdownSummary,
  scanDocs,
  summarizeRepo,
} from '../tools/native-repo-summary.mjs';
import { scanNodeOnlyUsage } from '../tools/native-modules-check.mjs';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));
const TEST_DIR = join(REPO_ROOT, 'test');

function makeTempDir(t, prefix = 'f5-542-') {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function writeRel(root, relPath, content) {
  const full = join(root, relPath);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, content, 'utf8');
  return full;
}

function makeMinimalValidRepo(t) {
  const dir = makeTempDir(t, 'f5-542-repo-');
  writeRel(dir, 'README.md', '# Root\n');
  writeRel(dir, 'docs/index.md', '# Docs\n[root](../README.md)\n');
  writeRel(dir, 'public/native/alpha.mjs', 'export const a = 1;\n');
  writeRel(
    dir,
    'lib/native-app.js',
    "const OWN = new Map([['native-alpha.mjs', ['native/alpha.mjs', 'text/javascript']]]);\n",
  );
  writeRel(
    dir,
    'native/platform/engine/client/library/clientAudio/src/win32/GameAudio.h',
    'int ok = 1;\n',
  );
  writeRel(
    dir,
    'native/replacement/clientAudio/src/engine/client/library/clientAudio/src/win32/GameAudio.h',
    'int ok = 1;\n',
  );
  return dir;
}

test('docs/TEST-COVERAGE-MAP.md internal counts, suite paths, and Wave 5 coverage stay consistent', () => {
  const mapText = readFileSync(join(REPO_ROOT, 'docs/TEST-COVERAGE-MAP.md'), 'utf8');
  const lines = mapText.split('\n');

  const actualTests = new Set(
    readdirSync(TEST_DIR).filter((name) => name.endsWith('.test.js')),
  );

  // Extract Area Summary counts and Total row.
  const areaRows = [];
  let totalRow = null;
  for (const line of lines) {
    const areaMatch = /^\|\s*\[([^\]]+)\]\([^)]+\)\s*\|\s*(\d+)\s*\|/.exec(line);
    if (areaMatch) {
      areaRows.push({ label: areaMatch[1], count: Number(areaMatch[2]) });
      continue;
    }
    const totMatch = /^\|\s*\*\*Total\*\*\s*\|\s*\*\*(\d+)\*\*/.exec(line);
    if (totMatch) {
      totalRow = Number(totMatch[1]);
    }
  }
  assert.ok(areaRows.length >= 10, 'Expected Area Summary rows');
  assert.ok(Number.isInteger(totalRow), 'Expected Total row');
  const areaSum = areaRows.reduce((sum, row) => sum + row.count, 0);
  assert.equal(areaSum, totalRow, 'Area Summary counts must sum to Total row');

  const introMatch = /organizes all \*\*(\d+)\*\* `test\/\*\.test\.js` suites/.exec(mapText);
  assert.ok(introMatch, 'Expected suite total in intro sentence');
  assert.equal(Number(introMatch[1]), totalRow, 'Intro total must match Total row');

  // Verify each H2 section claimed count matches its listed suites and Area Summary row.
  const areaMap = new Map(areaRows.map((row) => [row.label, row.count]));
  let cur = null;
  let curH3 = null;
  const seen = new Map();
  for (const line of lines) {
    const h2 = /^## (.+)$/.exec(line);
    if (h2) {
      if (cur && cur.claimed !== null) {
        assert.equal(cur.suites.length, cur.claimed, `H2 "${cur.title}" suite count mismatch`);
        assert.equal(areaMap.get(cur.title), cur.claimed, `Area Summary mismatch for "${cur.title}"`);
      }
      cur = { title: h2[1], claimed: null, suites: [] };
      curH3 = null;
      continue;
    }
    if (!cur || cur.title === 'Area Summary' || cur.title === 'Adding a New Suite') continue;
    const h3 = /^### (.+?) \((\d+)\)$/.exec(line);
    if (h3) {
      if (curH3) {
        assert.equal(curH3.suites.length, curH3.claimed, `H3 "${curH3.title}" suite count mismatch`);
      }
      curH3 = { title: h3[1], claimed: Number(h3[2]), suites: [] };
      continue;
    }
    const claimedMatch = /\(\*\*(\d+)\*\*\s+suites?\)/.exec(line);
    if (claimedMatch) cur.claimed = Number(claimedMatch[1]);
    for (const m of line.matchAll(/`test\/([^`]+\.test\.js)`/g)) {
      const name = m[1];
      cur.suites.push(name);
      if (curH3) curH3.suites.push(name);
      seen.set(name, (seen.get(name) ?? 0) + 1);
    }
  }
  if (cur && cur.claimed !== null) {
    assert.equal(cur.suites.length, cur.claimed, `H2 "${cur.title}" suite count mismatch`);
    assert.equal(areaMap.get(cur.title), cur.claimed, `Area Summary mismatch for "${cur.title}"`);
  }
  if (curH3) {
    assert.equal(curH3.suites.length, curH3.claimed, `H3 "${curH3.title}" suite count mismatch`);
  }

  assert.equal(seen.size, totalRow, 'Unique listed suites must match Total row');
  const duplicates = [...seen.entries()].filter(([, count]) => count > 1);
  assert.deepEqual(duplicates, [], `Duplicate suites in TEST-COVERAGE-MAP.md: ${JSON.stringify(duplicates)}`);

  const phantom = [...seen.keys()].filter((name) => !actualTests.has(name));
  assert.deepEqual(phantom, [], `Missing suites referenced by TEST-COVERAGE-MAP.md: ${JSON.stringify(phantom)}`);

  for (const required of [
    'f5-503-browser-server-assets-residual.test.js',
    'f5-504-parity-remaining-deep-fuzz.test.js',
    'f5-506-lib-core-residual-fuzz.test.js',
    'f5-509-native-runtime-state-fuzz.test.js',
    'f5-514-public-pkg-docs-audit.test.js',
    'f5-516-parity-snapshot-immutability.test.js',
    'f5-517-parity-final4-deep-fuzz.test.js',
    'f5-519-native-csp-fetch-warnings.test.js',
    'f5-521-parity-rules-ui-codecs-residual.test.js',
    'f5-528-native-stock-and-visual-tools.test.js',
    'f5-530-archive-regex-consistency.test.js',
  ]) {
    assert.ok(seen.has(required), `Expected Wave 5 suite in TEST-COVERAGE-MAP.md: ${required}`);
  }

  // Companion docs must not fall behind the TEST-COVERAGE-MAP.md total.
  const arch = readFileSync(join(REPO_ROOT, 'docs/ARCHITECTURE-64BIT.md'), 'utf8');
  assert.match(arch, new RegExp(`Run all \`${totalRow}\` unit and integration test suites`));
  const bench = readFileSync(join(REPO_ROOT, 'docs/TESTING-AND-BENCH.md'), 'utf8');
  assert.match(bench, new RegExp(`Run all ${totalRow} repository unit and integration test suites`));
  assert.match(bench, new RegExp(`The ${totalRow} \`test/\\*\\.test\\.js\` files`));
  assert.match(bench, new RegExp(`executes all ${totalRow} \`test/\\*\\.test\\.js\` files`));
  const fw = readFileSync(join(REPO_ROOT, 'docs/WASM64-FLYWHEEL.md'), 'utf8');
  assert.match(fw, new RegExp(`full ${totalRow}-suite command index`));
});

test('all test/f5-*.test.js suites obey hygiene invariants (no Math.random, tmpdir scans, fixed ports, host paths, or stacked fetch mocks)', () => {
  const f5Files = readdirSync(TEST_DIR)
    .filter((name) => name.startsWith('f5-') && name.endsWith('.test.js'))
    .sort();
  assert.ok(f5Files.length >= 31, `Expected >= 31 f5-*.test.js suites, got ${f5Files.length}`);

  const hostPathRe = new RegExp(`(?:${'/ho' + 'me/'}|${'/mn' + 't/'}|${'/Us' + 'ers/'})[A-Za-z0-9_-]+`, 'i');
  const credRe = new RegExp(
    `\\b(?:${'gh' + 'p_'}|${'github_' + 'pat_'}|${'s' + 'k-'}[A-Za-z0-9]{16,}|${'AK' + 'IA'}[0-9A-Z]{16}|BEGIN [A-Z ]*PRIVATE KEY)`,
  );
  const emailRe = /\b[A-Za-z0-9._%+-]+@([A-Za-z0-9.-]+\.[A-Za-z]{2,})\b/g;

  for (const name of f5Files) {
    if (name === 'f5-542-test-coverage-invariants.test.js') continue;
    const src = readFileSync(join(TEST_DIR, name), 'utf8');
    assert.equal(/\bMath\.random\s*\(/.test(src), false, `${name} uses Math.random()`);
    assert.equal(/readdir(?:Sync)?\s*\([^)]*tmpdir/i.test(src), false, `${name} scans global tmpdir()`);
    assert.equal(hostPathRe.test(src), false, `${name} contains host path`);
    assert.equal(credRe.test(src), false, `${name} contains credential prefix`);

    for (const m of src.matchAll(emailRe)) {
      const domain = m[1].toLowerCase();
      assert.ok(
        domain === 'example.invalid' || domain === 'example.test' || domain === 'example.org' || domain === 'example.com',
        `${name} contains non-placeholder email domain: ${domain}`,
      );
    }

    for (const m of src.matchAll(/\.listen\s*\(\s*([^,)\n]+)/g)) {
      assert.match(m[1].trim(), /^0\b/, `${name} binds non-ephemeral port: ${m[0]}`);
    }

    if (/\bmkdtemp(?:Sync)?\s*\(/.test(src)) {
      assert.ok(
        /\bt\.after\s*\(|\bfinally\s*\{/.test(src) && /\brmSync\s*\(|\brm\s*\(/.test(src),
        `${name} calls mkdtemp without cleanup`,
      );
    }

    // Detect multiple t.mock.method(globalThis, 'fetch', ...) calls inside the same test without restore().
    const testBlocks = src.split(/\ntest\s*\(/).slice(1);
    for (const block of testBlocks) {
      const fetchMocks = [...block.matchAll(/t\.mock\.method\(\s*globalThis\s*,\s*['"]fetch['"]/g)].length;
      if (fetchMocks > 1) {
        const restores = [...block.matchAll(/\.mock\.restore\s*\(\s*\)/g)].length;
        assert.ok(
          restores >= fetchMocks,
          `${name} stacks ${fetchMocks} globalThis.fetch mocks with only ${restores} restore() calls`,
        );
      }
    }
  }
});

test('tools/native-repo-summary.mjs handles inline triple backticks, nested brackets, balanced/angle parens, linear worst-case time, and OWN checkOk', (t) => {
  const dir = makeMinimalValidRepo(t);
  writeRel(
    dir,
    'docs/edges.md',
    [
      '```triple``` inline code span must not swallow the rest of the file.',
      '[missing-after-triple](missing-after.md)',
      '[label [badge]](missing-nested.md)',
      '[outer [inner](missing-inner.md)](missing-outer.md)',
      '[parens](missing_(1).md)',
      '[angle](<missing)angle.md>)',
      '```md',
      '[fenced-ignored](must-ignore.md)',
      '```',
    ].join('\n'),
  );

  const docs = scanDocs(dir);
  assert.deepEqual(
    docs.brokenLinks.map((b) => [b.line, b.target, b.reason]),
    [
      [2, 'missing-after.md', 'missing-target'],
      [3, 'missing-nested.md', 'missing-target'],
      [4, 'missing-inner.md', 'missing-target'],
      [4, 'missing-outer.md', 'missing-target'],
      [5, 'missing_(1).md', 'missing-target'],
      [6, 'missing)angle.md', 'missing-target'],
    ],
  );

  // Linear-time behavior on adversarial unclosed angle/paren/bracket patterns.
  const stressDir = makeTempDir(t, 'f5-542-stress-');
  writeRel(
    stressDir,
    'docs/stress.md',
    [
      `${'['.repeat(60_000)}x`,
      `${'[a]('.repeat(30_000)}x`,
      `${'[a](<'.repeat(30_000)}>`,
      `${'[a](<'.repeat(30_000)}> ${'x'.repeat(30_000)})`,
    ].join('\n'),
  );
  const t0 = performance.now();
  scanDocs(stressDir);
  const elapsedMs = performance.now() - t0;
  assert.ok(elapsedMs < 500, `scanDocs took ${elapsedMs.toFixed(1)} ms on adversarial markdown`);

  // Missing OWN target must fail checkOk and Markdown status instead of reporting "ok".
  const okSummary = summarizeRepo(dir);
  assert.equal(okSummary.checkOk, false, 'broken doc link must fail checkOk');

  rmSync(join(dir, 'docs/edges.md'));
  assert.equal(summarizeRepo(dir).checkOk, true);

  rmSync(join(dir, 'public/native/alpha.mjs'));
  const missingOwn = summarizeRepo(dir);
  assert.equal(missingOwn.checkOk, false, 'missing OWN target must fail checkOk');
  assert.deepEqual(missingOwn.ownRoutes.missingTargets, ['native-alpha.mjs']);
  assert.match(formatMarkdownSummary(missingOwn), /\| `lib\/native-app\.js` `OWN` routes \| 1 \| fail \(1 missing\) \|/);

  rmSync(join(dir, 'lib/native-app.js'));
  const noOwn = summarizeRepo(dir);
  assert.equal(noOwn.checkOk, false, 'missing lib/native-app.js must fail checkOk');
  assert.match(formatMarkdownSummary(noOwn), /\| `lib\/native-app\.js` `OWN` routes \| 0 \| missing \|/);
});

test('tools/native-modules-check.mjs scanNodeOnlyUsage handles regex literals containing quotes, slashes, and comment tokens', () => {
  const dirty = [
    "const r1 = /'/; export const a = process.env.X;",
    'const r2 = /["\']/g; export const b = Buffer.from("y");',
    "const r3 = /a\\/[/]'b/; export const c = require('fs');",
    "return /*c*/ /'/; import('node:path');",
    'const ratio = 10 / 2 / 5; const quote = "\'"; export const d = process.cwd();',
  ].join('\n');

  const findings = scanNodeOnlyUsage(dirty);
  assert.deepEqual(
    findings.map((f) => [f.rule, f.line]),
    [
      ['process-env', 1],
      ['buffer-global', 2],
      ['require-call', 3],
      ['node-specifier', 4],
      ['process-cwd', 5],
    ],
  );

  const clean = [
    'export const QUOTE_RE = /[\'"`]/g;',
    'export const URL_RE = /https?:\\/\\//i;',
    'export function div(a, b, c) { return a / b / c; }',
    'export const NOTE = "process.env and Buffer.from are forbidden";',
  ].join('\n');
  assert.deepEqual(scanNodeOnlyUsage(clean), []);
});
