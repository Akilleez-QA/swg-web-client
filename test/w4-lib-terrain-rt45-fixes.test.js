import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createArtworkFeed } from '../lib/native-artwork-feed.js';
import { stageArtwork } from '../lib/native-artwork-store.js';
import { nativeCoverage } from '../lib/native-coverage.js';
import { historicalFiles } from '../lib/native-historical.js';
import { readBody } from '../lib/native-release-artwork.js';

const sha256 = data => createHash('sha256').update(data).digest('hex');

function makeTemp(t, prefix = 'w4-rt45-') {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), prefix)));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}


function dds(tint = 1) {
  const b = Buffer.alloc(136);
  b.write('DDS ');
  for (const [offset, value] of [[4, 124], [12, 4], [16, 4], [76, 32], [128, tint]]) {
    b.writeUInt32LE(value, offset);
  }
  return b;
}

// ---------------------------------------------------------------------------
// 4. native-coverage: optional manifest snapshot parameter
// ---------------------------------------------------------------------------
test('native-coverage: start() accepts optional manifest snapshot without breaking 2-arg callers', () => {
  const looseRec = { path: '/dev/null', length: 10, stamp: '0:0:0:0:0' };
  const catalog = {
    edition: 'hd',
    files: [],
    lookup: new Map([['id1', looseRec]]),
    manifest: JSON.stringify({ loose: [{ name: 'texture/a.dds', id: 'id1', bytes: 10 }] }),
  };
  const snap = JSON.stringify({ loose: [{ name: 'texture/a.dds', id: 'id1', bytes: 10 }] });
  const cov1 = nativeCoverage(['texture/a.dds']);
  cov1.start(catalog, [], snap);
  // Mutate catalog.manifest after start; snapshot must remain intact.
  catalog.manifest = 'not valid json';
  cov1.read(looseRec, 0, 10);
  assert.match(cov1.report(), /^Native coverage hd, completed ranges 1\nTarget 1 loose loose=bounded$/);

  // 2-arg call remains backwards compatible.
  catalog.manifest = snap;
  const cov2 = nativeCoverage(['texture/a.dds']);
  cov2.start(catalog, []);
  cov2.read(looseRec, 0, 10);
  assert.match(cov2.report(), /^Native coverage hd, completed ranges 1\nTarget 1 loose loose=bounded$/);
});

// ---------------------------------------------------------------------------
// 5. native-release-artwork: releaseLock() exception is swallowed in finally
// ---------------------------------------------------------------------------
test('native-release-artwork: readBody swallows errors thrown by reader.releaseLock()', async () => {
  const payload = Buffer.from('ok-data');
  let readDone = false;
  const response = {
    headers: new Headers({ 'content-length': String(payload.length) }),
    body: {
      getReader() {
        return {
          async read() {
            if (!readDone) { readDone = true; return { done: false, value: payload }; }
            return { done: true, value: undefined };
          },
          async cancel() {},
          releaseLock() { throw Error('already released'); },
        };
      },
    },
  };
  const got = await readBody(response, payload.length);
  assert.deepEqual(got, payload);
});

// ---------------------------------------------------------------------------
// 6. native-artwork-feed: member download failure reports fetch-member stage
// ---------------------------------------------------------------------------
test('native-artwork-feed: member download failure logs fetch-member stage instead of persist', async t => {
  const app = makeTemp(t, 'rt45-feed-');
  const tex = dds(9);
  const validIndex = JSON.stringify({
    version: 1,
    files: [{ name: 'texture/panel.dds', bytes: tex.length, sha256: sha256(tex) }],
  });
  const warnings = [];
  const origWarn = console.warn;
  console.warn = (...args) => warnings.push(args.join(' '));
  t.after(() => { console.warn = origWarn; });

  const feed = createArtworkFeed(app, 'https://art.example.test/', async url => {
    if (url.pathname === '/active.json') return new Response(validIndex);
    return new Response(null, { status: 503 });
  });
  const res = await feed(() => {});
  assert.equal(res.status, 'offline');
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /network error during fetch-member/);
});

// ---------------------------------------------------------------------------
// 7. native-historical: bidi stripping and // directive behavior in stockMounts
// ---------------------------------------------------------------------------
test('native-historical: stockMounts strips bidi format chars and fails closed on // section directives', () => {
  const cfg = Buffer.from(
    '//\xe2\x80\x8e[SharedFile]\n' +
    '\xe2\x80\xae\xc2\xadsearchTree_02_3 = custom_stock.tre\n' +
    '//[OtherSection]\n' +
    'searchTree_09_3 = custom_stock.tre\n',
    'latin1',
  );
  const inputs = new Map([['client.cfg', cfg]]);
  const pins = [{ name: 'custom_stock.tre', role: 'stock', priority: 3 }];
  // Per locked f5-641 contract, commented // [SharedFile] must NOT activate SharedFile.
  assert.throws(() => historicalFiles(inputs, pins), /No stock SKU mapping/);
});

test('artwork-store: live lock token is preserved and stale recovery verifies token/inode', t => {
  const root = makeTemp(t, 'rt45-store-');
  const app = join(root, 'app');
  const from = join(root, 'from');
  mkdirSync(join(from, 'texture'), { recursive: true });
  mkdirSync(app);
  writeFileSync(join(from, 'texture/one.dds'), dds(1));

  // Initial publish leaves no lock behind.
  const first = stageArtwork({ app, from });
  assert.equal(first.files.length, 1);

  const lockDir = join(app, '.swg-artwork', 'publish.lock');
  const old = new Date(Date.now() - 15 * 60 * 1000);

  // Live lock with token is never stolen even when mtime is old.
  mkdirSync(lockDir, { mode: 0o700 });
  writeFileSync(join(lockDir, 'owner.json'), JSON.stringify({
    pid: process.pid,
    startedAt: old.getTime(),
    token: 'live-token-abc',
  }));
  utimesSync(lockDir, old, old);
  assert.throws(() => stageArtwork({ app, from }), /locked/);
  assert.equal(JSON.parse(readFileSync(join(lockDir, 'owner.json'), 'utf8')).token, 'live-token-abc');
  rmSync(lockDir, { recursive: true });

  // Dead PID lock WITH token is cleanly recovered.
  mkdirSync(lockDir, { mode: 0o700 });
  writeFileSync(join(lockDir, 'owner.json'), JSON.stringify({
    pid: 99999999,
    startedAt: Date.now() - 1000,
    token: 'dead-token-xyz',
  }));
  const warnings = [];
  const origWarn = console.warn;
  console.warn = (...args) => warnings.push(args.join(' '));
  try {
    writeFileSync(join(from, 'texture/one.dds'), dds(2));
    const second = stageArtwork({ app, from });
    assert.equal(second.files.length, 1);
    assert.equal(existsSync(lockDir), false);
    assert.ok(warnings.some(w => w.includes('recovered stale publish.lock')));
  } finally {
    console.warn = origWarn;
  }
});
