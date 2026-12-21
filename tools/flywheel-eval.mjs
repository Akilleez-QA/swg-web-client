#!/usr/bin/env node
// Rapid local CPU-only flywheel evaluator for the 64-bit HD Remaster web client fork.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { gateway } from '../server.js';
import { looseRootSizes, parsePins, validateLoose } from '../lib/native-app.js';

const DEFAULT_REPORT = '/home/akilleez/Games/SWGClassic/remaster/staging/nextgen_reports/wasm64_parity/flywheel/latest.json';
const DEFAULT_PARITY_COUNTS = '/mnt/linux-steam/swg-lab/evidence/akhd-stack/pass44/wasm/master/logs/hd-parity/counts.json';
const DEFAULT_WASM_REPORTS = '/home/akilleez/Games/SWGClassic/remaster/staging/nextgen_reports/wasm64_parity';
const DEFAULT_INDICES = join(DEFAULT_WASM_REPORTS, 'indices_v29_remedy.json');
const sha256 = b => createHash('sha256').update(b).digest('hex');

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const k = a.slice(2);
    const v = argv[i + 1];
    if (!v || v.startsWith('--')) throw Error(`Missing value for --${k}`);
    out[k] = v;
    i++;
  }
  return out;
}

function httpGet(port, path, headers = {}) {
  return new Promise((ok, bad) => {
    const req = request({ hostname: '127.0.0.1', port, path, method: 'GET', headers }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => ok({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', bad);
    req.end();
  });
}

function countFilesRecursive(dir) {
  if (!existsSync(dir)) return { files: 0, patches: 0, scripts: 0, reports: 0 };
  let files = 0, patches = 0, scripts = 0, reports = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) {
      const sub = countFilesRecursive(p);
      files += sub.files; patches += sub.patches; scripts += sub.scripts; reports += sub.reports;
    } else if (entry.isFile()) {
      files++;
      if (entry.name.endsWith('.patch')) patches++;
      else if (entry.name.endsWith('.py') || entry.name.endsWith('.mjs') || entry.name.endsWith('.sh')) scripts++;
      else if (entry.name.endsWith('.md') || entry.name.endsWith('.json')) reports++;
    }
  }
  return { files, patches, scripts, reports };
}

async function runGateTests(repoRoot) {
  const t0 = Date.now();
  const proc = spawnSync(process.execPath, ['--test', '--test-isolation=none', ...readdirSync(join(repoRoot, 'test')).filter(f => f.endsWith('.test.js')).sort().map(f => join('test', f))], {
    cwd: repoRoot,
    encoding: 'utf8',
    env: { ...process.env, CUDA_VISIBLE_DEVICES: '', HIP_VISIBLE_DEVICES: '', LIBGL_ALWAYS_SOFTWARE: '1', __GLX_VENDOR_LIBRARY_NAME: 'mesa' },
  });
  const out = (proc.stdout || '') + '\n' + (proc.stderr || '');
  const pick = key => {
    const m = new RegExp(`^#?\\s*${key}\\s+(\\d+)\\s*$`, 'm').exec(out) || new RegExp(`ℹ\\s+${key}\\s+(\\d+)`, 'm').exec(out);
    return m ? Number(m[1]) : null;
  };
  const tests = pick('tests');
  const pass = pick('pass');
  const fail = pick('fail');
  const skipped = pick('skipped');
  const ok = proc.status === 0 && fail === 0 && (pass ?? 0) > 0;
  return { ok, durationMs: Date.now() - t0, exitCode: proc.status, tests, pass, fail, skipped };
}

async function runGateNativeProbe() {
  const root = mkdtempSync(join(tmpdir(), 'swg-flywheel-'));
  let srv;
  try {
    const app = join(root, 'app'), game = join(root, 'game');
    mkdirSync(app); mkdirSync(game);
    writeFileSync(join(app, 'SwgClient.mjs'), 'export default async function SwgClient(){}\n');
    writeFileSync(join(app, 'SwgClient.wasm'), Buffer.from([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0]));
    const toc = Buffer.alloc(64, 1);
    writeFileSync(join(game, 'sku0_client.toc'), toc);
    writeFileSync(join(game, 'client.cfg'), '[Client]\n');
    writeFileSync(join(game, 'custom.cfg'), '[SharedFile]\n');
    writeFileSync(join(game, 'remaster_gfx.cfg'), '[ClientGraphics]\n');
    writeFileSync(join(game, 'nextgen.cfg'), '[NextGen]\n');
    const pins = [{ name: 'sku0_client.toc', role: 'stock', priority: 0, bytes: toc.length, head: toc.length, sha256: sha256(toc), indexHash: null }];
    writeFileSync(join(app, 'indices.json'), JSON.stringify(pins));
    const looseRows = [];
    for (const [name, bytes] of [...looseRootSizes.entries()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))) {
      const data = Buffer.alloc(bytes, 3);
      writeFileSync(join(game, name), data);
      looseRows.push({ name, bytes, sha256: sha256(data) });
    }
    validateLoose(looseRows, 'hd');
    writeFileSync(join(app, 'loose.json'), JSON.stringify(looseRows));

    const gameApi = {
      requireAssets: async () => ({ edition: 'hd' }),
      status: async () => ({ ready: true, folder: game, edition: 'hd' }),
    };
    srv = gateway({ host: '127.0.0.1', port: 41002 }, gameApi, { native: { appDir: app, present: 'draw' } });
    await new Promise(ok => srv.listen(0, '127.0.0.1', ok));
    const port = srv.address().port;

    const checks = {};
    const html = await httpGet(port, '/native/');
    checks.page200 = html.status === 200;
    checks.coop = html.headers['cross-origin-opener-policy'] === 'same-origin';
    checks.coep = html.headers['cross-origin-embedder-policy'] === 'require-corp';

    const boot = await httpGet(port, '/native/native-boot.mjs');
    checks.boot200 = boot.status === 200;
    checks.bootDualProfile = /userfs\+idbfs/.test(boot.body.toString('utf8'));

    const css = await httpGet(port, '/native/native.css');
    checks.css200 = css.status === 200;
    checks.css100vh = /#stage\s*\{[^}]*height:\s*100vh;/.test(css.body.toString('utf8'));

    const cfgRes = await httpGet(port, '/native/config.json');
    const cfg = JSON.parse(cfgRes.body.toString('utf8'));
    checks.cfg200 = cfgRes.status === 200;
    checks.editionHd = cfg.edition === 'hd';
    checks.hasProfileNs = /^swg-v1-hd-[0-9a-f]{12}$/.test(cfg.profileNamespace ?? '');
    checks.hasNextgenArg = Array.isArray(cfg.args) && cfg.args.includes('@nextgen.cfg');

    const manRes = await httpGet(port, '/native/archive/manifest', { 'X-SWG-Archive': 'range-v1' });
    const man = JSON.parse(manRes.body.toString('utf8'));
    checks.manifest200 = manRes.status === 200;
    checks.manifestLoose4 = Array.isArray(man.loose) && man.loose.length === 4;

    const ok = Object.values(checks).every(Boolean);
    return { ok, checks };
  } finally {
    if (srv) { srv.closeAllConnections?.(); await new Promise(ok => srv.close(() => ok())); }
    rmSync(root, { recursive: true, force: true });
  }
}

