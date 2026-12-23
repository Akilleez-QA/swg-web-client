import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, extname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));
const readUtf8 = (rel) => readFileSync(join(REPO_ROOT, rel), 'utf8');

test('native HTTP/WS and security docs stay aligned with lib/native-app.js and lib/udp-relay.js', () => {
  const nativeApp = readUtf8('lib/native-app.js');
  const udpRelay = readUtf8('lib/udp-relay.js');
  const apiDoc = readUtf8('docs/NATIVE-HTTP-API.md');
  const secDoc = readUtf8('docs/SECURITY-ISOLATION.md');
  const archDoc = readUtf8('docs/ARCHITECTURE-64BIT.md');

  // lib/native-app.js contracts reflected across docs.
  assert.match(nativeApp, /return json\(409,\s*\{\s*error:\s*'changed'\s*\}\);/);
  assert.match(apiDoc, /`GET \/native\/<app-file>` \| `200`, `403`, `404`, `405`, `409`/);
  assert.match(apiDoc, /409 \{ "error": "changed" \}/);
  assert.match(archDoc, /`409` `\{ error: 'changed' \}`/);

  assert.match(nativeApp, /error === 'noCatalog' \? 503 : 409/);
  assert.match(archDoc, /returns `503` when `indices\.json` is absent/);

  assert.match(nativeApp, /if \(!preset\) return json\(404, \{ error: 'unavailable' \}\);/);
  assert.match(nativeApp, /materials \? \{ 'X-SWG-Materials': '1' \} : \{\}/);
  assert.match(apiDoc, /Both endpoints emit `X-SWG-Materials: 1`/);
  assert.match(apiDoc, /`404` `\{ "error": "unavailable" \}`/);

  assert.match(nativeApp, /\.\.\.\(commit && launch\.memory64 && \{ memory64: true \}\)/);
  assert.match(apiDoc, /\| `memory64` \| optional `true` \|/);
  assert.match(apiDoc, /`GET \/native\/terrain\.cfg` and `GET \/native\/materials\.cfg`/);
  assert.match(secDoc, /\/native\/terrain\.cfg` and `\/native\/materials\.cfg`/);

  // lib/udp-relay.js contracts reflected in NATIVE-HTTP-API.md and SECURITY-ISOLATION.md.
  assert.match(udpRelay, /400:\s*'Bad Request'[\s\S]*?403:\s*'Forbidden'[\s\S]*?404:\s*'Not Found'/);
  assert.match(udpRelay, /const MAX_FRAGMENTS = 128;/);
  assert.match(udpRelay, /if \(hasDuplicateHost\(req\)\) return reject\(400\);/);
  assert.match(udpRelay, /req\.headers\['sec-websocket-version'\] !== '13'/);
  assert.match(udpRelay, /const WS_KEY_RE = \/\^\[A-Za-z0-9\+\/\]\{21\}\[AQgw\]==\$\/;/);

  assert.match(apiDoc, /`400 Bad Request`, `403 Forbidden`, `404 Not Found`/);
  assert.doesNotMatch(apiDoc, /literal `Forbidden` reason phrase/);
  assert.match(apiDoc, /`> 128` fragments/);
  assert.match(apiDoc, /duplicate raw `Host` header fields fail with `400`/i);
  assert.match(apiDoc, /`Sec-WebSocket-Version: 13`/);
  assert.match(secDoc, /MAX_FRAGMENTS = 128/);
  assert.match(secDoc, /no duplicate raw `Host` header field \(else `400`\)/);
  assert.match(secDoc, /`sec-websocket-version: 13`/);
});

test('host/PackageClient.ps1 explicit list and folder sweep cover all static runtime imports', () => {
  const ps1 = readUtf8('host/PackageClient.ps1');
  const explicitBlock = /foreach \(\$name in @\(([\s\S]*?)\)\)/.exec(ps1)?.[1] ?? '';
  const explicitFiles = [...explicitBlock.matchAll(/'([^']+)'/g)].map((m) => m[1]);
  assert.ok(explicitFiles.length > 0, 'Expected explicit file list in PackageClient.ps1');

  for (const rel of explicitFiles) {
    assert.ok(existsSync(join(REPO_ROOT, rel)), `PackageClient.ps1 references missing file: ${rel}`);
  }

  const packagedSet = new Set(explicitFiles);
  const packagedDirs = new Set(['lib', 'public', 'public/native']);
  const allowedExts = new Set(['.js', '.mjs', '.css', '.html', '.png', '.svg']);
  const isPackaged = (rel) => {
    if (packagedSet.has(rel)) return true;
    const dir = dirname(rel).replaceAll('\\', '/');
    return packagedDirs.has(dir) && allowedExts.has(extname(rel));
  };

  const visited = new Set();
  const missing = [];
  const walk = (rel) => {
    if (visited.has(rel)) return;
    visited.add(rel);
    const abs = join(REPO_ROOT, rel);
    if (!existsSync(abs)) return;
    const src = readUtf8(rel);
    for (const m of src.matchAll(/(?:from|import\s*\()\s*['"](\.{1,2}\/[^'"]+)['"]/g)) {
      const target = resolve(dirname(abs), m[1]);
      const relTarget = relative(REPO_ROOT, target).replaceAll('\\', '/');
      if (!isPackaged(relTarget)) missing.push(`${rel} -> ${relTarget}`);
      walk(relTarget);
    }
  };

  assert.doesNotMatch(ps1, /node_modules/);
  for (const entry of ['server.js', 'check.js', 'tools/hd-library.mjs', 'tools/launcher.mjs']) {
    walk(entry);
  }
  assert.deepEqual(missing, [], `Unpackaged static runtime imports: ${JSON.stringify(missing)}`);
});

test('docs/*.md internal anchors, npm run scripts, and tools matrix stay consistent', () => {
  const docsDir = join(REPO_ROOT, 'docs');
  const docFiles = readdirSync(docsDir).filter((f) => f.endsWith('.md')).sort();
  const slugify = (heading) => heading
    .toLowerCase()
    .replace(/[`*_~]/g, '')
    .replace(/[^a-z0-9\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-');

  const anchors = new Map();
  for (const f of docFiles) {
    const set = new Set();
    let inFence = false;
    for (const line of readUtf8(`docs/${f}`).split('\n')) {
      if (/^```/.test(line)) { inFence = !inFence; continue; }
      if (inFence) continue;
      const m = /^#{1,6}\s+(.+)$/.exec(line);
      if (m) set.add(slugify(m[1]));
    }
    anchors.set(f, set);
  }

  const pkg = JSON.parse(readUtf8('package.json'));
  const pkgScripts = new Set(Object.keys(pkg.scripts));
  const brokenAnchors = [];
  const unknownScripts = [];

  for (const f of docFiles) {
    const txt = readUtf8(`docs/${f}`);
    let inFence = false;
    for (const [i, line] of txt.split('\n').entries()) {
      if (/^```/.test(line)) { inFence = !inFence; continue; }
      if (inFence) continue;
      for (const m of line.matchAll(/\[[^\]]+\]\(([^)#]*)(#[^)]+)\)/g)) {
        const targetFile = m[1] || f;
        const hash = m[2].slice(1);
        if (targetFile.includes('/') || targetFile.startsWith('http')) continue;
        if (!anchors.get(targetFile)?.has(hash)) {
          brokenAnchors.push(`${f}:${i + 1} -> ${targetFile}#${hash}`);
        }
      }
    }
    for (const m of txt.matchAll(/npm run ([a-zA-Z0-9:_-]+)/g)) {
      if (!pkgScripts.has(m[1])) unknownScripts.push(`${f}: npm run ${m[1]}`);
    }
  }

  assert.deepEqual(brokenAnchors, []);
  assert.deepEqual(unknownScripts, []);

  // TOOLS-CLI-REFERENCE.md matrix matches actual tools/*.mjs and package.json tool aliases.
  const toolsRef = readUtf8('docs/TOOLS-CLI-REFERENCE.md');
  const actualTools = readdirSync(join(REPO_ROOT, 'tools')).filter((f) => f.endsWith('.mjs')).sort();
  const matrixTools = [...new Set(
    [...toolsRef.matchAll(/^\| `(tools\/[^`]+)` \|/gm)].map((m) => m[1].slice('tools/'.length)),
  )].sort();
  assert.deepEqual(matrixTools, actualTools);

  const matrixAliases = [...toolsRef.matchAll(/^\| `tools\/[^`]+` \| `npm run ([^`]+)`/gm)]
    .map((m) => m[1].split(' ')[0])
    .sort();
  const pkgToolAliases = Object.entries(pkg.scripts)
    .filter(([, cmd]) => cmd.includes('tools/'))
    .map(([name]) => name)
    .sort();
  assert.deepEqual(matrixAliases, pkgToolAliases);
});
