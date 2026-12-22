import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { checkConfiguredFeed } from '../tools/check-release-artwork.mjs';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));
const TOOLS_DIR = join(REPO_ROOT, 'tools');

const CPU_ENV = {
  ...process.env,
  CUDA_VISIBLE_DEVICES: '',
  HIP_VISIBLE_DEVICES: '',
  LIBGL_ALWAYS_SOFTWARE: '1',
  __GLX_VENDOR_LIBRARY_NAME: 'mesa',
};

const AUDITED_TOOLS = [
  'check-hd-stock-overlap.mjs',
  'flywheel-activity.mjs',
  'flywheel-doctor.mjs',
  'flywheel-eval.mjs',
  'flywheel-ship.mjs',
  'flywheel-summary.mjs',
  'hd-library.mjs',
  'native-artwork.mjs',
  'native-bench.mjs',
  'native-diag.mjs',
  'native-modules-check.mjs',
  'native-render-graph-summary.mjs',
  'native-repo-summary.mjs',
  'seal-rock-trees.mjs',
];

const F5_723_TOOLS = [
  'export-native-artwork.mjs',
  'generate-native-pins.mjs',
  'index-release-artwork.mjs',
  'stage-release-artwork.mjs',
];

function extractRedactSecrets(fileName) {
  const src = readFileSync(join(TOOLS_DIR, fileName), 'utf8');
  const lines = src.split('\n');
  const chunks = [];
  for (const fnName of ['safeText', 'redactSecrets']) {
    const start = lines.findIndex((line) => line.startsWith(`function ${fnName}(`));
    if (start < 0) continue;
    let depth = 0;
    for (let i = start; i < lines.length; i++) {
      for (const ch of lines[i]) {
        if (ch === '{') depth++;
        if (ch === '}') depth--;
      }
      chunks.push(lines[i]);
      if (depth === 0 && i >= start) break;
    }
  }
  assert.ok(chunks.some((line) => line.startsWith('function redactSecrets(')), `${fileName} missing redactSecrets`);
  chunks.push('redactSecrets');
  return vm.runInNewContext(chunks.join('\n'), Object.create(null), { filename: fileName });
}

function runCli(relTool, args, timeout = 5000) {
  const res = spawnSync(process.execPath, [join(TOOLS_DIR, relTool), ...args], {
    cwd: REPO_ROOT,
    env: CPU_ENV,
    encoding: 'utf8',
    timeout,
  });
  return {
    status: res.status,
    stdout: res.stdout || '',
    stderr: res.stderr || '',
    timedOut: res.error?.code === 'ETIMEDOUT',
  };
}

