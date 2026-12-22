// Row 3 (Next Release Packaging): verify host/PackageClient.ps1 supports optional
// -NativeAppDir + /native/ operator tools and docs/NEXT-RELEASE-DRAFT.md is present
// and hygiene-clean (no host paths, emails, or token prefixes).
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

const PS1_PATH = 'host/PackageClient.ps1';
const DRAFT_PATH = 'docs/NEXT-RELEASE-DRAFT.md';

test('Row 3: host/PackageClient.ps1 supports optional -NativeAppDir and bundles native operator tools', () => {
  const src = readFileSync(PS1_PATH, 'utf8');
  assert.match(src, /\[string\]\$NativeAppDir\b/);
  assert.match(src, /'tools\/generate-native-pins\.mjs'/);
  assert.match(src, /'tools\/check-native-presentation\.mjs'/);
  assert.match(src, /\$PSBoundParameters\.ContainsKey\('NativeAppDir'\)/);
  assert.match(src, /Assert-NotReparsePoint \$NativeAppDir 'NativeAppDir'/);
  assert.match(src, /'SwgClient\.mjs','SwgClient\.wasm'/);
  assert.match(src, /'indices\.json','loose\.json'/);
  assert.match(src, /'THIRD-PARTY-NOTICES\.txt'/);
  assert.match(src, /'COPYING\.LGPLv2\.1'/);
  assert.ok(existsSync('THIRD-PARTY-NOTICES.txt'), 'THIRD-PARTY-NOTICES.txt must exist');
  assert.ok(existsSync('COPYING.LGPLv2.1'), 'COPYING.LGPLv2.1 must exist');
  assert.match(src, /native-app\//);
  // Keep OWN route names out of native-app companions (mirrors lib/native-app.js scanApp).
  assert.match(src, /native-\*\.mjs|native-\.\*\\\.mjs|\^native-/);
  // Preserve locked extension sweep line for test/w8-host-packaging-fixes.test.js.
  assert.match(src, /\$item\.Extension\s+-cin\s+'\.js','\.mjs','\.css','\.html','\.png','\.svg'/);
});

test('Row 3: docs/NEXT-RELEASE-DRAFT.md exists and is hygiene-clean', () => {
  assert.ok(existsSync(DRAFT_PATH), `${DRAFT_PATH} must exist`);
  const text = readFileSync(DRAFT_PATH, 'utf8');
  assert.match(text, /Do \*\*not\*\* tag, upload, or publish/i);
  assert.match(text, /-NativeAppDir/);
  assert.match(text, /SHA256SUMS\.txt/);
  assert.match(text, /akilleez-hd-web-preview\.2/);
  assert.match(text, /THIRD-PARTY-NOTICES\.txt/);
  assert.match(text, /COPYING\.LGPLv2\.1/);
  assert.doesNotMatch(text, /\bf91cebd4\b/);
  assert.match(text, /\b81e3e77d\b/);
  assert.match(text, /^- \[ \][^\n]*Start Web Client Direct\.cmd/m);
  // Hygiene checks: zero host paths, emails, or token prefixes.
  assert.doesNotMatch(text, /\/home\/|\/mnt\/|\/Users\/|\/tmp\//);
  assert.doesNotMatch(text, /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/);
  assert.doesNotMatch(text, /ghp_|github_pat_|sk-|AKIA/);
});

test('Row 3: repo root ships full verbatim FFmpeg COPYING.LGPLv2.1 and stays hygiene-clean', () => {
  assert.ok(existsSync('COPYING.LGPLv2.1'), 'COPYING.LGPLv2.1 must exist at repo root');
  const license = readFileSync('COPYING.LGPLv2.1', 'utf8');
  assert.ok(Buffer.byteLength(license, 'utf8') > 20000, 'COPYING.LGPLv2.1 must contain full license text');
  assert.match(license, /GNU LESSER GENERAL PUBLIC LICENSE/);
  assert.match(license, /Version 2\.1, February 1999/);
  assert.doesNotMatch(license, /\/home\/|\/mnt\/|\/Users\/|\/tmp\//);
  assert.doesNotMatch(license, /ghp_|github_pat_|sk-|AKIA/);
});