function runGateRemotes(repoRoot) {
  const originPush = spawnSync('git', ['-C', repoRoot, 'remote', 'get-url', '--push', 'origin'], { encoding: 'utf8' });
  const forkPush = spawnSync('git', ['-C', repoRoot, 'remote', 'get-url', '--push', 'fork'], { encoding: 'utf8' });
  const shaRes = spawnSync('git', ['-C', repoRoot, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8' });
  const branchRes = spawnSync('git', ['-C', repoRoot, 'branch', '--show-current'], { encoding: 'utf8' });
  const originVal = (originPush.stdout || '').trim();
  const forkVal = (forkPush.stdout || '').trim();
  const originLockedNoPush = originVal === 'no_push';
  const forkPointsToAkilleez = /^https:\/\/github\.com\/Akilleez-QA\/swg-web-client(?:\.git)?$/.test(forkVal);
  return {
    ok: originLockedNoPush && forkPointsToAkilleez,
    originPush: originVal,
    forkPush: forkVal,
    head: (shaRes.stdout || '').trim(),
    branch: (branchRes.stdout || '').trim(),
  };
}

function runGatePins(indicesPath, loosePath) {
  const result = { ok: true, indices: null, loose: null };
  if (indicesPath && existsSync(indicesPath)) {
    const rows = parsePins(readFileSync(indicesPath, 'utf8'));
    result.indices = { path: indicesPath, count: rows.length, hdCount: rows.filter(r => r.role === 'hd').length };
  }
  if (loosePath && existsSync(loosePath)) {
    const rows = validateLoose(JSON.parse(readFileSync(loosePath, 'utf8')), 'hd');
    result.loose = { path: loosePath, count: rows.length };
  }
  return result;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const repoRoot = resolve(dirname(new URL(import.meta.url).pathname), '..');
  const reportPath = resolve(args.report || DEFAULT_REPORT);
  const indicesPath = args.indices || (existsSync(DEFAULT_INDICES) ? DEFAULT_INDICES : null);
  const loosePath = args.loose || null;

  const gates = {
    tests: await runGateTests(repoRoot),
    nativeProbe: await runGateNativeProbe(),
    remotes: runGateRemotes(repoRoot),
    pins: runGatePins(indicesPath, loosePath),
  };

  let parity = null;
  if (existsSync(DEFAULT_PARITY_COUNTS)) {
    try { parity = JSON.parse(readFileSync(DEFAULT_PARITY_COUNTS, 'utf8')); } catch {}
  }

  const waves = {
    wave2: countFilesRecursive(join(DEFAULT_WASM_REPORTS, 'wave2_unowned_tus')),
    wave3: countFilesRecursive(join(DEFAULT_WASM_REPORTS, 'wave3')),
    wave4: countFilesRecursive(join(DEFAULT_WASM_REPORTS, 'wave4')),
  };

  const ok = Object.values(gates).every(g => g.ok);
  const scorecard = {
    timestamp: new Date().toISOString(),
    ok,
    head: gates.remotes.head,
    branch: gates.remotes.branch,
    gates,
    parity,
    waves,
  };

  mkdirSync(dirname(reportPath), { recursive: true });
  writeFileSync(reportPath, JSON.stringify(scorecard, null, 2) + '\n', 'utf8');
  appendFileSync(join(dirname(reportPath), 'history.jsonl'), JSON.stringify({
    timestamp: scorecard.timestamp,
    ok,
    head: scorecard.head,
    branch: scorecard.branch,
    tests: gates.tests.tests,
    pass: gates.tests.pass,
    fail: gates.tests.fail,
    skipped: gates.tests.skipped,
    durationMs: gates.tests.durationMs,
    nativeProbeOk: gates.nativeProbe.ok,
    remotesOk: gates.remotes.ok,
    indicesCount: gates.pins.indices?.count ?? 0,
    wave3Patches: waves.wave3.patches,
    wave4Patches: waves.wave4.patches,
  }) + '\n', 'utf8');

  console.log(`flywheel: ${ok ? 'PASS' : 'FAIL'} head=${scorecard.head} branch=${scorecard.branch} tests=${gates.tests.pass}/${gates.tests.tests} fail=${gates.tests.fail} skip=${gates.tests.skipped} nativeProbe=${gates.nativeProbe.ok} remotes=${gates.remotes.ok} pins=${gates.pins.indices?.count ?? 0} report=${reportPath}`);
  process.exit(ok ? 0 : 1);
}

main().catch(err => {
  console.error('flywheel error:', err?.stack || err);
  process.exit(1);
});
