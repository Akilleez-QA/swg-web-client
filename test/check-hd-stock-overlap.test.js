import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { linkSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';
import {
  UsageError,
  checkHdStockOverlap,
  main,
  parseArgs,
  readTre5Entries,
} from '../tools/check-hd-stock-overlap.mjs';

const TOOL = fileURLToPath(new URL('../tools/check-hd-stock-overlap.mjs', import.meta.url));

function makeDir(t, prefix = 'swg-overlap-') {
  const dir = mkdtempSync(join(realpathSync.native(tmpdir()), prefix));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function buildTre5(members) {
  const dataParts = [];
  const tableBuf = Buffer.alloc(members.length * 24);
  const nameParts = [];
  let dataOff = 36;
  let nameOff = 0;

  for (let i = 0; i < members.length; i++) {
    const m = members[i];
    const nameBuf = Buffer.from(m.name + '\0', 'latin1');
    nameParts.push(nameBuf);
    const body = Buffer.isBuffer(m.data) ? m.data : Buffer.from(m.data ?? '');
    const method = m.method ?? 0;
    const raw = body.length === 0 ? Buffer.alloc(0) : (method === 2 ? deflateSync(body) : body);
    const at = i * 24;
    tableBuf.writeUInt32LE(i + 1, at); // synthetic crc
    tableBuf.writeUInt32LE(body.length, at + 4);
    tableBuf.writeUInt32LE(body.length === 0 ? 0 : dataOff, at + 8);
    tableBuf.writeUInt32LE(body.length === 0 ? 0 : method, at + 12);
    tableBuf.writeUInt32LE(body.length === 0 ? 0 : (method === 2 ? raw.length : 0), at + 16);
    tableBuf.writeUInt32LE(nameOff, at + 20);
    dataParts.push(raw);
    dataOff += raw.length;
    nameOff += nameBuf.length;
  }

  const namesRaw = Buffer.concat(nameParts);
  const tableComp = deflateSync(tableBuf);
  const namesComp = deflateSync(namesRaw);
  const hdr = Buffer.alloc(36);
  hdr.write('EERT5000', 0, 'latin1');
  hdr.writeUInt32LE(members.length, 8);
  hdr.writeUInt32LE(dataOff, 12);
  hdr.writeUInt32LE(2, 16);
  hdr.writeUInt32LE(tableComp.length, 20);
  hdr.writeUInt32LE(2, 24);
  hdr.writeUInt32LE(namesComp.length, 28);
  hdr.writeUInt32LE(namesRaw.length, 32);
  return Buffer.concat([hdr, ...dataParts, tableComp, namesComp]);
}

function makeBufIo() {
  let stdout = '';
  let stderr = '';
  return {
    io: { stdout: { write: s => { stdout += s; } }, stderr: { write: s => { stderr += s; } } },
    get stdout() { return stdout; },
    get stderr() { return stderr; },
  };
}

test('clean HD pack passes (exit 0) including new, resized, and modified same-length files', async t => {
  const root = makeDir(t);
  const stockDir = join(root, 'stock');
  const hdDir = join(root, 'hd');
  mkdirSync(stockDir);
  mkdirSync(hdDir);

  writeFileSync(join(stockDir, 'data_other_00.tre'), buildTre5([
    { name: 'texture/ground.dds', data: 'AAAA-STOCK-1', method: 0 },
    { name: 'shader/rock.sht', data: 'BBBB-STOCK-2', method: 2 },
    { name: 'appearance/mesh/old.msh', data: 'CCCCCCCCCC', method: 0 },
  ]));
  writeFileSync(join(hdDir, 'akilleez_hd_core_tex_01.tre'), buildTre5([
    { name: 'texture/ground.dds', data: 'AAAA-HD-BIGGER-1', method: 2 },
    { name: 'shader/rock.sht', data: 'BBBB-HD-ED-2', method: 0 },
    { name: 'appearance/mesh/new_only.msh', data: 'NEW-REMASTER-ASSET', method: 2 },
    { name: 'appearance/mesh/removed.msh', data: Buffer.alloc(0), method: 0 }, // tombstone
  ]));

  const cap = makeBufIo();
  const code = await main(['--stock-dir', stockDir, '--hd-dir', hdDir, '--json'], cap.io);
  assert.equal(code, 0);
  const rep = JSON.parse(cap.stdout);
  assert.equal(rep.ok, true);
  assert.equal(rep.overlapCount, 0);
  assert.equal(rep.strictSameLengthCount, 0);
  assert.equal(rep.hdMembersScanned, 3);
  assert.equal(cap.stdout.includes(root), false, 'report must not leak raw host paths');
});

test('detects unchanged stock copies across raw, zlib, and non-visual extensions (.prt, .tab, .wav)', async t => {
  const root = makeDir(t);
  const stockDir = join(root, 'stock');
  const hdDir = join(root, 'hd');
  mkdirSync(stockDir);
  mkdirSync(hdDir);

  writeFileSync(join(stockDir, 'data_other_00.tre'), buildTre5([
    { name: 'appearance/effect.prt', data: 'PRT-STOCK-PAYLOAD-001', method: 0 },
    { name: 'datatables/test.tab', data: 'TAB-STOCK-PAYLOAD-002', method: 2 },
    { name: 'sound/beep.wav', data: 'WAV-STOCK-PAYLOAD-003', method: 0 },
    { name: 'texture/mod.dds', data: 'DDS-STOCK-1234', method: 0 },
  ]));
  // Write HD copies with opposite compression methods to prove decompressed SHA-256 matching.
  writeFileSync(join(hdDir, 'akilleez_hd_wave2_geom_01.tre'), buildTre5([
    { name: 'appearance/effect.prt', data: 'PRT-STOCK-PAYLOAD-001', method: 2 },
    { name: 'datatables/test.tab', data: 'TAB-STOCK-PAYLOAD-002', method: 0 },
    { name: 'sound/beep.wav', data: 'WAV-STOCK-PAYLOAD-003', method: 2 },
    { name: 'texture/mod.dds', data: 'DDS-HD-99-1234', method: 0 }, // same len, diff bytes
  ]));

  const cap = makeBufIo();
  const code = await main(['--stock-dir', stockDir, '--hd-dir', hdDir, '--json'], cap.io);
  assert.equal(code, 1);
  const rep = JSON.parse(cap.stdout);
  assert.equal(rep.ok, false);
  assert.equal(rep.overlapCount, 3);
  assert.deepEqual(
    rep.byExtension.map(e => [e.extension, e.count]),
    [['.prt', 1], ['.tab', 1], ['.wav', 1]],
  );
  assert.equal(cap.stdout.includes(root), false);

  // --strict-same-length also flags the same-length modified texture/mod.dds
  const strictCap = makeBufIo();
  const strictCode = await main(['--stock-dir', stockDir, '--hd-dir', hdDir, '--strict-same-length', '--json'], strictCap.io);
  assert.equal(strictCode, 1);
  const strictRep = JSON.parse(strictCap.stdout);
  assert.equal(strictRep.overlapCount, 3);
  assert.equal(strictRep.strictSameLengthCount, 1);
  assert.ok(strictRep.findings.some(f => f.virtualPath === 'texture/mod.dds' && f.reason === 'same_length_diff_bytes'));
});

test('excludes akilleez_hd_* and swgsource_* by default and never self-matches', async t => {
  const root = makeDir(t);
  writeFileSync(join(root, 'data_other_00.tre'), buildTre5([
    { name: 'texture/clean.dds', data: 'STOCK-A' },
  ]));
  writeFileSync(join(root, 'swgsource_3.0.tre'), buildTre5([
    { name: 'texture/src.dds', data: 'SOURCE-B' },
  ]));
  writeFileSync(join(root, 'akilleez_hd_wave2_geom_01.tre'), buildTre5([
    { name: 'texture/src.dds', data: 'SOURCE-B' },
  ]));

  // Default excludes swgsource_3.0.tre and skips self (dev:ino).
  const clean = await checkHdStockOverlap(parseArgs([
    '--stock-dir', root,
    '--pack', join(root, 'akilleez_hd_wave2_geom_01.tre'),
  ]));
  assert.equal(clean.ok, true);
  assert.equal(clean.overlapCount, 0);

  // --include-all-stock includes swgsource_3.0.tre while still skipping self.
  const all = await checkHdStockOverlap(parseArgs([
    '--stock-dir', root,
    '--pack', join(root, 'akilleez_hd_wave2_geom_01.tre'),
    '--include-all-stock',
  ]));
  assert.equal(all.ok, false);
  assert.equal(all.overlapCount, 1);
  assert.equal(all.findings[0].stockArchive, 'swgsource_3.0.tre');
});

test('--check-load-order reports HD archive shadowed by higher-priority stock archive', async t => {
  const root = makeDir(t);
  const stockDir = join(root, 'stock');
  const hdDir = join(root, 'hd');
  mkdirSync(stockDir);
  mkdirSync(hdDir);

  writeFileSync(join(stockDir, 'patch_10.tre'), buildTre5([{ name: 'texture/a.dds', data: 'STOCK-A' }]));
  writeFileSync(join(hdDir, 'akilleez_hd_core_tex_01.tre'), buildTre5([{ name: 'texture/b.dds', data: 'HD-B' }]));
  writeFileSync(join(stockDir, 'custom.cfg'), '[SharedFile]\nsearchTree_00_50=patch_10.tre\nsearchTree_00_40=akilleez_hd_core_tex_01.tre\n');

  const rep = await checkHdStockOverlap(parseArgs([
    '--stock-dir', stockDir,
    '--hd-dir', hdDir,
    '--check-load-order',
  ]));
  assert.equal(rep.ok, false);
  assert.equal(rep.loadOrderIssues.length, 1);
  assert.equal(rep.loadOrderIssues[0].reason, 'hd_priority_not_above_stock');
});

test('rejects symlinks, hardlinks, corrupt TRE5, usage errors (exit 2), and runs via symlink', async t => {
  const root = makeDir(t);
  const stockDir = join(root, 'stock');
  const realHd = join(root, 'hd');
  mkdirSync(stockDir);
  mkdirSync(realHd);

  const validTre = join(realHd, 'akilleez_hd_core_tex_01.tre');
  writeFileSync(validTre, buildTre5([{ name: 'texture/x.dds', data: 'OK-DATA' }]));
  writeFileSync(join(stockDir, 'data_00.tre'), buildTre5([{ name: 'texture/y.dds', data: 'STOCK-Y' }]));

  // Symlinked directory rejected.
  const symDir = join(root, 'hd-link');
  symlinkSync(realHd, symDir);
  const cSym = makeBufIo();
  assert.equal(await main(['--stock-dir', stockDir, '--hd-dir', symDir], cSym.io), 1);

  // Hardlinked archive rejected.
  const hardCopy = join(realHd, 'hard.tre');
  linkSync(validTre, hardCopy);
  assert.throws(() => readTre5Entries(validTre), /hard links/i);
  rmSync(hardCopy);

  // Corrupt magic rejected.
  const badTre = join(realHd, 'bad.tre');
  writeFileSync(badTre, Buffer.from('NOTATRE5' + 'x'.repeat(40)));
  assert.throws(() => readTre5Entries(badTre), /Invalid TRE5 magic/);
  rmSync(badTre);

  // Usage errors exit 2 and redact secrets.
  const cBad = makeBufIo();
  assert.equal(await main(['--bogus=https://user:pass@example.com/x?token=SECRET'], cBad.io), 2);
  assert.equal(cBad.stderr.includes('SECRET'), false);
  assert.equal(cBad.stderr.includes('pass'), false);
  assert.throws(() => parseArgs(['--stock-dir', stockDir, '--hd-dir', realHd, '--pack', validTre]), UsageError);

  // --help exits 0.
  const cHelp = makeBufIo();
  assert.equal(await main(['--help'], cHelp.io), 0);
  assert.match(cHelp.stdout, /check-hd-stock-overlap\.mjs/);

  // Symlinked CLI invocation executes main().
  const symCli = join(root, 'check-link.mjs');
  symlinkSync(TOOL, symCli);
  const run = spawnSync(process.execPath, [symCli, '--stock-dir', stockDir, '--hd-dir', realHd, '--json'], { encoding: 'utf8' });
  assert.equal(run.status, 0);
  assert.equal(JSON.parse(run.stdout).ok, true);
});