test('F5-733 every tools/*.mjs redactSecrets definition uses linear-time anchored patterns', () => {
  const allToolFiles = readdirSync(TOOLS_DIR)
    .filter((name) => name.endsWith('.mjs'))
    .sort();
  const withRedact = allToolFiles.filter((name) =>
    /^function redactSecrets\(/m.test(readFileSync(join(TOOLS_DIR, name), 'utf8')),
  );
  assert.deepEqual(
    withRedact,
    [...AUDITED_TOOLS, ...F5_723_TOOLS].sort(),
    'Unexpected set of tools/*.mjs files defining redactSecrets',
  );

  for (const fileName of withRedact) {
    const src = readFileSync(join(TOOLS_DIR, fileName), 'utf8');
    // Reject the three quadratic unanchored patterns removed by F5-723 / F5-733.
    assert.equal(
      src.includes('([a-z][a-z0-9+.-]*:\\/\\/)[^/\\s\'"`<>]*@'),
      false,
      `${fileName} still contains unanchored URL credential ReDoS regex`,
    );
    assert.equal(
      src.includes('([a-z][a-z0-9+.-]*:\\/\\/[^\\s\'"`<>?#]+)[?#][^\\s\'"`<>]*'),
      false,
      `${fileName} still contains unanchored URL query/fragment ReDoS regex`,
    );
    assert.equal(
      src.includes('([^\\s@:/\'"`<>]+:[^\\s@:/\'"`<>]+@)'),
      false,
      `${fileName} still contains unanchored user:pass@ ReDoS regex`,
    );
    assert.ok(
      src.includes('(?<![a-z0-9+.-])([a-z][a-z0-9+.-]*:\\/\\/[^\\s\'"`<>]*)'),
      `${fileName} missing lookbehind-anchored URL redaction regex`,
    );
    assert.ok(
      src.includes('(?<![^\\s@:/\'"`<>])[^\\s@:/\'"`<>]+:[^\\s@:/\'"`<>]+@'),
      `${fileName} missing lookbehind-anchored bare user:pass@ regex`,
    );
  }
});

test('F5-733 all 13 audited tools redact 50k adversarial strings in under 15ms each', () => {
  const adversarial = [
    ['50k-alpha', 'a'.repeat(50000)],
    ['50k-alpha-tail', 'a'.repeat(49999) + 'b'],
    ['50k-https-repeat', 'https://'.repeat(6250)],
    ['50k-scheme-repeat', 'a://'.repeat(12500)],
    ['50k-alpha-sep', 'a'.repeat(49997) + '://'],
    ['50k-https-long-host', 'https://' + 'a'.repeat(49992)],
    ['50k-colon-repeat', 'a:b:'.repeat(12500)],
    ['50k-user-pass-at', 'user:pass@'.repeat(5000)],
    ['50k-multi-at-url', 'https://' + 'a@'.repeat(24995)],
    ['50k-auth-newlines', 'Authorization:' + '\n'.repeat(49986)],
    ['50k-auth-spaces', 'Authorization:' + ' '.repeat(49986)],
    ['50k-cookie-newlines', 'Cookie:' + '\n'.repeat(49993)],
    ['50k-apikey-newlines', 'X-Api-Key:' + '\n'.repeat(49990)],
    ['50k-token-assign', 'token='.repeat(8333)],
    ['50k-path-prefix', ", read '/".repeat(6250)],
    ['50k-unclosed-path', ", read '/" + 'a'.repeat(49990)],
    ['50k-mixed-urls', ('https://u:p@example.test/p?k=1 ').repeat(1666)],
  ];

  for (const fileName of AUDITED_TOOLS) {
    const redact = extractRedactSecrets(fileName);
    // Warm up JIT before timing.
    redact('https://alice:warmpw@example.test/path?token=warmtok');
    redact('a'.repeat(256));

    for (const [label, input] of adversarial) {
      const t0 = performance.now();
      const out = redact(input);
      const dt = performance.now() - t0;
      assert.equal(typeof out, 'string', `${fileName} ${label} returned non-string`);
      assert.ok(
        dt < 15,
        `${fileName} redactSecrets took ${dt.toFixed(2)} ms on ${label} (len=${input.length}), expected < 15 ms`,
      );
    }
  }
});

test('F5-733 all 13 audited tools preserve f5-640/f5-666/f5-688 redaction semantics and safe text', () => {
  for (const fileName of AUDITED_TOOLS) {
    const redact = extractRedactSecrets(fileName);

    // URL userinfo (single, multi-@, backslash authority delimiter) and query/fragment.
    assert.equal(
      redact('https://alice:s3cr3t@example.test/api?token=tok123#frag999'),
      'https://[REDACTED]@example.test/api[REDACTED]',
      `${fileName}: URL userinfo + query/fragment`,
    );
    const multiAt = redact('https://alice:p@ss99@example.test\\sub?api_key=k99');
    assert.doesNotMatch(multiAt, /alice|ss99|k99/, `${fileName}: multi-@ + backslash URL`);
    assert.equal(multiAt, 'https://[REDACTED]@example.test\\sub[REDACTED]');

    // Bare user:pass@.
    assert.equal(redact('bob:pw999@example.org'), '[REDACTED]@example.org', `${fileName}: bare user:pass@`);

    // Auth headers (with schemes, ApiKey, schemeless, Proxy-Authorization).
    assert.equal(redact('Authorization: Bearer tok987654'), 'Authorization: Bearer [REDACTED]');
    assert.equal(redact('Authorization: ApiKey api987654'), 'Authorization: ApiKey [REDACTED]');
    assert.equal(redact('Authorization: AWS4-HMAC-SHA256 Credential=cred9, Signature=sig9'), 'Authorization: [REDACTED]');
    assert.equal(redact('Proxy-Authorization: Basic b64secret'), 'Proxy-Authorization: Basic [REDACTED]');

    // Cookies & API key headers.
    assert.equal(redact('Cookie: session=abc123; sid=xyz'), 'Cookie: [REDACTED]');
    assert.equal(redact('Set-Cookie: sid=abc123; HttpOnly'), 'Set-Cookie: [REDACTED]');
    assert.equal(redact('X-Api-Key: xkey987'), 'X-Api-Key: [REDACTED]');
    assert.equal(redact('Api-Key: akey987'), 'Api-Key: [REDACTED]');

    // Extended query params & bare/CLI-flag assignments.
    const qp = redact('?api_key=qk1&client_secret=cs1&security_token=st1&jwt=jw1');
    assert.doesNotMatch(qp, /qk1|cs1|st1|jw1/);
    assert.equal(redact('--password=barePw999'), '--password=[REDACTED]');
    assert.equal(redact('token=bareTok999'), 'token=[REDACTED]');

    // file:// URL and OS quoted path redaction.
    assert.equal(redact('file:///var/private/secret.json'), 'file://[REDACTED]');
    assert.equal(redact("ENOENT: no such file or directory, open '/var/private/secret.json'"), "ENOENT: no such file or directory, open '[PATH]'");

    // Non-secret text remains intact.
    assert.equal(redact('https://example.test/api/status'), 'https://example.test/api/status');
    assert.equal(redact('git@example.org:org/repo.git'), 'git@example.org:org/repo.git');
    assert.equal(redact('plain diagnostic line'), 'plain diagnostic line');
    assert.equal(redact(null), '');
    assert.equal(redact(undefined), '');
  }
});

test('F5-733 CLI smoke checks stay fast on 50k adversarial inputs and check-release-artwork rejects NUL', async () => {
  const longAlpha = 'a'.repeat(50000);
  const longScheme = 'https://'.repeat(6250);
  for (const [tool, args, expectedStatus] of [
    ['native-diag.mjs', [`--${longAlpha}`], 2],
    ['native-diag.mjs', [`--${longScheme}`], 2],
    ['flywheel-eval.mjs', [`--${longAlpha}`], 1],
    ['flywheel-eval.mjs', ['--password=cliSecretValue999'], 1],
    ['native-artwork.mjs', ['status', '--app', `/${longAlpha}`, '--unknown', 'X-Api-Key: cliArtKey999'], 1],
    ['flywheel-summary.mjs', [`--${longAlpha}`], 1],
  ]) {
    const t0 = performance.now();
    const res = runCli(tool, args, 5000);
    const dt = performance.now() - t0;
    assert.equal(res.timedOut, false, `${tool} timed out`);
    assert.equal(res.status, expectedStatus, `${tool} unexpected exit status: ${res.stderr}`);
    assert.doesNotMatch(res.stderr, /cliSecretValue999|cliArtKey999/);
    assert.ok(dt < 1500, `${tool} CLI took ${dt.toFixed(1)} ms on adversarial input`);
  }

  // Confirm check-release-artwork.mjs has no redactSecrets and rejects NUL sources cleanly.
  await assert.rejects(() => checkConfiguredFeed('https://example.test/a\0b/'), /Missing artwork directory/);
});
