import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_MAX_FILES,
  DEFAULT_MAX_FILE_BYTES,
  DEFAULT_MAX_TOTAL_BYTES,
  DEFAULT_MOUNT_POINT,
  DEFAULT_CONFLICT_POLICY,
  CONFLICT_POLICIES,
  ALLOWED_ROOT_FILES,
  ALLOWED_PROFILE_EXTENSIONS,
  ALLOWED_MAIL_EXTENSIONS,
  FORBIDDEN_FILENAMES,
  normalizeProfilePath,
  copyToOwnedArrayBuffer,
  planProfileImport,
  applyProfileImport,
} from '../lib/native-profile-import.js';

const MODULE_PATH = fileURLToPath(new URL('../lib/native-profile-import.js', import.meta.url));
const enc = new TextEncoder();

function makeMemoryFs({
  onWrite = null,
  onMkdir = null,
  onFlush = null,
  onFileWritten = null,
  statError = null,
  throwEexistAsErrno = false,
} = {}) {
  const dirs = new Set(['/']);
  const files = new Map(); // path -> { bytes: Uint8Array, mtimeMs: number }
  const calls = [];

  function makeErrno(code, errno, msg) {
    const err = new Error(msg || code);
    err.code = code;
    err.errno = errno;
    return err;
  }

  const fs = {
    mkdir(path) {
      calls.push(['mkdir', path]);
      if (onMkdir) onMkdir(path);
      if (dirs.has(path)) {
        throw throwEexistAsErrno ? makeErrno(undefined, 20, 'File exists') : makeErrno('EEXIST', 20, 'File exists');
      }
      if (files.has(path)) {
        throw makeErrno('EEXIST', 20, 'File exists');
      }
      dirs.add(path);
    },
    writeFile(path, data) {
      calls.push(['writeFile', path, data.byteLength]);
      const copy = new Uint8Array(data.byteLength);
      copy.set(data);
      const existing = files.get(path);
      files.set(path, { bytes: copy, mtimeMs: existing?.mtimeMs ?? Date.now() });
      if (onWrite) onWrite(path, data);
    },
    stat(path) {
      calls.push(['stat', path]);
      if (statError) {
        const err = statError(path);
        if (err) throw err;
      }
      if (dirs.has(path)) {
        return { size: 0, mode: 0o040755, mtime: new Date(0) };
      }
      const entry = files.get(path);
      if (!entry) {
        throw makeErrno('ENOENT', 44, `No such file: ${path}`);
      }
      return { size: entry.bytes.byteLength, mode: 0o100644, mtime: new Date(entry.mtimeMs) };
    },
    isDir(mode) {
      return (mode & 0o170000) === 0o040000;
    },
    utime(path, _atime, mtime) {
      const entry = files.get(path);
      if (entry) entry.mtimeMs = mtime;
    },
    analyzePath(path) {
      if (dirs.has(path)) return { exists: true, object: { timestamp: 0 } };
      const entry = files.get(path);
      if (!entry) return { exists: false };
      return { exists: true, object: { timestamp: entry.mtimeMs, usedBytes: entry.bytes.byteLength } };
    },
  };

  if (onFileWritten) fs.onFileWritten = onFileWritten;
  if (onFlush) fs.flush = onFlush;

  return {
    fs,
    dirs,
    files,
    calls,
    seedFile(path, content, mtimeMs) {
      const parts = path.split('/').filter(Boolean);
      let cur = '';
      for (let i = 0; i < parts.length - 1; i++) {
        cur += '/' + parts[i];
        dirs.add(cur);
      }
      const bytes = typeof content === 'string' ? enc.encode(content) : new Uint8Array(content);
      files.set(path, { bytes, mtimeMs });
    },
  };
}

function makeDescriptor(relPath, content, { lastModified = 1000, size, extra = {} } = {}) {
  const bytes = typeof content === 'string' ? enc.encode(content) : (content instanceof Uint8Array ? content : new Uint8Array(content));
  let reads = 0;
  return {
    name: relPath.split(/[\\/]/).pop(),
    webkitRelativePath: relPath,
    size: size ?? bytes.byteLength,
    lastModified,
    async arrayBuffer() {
      reads++;
      const ab = new ArrayBuffer(bytes.byteLength);
      new Uint8Array(ab).set(bytes);
      return ab;
    },
    getReadCount() {
      return reads;
    },
    ...extra,
  };
}

function makeFileList(items) {
  const obj = { length: items.length };
  items.forEach((item, i) => { obj[i] = item; });
  return obj;
}

test('browser-purity guard: zero node imports, Buffer, process, or DOM sinks', () => {
  const src = readFileSync(MODULE_PATH, 'utf8');
  const codeOnly = src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '');
  assert.doesNotMatch(codeOnly, /\bfrom\s+['"]node:/);
  assert.doesNotMatch(codeOnly, /(?:^|;)\s*import\s+[\w*{'"(]/m);
  assert.doesNotMatch(codeOnly, /\bimport\s*\(/);
  assert.doesNotMatch(codeOnly, /\brequire\s*\(/);
  assert.doesNotMatch(codeOnly, /\bBuffer\b/);
  assert.doesNotMatch(codeOnly, /\bprocess\./);
  assert.doesNotMatch(src, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\s*\(|new\s+Function\b/);

  assert.equal(DEFAULT_MAX_FILES, 2048);
  assert.equal(DEFAULT_MAX_FILE_BYTES, 16 * 1024 * 1024);
  assert.equal(DEFAULT_MAX_TOTAL_BYTES, 128 * 1024 * 1024);
  assert.equal(DEFAULT_MOUNT_POINT, '/swg');
  assert.equal(DEFAULT_CONFLICT_POLICY, 'skip-newer');
  assert.equal(Object.isFrozen(CONFLICT_POLICIES), true);
  assert.equal(Object.isFrozen(ALLOWED_ROOT_FILES), true);
  assert.equal(Object.isFrozen(ALLOWED_PROFILE_EXTENSIONS), true);
  assert.equal(Object.isFrozen(ALLOWED_MAIL_EXTENSIONS), true);
  assert.equal(Object.isFrozen(FORBIDDEN_FILENAMES), true);
});

test('normalizeProfilePath accepts valid native SWG profile paths and normalizes separators', () => {
  const cases = [
    ['local_machine_options.iff', 'local_machine_options.iff', 'root-option'],
    ['OPTIONS.CFG', 'options.cfg', 'root-option'],
    ['User.cfg', 'user.cfg', 'root-option'],
    ['profiles/alice/macros.txt', 'profiles/alice/macros.txt', 'profile'],
    ['profiles/alice/keymaps/default.inp', 'profiles/alice/keymaps/default.inp', 'profile'],
    ['profiles/alice/ui/bria_luke_ui.iff', 'profiles/alice/ui/bria_luke_ui.iff', 'profile'],
    ['profiles/alice/chat_2026.log', 'profiles/alice/chat_2026.log', 'profile'],
    ['profiles/alice/options.cfg', 'profiles/alice/options.cfg', 'profile'],
    ['profiles/alice/user.cfg', 'profiles/alice/user.cfg', 'profile'],
    ['profiles\\alice\\keymaps\\custom.km', 'profiles/alice/keymaps/custom.km', 'profile'],
    ['Profiles\\Bob Smith\\layout.uil', 'profiles/Bob Smith/layout.uil', 'profile'],
    ['profiles/alice/mail_bria_luke/12345', 'profiles/alice/mail_bria_luke/12345', 'profile-mail'],
    ['mail_bria_luke/12345', 'mail_bria_luke/12345', 'mail'],
    ['mail_bria_luke/msg_001.mail', 'mail_bria_luke/msg_001.mail', 'mail'],
    ['MAIL_bria_luke/inbox/note.txt', 'mail_bria_luke/inbox/note.txt', 'mail'],
  ];

  for (const [input, expectedRel, expectedCat] of cases) {
    const res = normalizeProfilePath(input);
    assert.equal(res.ok, true, `expected ok for ${input}, got ${res.reason}: ${res.detail}`);
    assert.equal(res.relativePath, expectedRel);
    assert.equal(res.targetPath, `/swg/${expectedRel}`);
    assert.equal(res.category, expectedCat);
  }
});

test('normalizeProfilePath supports explicit sourcePrefix and stripTopDirectory without loosening traversal checks', () => {
  assert.equal(normalizeProfilePath('MySWG/profiles/alice/macros.txt').ok, false);
  const stripped = normalizeProfilePath('MySWG/profiles/alice/macros.txt', { stripTopDirectory: true });
  assert.equal(stripped.ok, true);
  assert.equal(stripped.relativePath, 'profiles/alice/macros.txt');

  const rootStripped = normalizeProfilePath('MySWG/local_machine_options.iff', { stripTopDirectory: true });
  assert.equal(rootStripped.ok, true);
  assert.equal(rootStripped.relativePath, 'local_machine_options.iff');

  const alreadyAllowed = normalizeProfilePath('profiles/alice/macros.txt', { stripTopDirectory: true });
  assert.equal(alreadyAllowed.ok, true);
  assert.equal(alreadyAllowed.relativePath, 'profiles/alice/macros.txt');

  const prefixed = normalizeProfilePath('SWG/mail_bria_luke/77.txt', { sourcePrefix: 'swg' });
  assert.equal(prefixed.ok, true);
  assert.equal(prefixed.relativePath, 'mail_bria_luke/77.txt');

  const wrongPrefix = normalizeProfilePath('Other/mail_bria_luke/77.txt', { sourcePrefix: 'swg' });
  assert.equal(wrongPrefix.ok, false);
  assert.equal(wrongPrefix.reason, 'outside-allowed-root');

  const traversalWithStrip = normalizeProfilePath('MySWG/../options.cfg', { stripTopDirectory: true });
  assert.equal(traversalWithStrip.ok, false);
  assert.equal(traversalWithStrip.reason, 'path-traversal');

  const traversalWithPrefix = normalizeProfilePath('swg/profiles/../../options.cfg', { sourcePrefix: 'swg' });
  assert.equal(traversalWithPrefix.ok, false);
  assert.equal(traversalWithPrefix.reason, 'path-traversal');
});

test('normalizeProfilePath rejects traversal, backslash escapes, NUL/control, hidden/system, reserved, forbidden, and non-profile paths', () => {
  const cases = [
    ['', 'invalid-path'],
    [null, 'invalid-path'],
    ['../options.cfg', 'path-traversal'],
    ['profiles/alice/../../options.cfg', 'path-traversal'],
    ['profiles\\alice\\..\\..\\secret.txt', 'path-traversal'],
    ['profiles/alice/..', 'path-traversal'],
    ['./options.cfg', 'dot-segment'],
    ['profiles/./alice/macros.txt', 'dot-segment'],
    ['options.cfg\0.txt', 'nul-byte'],
    ['profiles/alice/a\0b.txt', 'nul-byte'],
    ['profiles/alice/bad\nname.txt', 'control-char'],
    ['profiles/alice/\u202emacros.txt', 'control-char'],
    ['/etc/passwd', 'absolute-path'],
    ['/swg/options.cfg', 'absolute-path'],
    ['\\windows\\system32\\cmd.exe', 'absolute-path'],
    ['\\\\server\\share\\options.cfg', 'absolute-path'],
    ['C:\\SWG\\options.cfg', 'absolute-path'],
    ['D:/options.cfg', 'absolute-path'],
    ['profiles//alice/macros.txt', 'empty-segment'],
    ['profiles/alice/', 'directory-path'],
    ['.DS_Store', 'hidden-file'],
    ['profiles/.secret/macros.txt', 'hidden-file'],
    ['profiles/alice/.env', 'hidden-file'],
    ['profiles/alice/Thumbs.db', 'system-file'],
    ['profiles/alice/desktop.ini', 'system-file'],
    ['__MACOSX/options.cfg', 'system-file'],
    ['profiles/alice/NTUSER.DAT', 'system-file'],
    ['profiles/alice/CON.txt', 'reserved-name'],
    ['profiles/alice/NUL', 'reserved-name'],
    ['profiles/alice/COM1.cfg', 'reserved-name'],
    ['profiles/alice/LPT9.log', 'reserved-name'],
    ['profiles/alice/macros.txt.', 'invalid-segment'],
    ['profiles/alice/macros.txt ', 'invalid-segment'],
    ['profiles/alice/ui.iff:zone', 'invalid-char'],
    ['profiles/alice/a*b.txt', 'invalid-char'],
    ['client.cfg', 'forbidden-name'],
    ['login.cfg', 'forbidden-name'],
    ['live.cfg', 'forbidden-name'],
    ['preload.cfg', 'forbidden-name'],
    ['historical.cfg', 'forbidden-name'],
    ['custom.cfg', 'forbidden-name'],
    ['remaster_gfx.cfg', 'forbidden-name'],
    ['nextgen.cfg', 'forbidden-name'],
    ['terrain.cfg', 'forbidden-name'],
    ['server.cfg', 'forbidden-name'],
    ['registry.dat', 'forbidden-name'],
    ['profiles/alice/login.cfg', 'forbidden-name'],
    ['profiles/alice/payload.exe', 'disallowed-extension'],
    ['profiles/alice/script.js', 'disallowed-extension'],
    ['profiles/alice/page.html', 'disallowed-extension'],
    ['profiles/alice/mod.tre', 'disallowed-extension'],
    ['profiles/alice/noext', 'disallowed-extension'],
    ['mail_bria_luke/run.bat', 'disallowed-extension'],
    ['mail_bria_luke/notnum', 'disallowed-extension'],
    ['profiles/flat.cfg', 'outside-allowed-root'],
    ['music/cantina.mp3', 'outside-allowed-root'],
    ['data_other_00.tre', 'outside-allowed-root'],
    ['mail_empty', 'outside-allowed-root'],
    ['mail_/123.txt', 'outside-allowed-root'],
    ['profiles/alice/' + 'a'.repeat(130) + '.txt', 'segment-too-long'],
    ['profiles/alice/a/b/c/d/e/f/g/h/i/j/k/l.txt', 'max-depth-exceeded'],
    ['profiles/alice/' + 'sub/'.repeat(180) + 'a.txt', 'path-too-long'],
  ];

  for (const [input, expectedReason] of cases) {
    const res = normalizeProfilePath(input);
    assert.equal(res.ok, false, `expected reject for ${JSON.stringify(input)}`);
    assert.equal(res.reason, expectedReason, `for ${JSON.stringify(input)}: expected ${expectedReason}, got ${res.reason}`);
  }

  assert.throws(() => normalizeProfilePath('options.cfg', { mountPoint: '/' }), RangeError);
  assert.throws(() => normalizeProfilePath('options.cfg', { mountPoint: 'swg' }), RangeError);
  assert.throws(() => normalizeProfilePath('options.cfg', { mountPoint: '/swg/../etc' }), RangeError);
});

test('copyToOwnedArrayBuffer copies views/SharedArrayBuffer safely and rejects detached buffers', () => {
  const src = new Uint8Array([1, 2, 3, 4, 5]);
  const copy = copyToOwnedArrayBuffer(src);
  src[0] = 99;
  assert.deepEqual(Array.from(copy), [1, 2, 3, 4, 5]);
  assert.notEqual(copy.buffer, src.buffer);

  const backing = new ArrayBuffer(8);
  new Uint8Array(backing).set([10, 20, 30, 40, 50, 60, 70, 80]);
  const sliceView = new Uint8Array(backing, 2, 4);
  const viewCopy = copyToOwnedArrayBuffer(sliceView);
  assert.deepEqual(Array.from(viewCopy), [30, 40, 50, 60]);

  const int16 = new Int16Array([0x0201, 0x0403]);
  const int16Copy = copyToOwnedArrayBuffer(int16);
  assert.deepEqual(Array.from(int16Copy), [1, 2, 3, 4]);

  const abCopy = copyToOwnedArrayBuffer(backing);
  assert.equal(abCopy.byteLength, 8);
  assert.notEqual(abCopy.buffer, backing);

  if (typeof SharedArrayBuffer === 'function') {
    const sab = new SharedArrayBuffer(4);
    new Uint8Array(sab).set([7, 8, 9, 10]);
    const sabCopy = copyToOwnedArrayBuffer(sab);
    assert.equal(sabCopy.buffer instanceof ArrayBuffer, true);
    assert.deepEqual(Array.from(sabCopy), [7, 8, 9, 10]);
  }

  // Detach backing via structuredClone transfer.
  const detachable = new ArrayBuffer(4);
  new Uint8Array(detachable).set([1, 2, 3, 4]);
  const viewOnDetachable = new Uint8Array(detachable);
  structuredClone(detachable, { transfer: [detachable] });
  assert.equal(detachable.detached, true);
  assert.throws(() => copyToOwnedArrayBuffer(detachable), /detached/i);
  assert.throws(() => copyToOwnedArrayBuffer(viewOnDetachable), /detached/i);
  assert.throws(() => copyToOwnedArrayBuffer('not-bytes'), TypeError);
});

test('planProfileImport handles File[], FileList, generators, symlinks, directories, duplicates, and is strictly dry-run', () => {
  const realFile = new File([enc.encode('fov=60\n')], 'options.cfg', { lastModified: 2000 });
  const d1 = makeDescriptor('profiles/alice/macros.txt', '/say hello\n', { lastModified: 2000 });
  const dup = makeDescriptor('profiles/ALICE/macros.txt', '/say dup\n', { lastModified: 3000 });
  const sym1 = makeDescriptor('profiles/alice/link.txt', 'x', { extra: { isSymlink: true } });
  const sym2 = makeDescriptor('profiles/alice/link2.txt', 'x', { extra: { isSymbolicLink: () => true } });
  const sym3 = makeDescriptor('profiles/alice/link3.txt', 'x', { extra: { kind: 'symlink' } });
  const dir = makeDescriptor('profiles/alice/sub', '', { extra: { kind: 'directory' } });
  const bad = makeDescriptor('../evil.cfg', 'bad');

  const plan = planProfileImport(makeFileList([realFile, d1, dup, sym1, sym2, sym3, dir, bad]));
  assert.equal(plan.toImport.length, 2);
  assert.equal(plan.skipped.length, 0);
  assert.equal(plan.rejected.length, 6);
  assert.equal(plan.totalBytes, realFile.size + d1.size);
  assert.equal(d1.getReadCount(), 0, 'dry-run must never read payload bytes');

  const reasons = new Map(plan.rejected.map(r => [r.rawPath, r.reason]));
  assert.equal(reasons.get('profiles/ALICE/macros.txt'), 'duplicate-path');
  assert.equal(reasons.get('profiles/alice/link.txt'), 'symlink');
  assert.equal(reasons.get('profiles/alice/link2.txt'), 'symlink');
  assert.equal(reasons.get('profiles/alice/link3.txt'), 'symlink');
  assert.equal(reasons.get('profiles/alice/sub'), 'directory');
  assert.equal(reasons.get('../evil.cfg'), 'path-traversal');

  // Generator iterable works too.
  function* gen() {
    yield makeDescriptor('user.cfg', 'a=1');
    yield makeDescriptor('local_machine_options.iff', new Uint8Array([1, 2, 3, 4]));
  }
  const genPlan = planProfileImport(gen());
  assert.equal(genPlan.toImport.length, 2);
  assert.equal(genPlan.totalBytes, 7);
});

test('planProfileImport enforces maxFiles (2048 default), maxFileBytes, and maxTotalBytes caps', () => {
  const many = [];
  for (let i = 0; i < 2052; i++) {
    many.push(makeDescriptor(`profiles/alice/chat_${i}.txt`, 'x'));
  }
  const countPlan = planProfileImport(many);
  assert.equal(countPlan.toImport.length, 2048);
  assert.equal(countPlan.rejected.length, 4);
  assert.equal(countPlan.rejected.every(r => r.reason === 'max-files-exceeded'), true);
  assert.equal(countPlan.totalBytes, 2048);

  const sizePlan = planProfileImport([
    makeDescriptor('profiles/alice/ok.txt', '', { size: 100 }),
    makeDescriptor('profiles/alice/too_big.txt', '', { size: 101 }),
    makeDescriptor('profiles/alice/fits_total.txt', '', { size: 50 }),
    makeDescriptor('profiles/alice/over_total.txt', '', { size: 20 }),
    makeDescriptor('profiles/alice/still_fits.txt', '', { size: 10 }),
    makeDescriptor('profiles/alice/neg.txt', '', { size: -1 }),
  ], { maxFileBytes: 100, maxTotalBytes: 160 });

  assert.deepEqual(sizePlan.toImport.map(e => e.relativePath), [
    'profiles/alice/ok.txt',
    'profiles/alice/fits_total.txt',
    'profiles/alice/still_fits.txt',
  ]);
  assert.equal(sizePlan.totalBytes, 160);
  const rejMap = new Map(sizePlan.rejected.map(r => [r.relativePath, r.reason]));
  assert.equal(rejMap.get('profiles/alice/too_big.txt'), 'file-too-large');
  assert.equal(rejMap.get('profiles/alice/over_total.txt'), 'total-bytes-exceeded');
  assert.equal(rejMap.get('profiles/alice/neg.txt'), 'invalid-size');

  assert.throws(() => planProfileImport([], { maxFiles: 0 }), RangeError);
  assert.throws(() => planProfileImport([], { maxFileBytes: -1 }), RangeError);
  assert.throws(() => planProfileImport([], { maxTotalBytes: 1.5 }), RangeError);
  assert.throws(() => planProfileImport([], { conflictPolicy: 'clobber' }), RangeError);
  assert.throws(() => planProfileImport(null), TypeError);
});

test('conflict policies: default skip-newer protects newer/unknown browser saves, skip-existing skips all, overwrite replaces', () => {
  const existing = new Map([
    ['options.cfg', { mtimeMs: 5000, size: 10 }],
    ['user.cfg', { mtimeMs: 2000, size: 10 }],
    ['profiles/alice/same.txt', { mtimeMs: 3000, size: 10 }],
    ['profiles/alice/unknown.txt', { mtimeMs: null, size: 10 }],
  ]);
  const entries = [
    makeDescriptor('options.cfg', 'older', { lastModified: 4000 }),
    makeDescriptor('user.cfg', 'newer', { lastModified: 3000 }),
    makeDescriptor('profiles/alice/same.txt', 'same', { lastModified: 3000 }),
    makeDescriptor('profiles/alice/unknown.txt', 'unknown', { lastModified: 9999 }),
    makeDescriptor('profiles/alice/fresh.txt', 'fresh', { lastModified: 1000 }),
  ];

  const defaultPlan = planProfileImport(entries, { existing });
  assert.equal(defaultPlan.conflictPolicy, 'skip-newer');
  assert.deepEqual(defaultPlan.toImport.map(e => e.relativePath), ['user.cfg', 'profiles/alice/fresh.txt']);
  assert.deepEqual(
    defaultPlan.skipped.map(s => [s.relativePath, s.reason]),
    [
      ['options.cfg', 'existing-newer'],
      ['profiles/alice/same.txt', 'existing-newer'],
      ['profiles/alice/unknown.txt', 'existing-newer-or-unknown'],
    ],
  );

  const skipAllPlan = planProfileImport(entries, { conflictPolicy: 'skip-existing', existing });
  assert.deepEqual(skipAllPlan.toImport.map(e => e.relativePath), ['profiles/alice/fresh.txt']);
  assert.equal(skipAllPlan.skipped.length, 4);
  assert.equal(skipAllPlan.skipped.every(s => s.reason === 'existing-file'), true);

  const overwritePlan = planProfileImport(entries, { conflictPolicy: 'overwrite', existing });
  assert.equal(overwritePlan.toImport.length, 5);
  assert.equal(overwritePlan.skipped.length, 0);

  // Non-ENOENT stat errors fail closed to skip instead of silently overwriting.
  const errFs = makeMemoryFs({
    statError: p => (p === '/swg/options.cfg' ? Object.assign(new Error('IO error'), { code: 'EIO' }) : null),
  });
  delete errFs.fs.analyzePath;
  const errPlan = planProfileImport([makeDescriptor('options.cfg', 'x', { lastModified: 9000 })], { targetFs: errFs.fs });
  assert.equal(errPlan.toImport.length, 0);
  assert.equal(errPlan.skipped.length, 1);
  assert.equal(errPlan.skipped[0].reason, 'existing-check-failed');
});

test('applyProfileImport stages files into MEMFS/SWGUSERFS-compatible targetFs, fires hooks and flush, and preserves mtime', async () => {
  const targetWritten = [];
  const optionWritten = [];
  let flushCount = 0;

  const mem = makeMemoryFs({
    throwEexistAsErrno: true,
    onFileWritten: (path, data) => targetWritten.push([path, new Uint8Array(data)]),
    onFlush: async () => { flushCount++; },
  });
  mem.seedFile('/swg/options.cfg', 'newer-browser-save', 9000);
  mem.seedFile('/swg/user.cfg', 'older-browser-save', 1000);

  const items = [
    makeDescriptor('options.cfg', 'older-disk-save', { lastModified: 2000 }),
    makeDescriptor('user.cfg', 'newer-disk-save', { lastModified: 5000 }),
    makeDescriptor('local_machine_options.iff', new Uint8Array([0x46, 0x4f, 0x52, 0x4d]), { lastModified: 4000 }),
    makeDescriptor('profiles/alice/macros.txt', '', { lastModified: 3000 }), // 0-byte valid file
    makeDescriptor('mail_bria_luke/12345', 'Subject: Hello\n', { lastModified: 3500 }),
  ];

  const result = await applyProfileImport(items, mem.fs, {
    onFileWritten: (path, data) => optionWritten.push([path, new Uint8Array(data)]),
  });

  assert.equal(result.imported.length, 4);
  assert.equal(result.skipped.length, 1);
  assert.equal(result.skipped[0].relativePath, 'options.cfg');
  assert.equal(result.rejected.length, 0);
  assert.equal(result.failed.length, 0);
  assert.equal(result.flushed, true);
  assert.equal(result.flushError, null);
  assert.equal(flushCount, 1);

  assert.equal(new TextDecoder().decode(mem.files.get('/swg/options.cfg').bytes), 'newer-browser-save');
  assert.equal(new TextDecoder().decode(mem.files.get('/swg/user.cfg').bytes), 'newer-disk-save');
  assert.equal(mem.files.get('/swg/user.cfg').mtimeMs, 5000);
  assert.deepEqual(Array.from(mem.files.get('/swg/local_machine_options.iff').bytes), [0x46, 0x4f, 0x52, 0x4d]);
  assert.equal(mem.files.get('/swg/profiles/alice/macros.txt').bytes.byteLength, 0);
  assert.equal(new TextDecoder().decode(mem.files.get('/swg/mail_bria_luke/12345').bytes), 'Subject: Hello\n');

  assert.equal(targetWritten.length, 4);
  assert.equal(optionWritten.length, 4);
  assert.equal(result.writtenBytes, enc.encode('newer-disk-save').byteLength + 4 + 0 + enc.encode('Subject: Hello\n').byteLength);

  // notifyTargetFs: false suppresses targetFs.onFileWritten.
  targetWritten.length = 0;
  optionWritten.length = 0;
  await applyProfileImport([makeDescriptor('profiles/bob/a.txt', 'hi')], mem.fs, {
    notifyTargetFs: false,
    onFileWritten: (path, data) => optionWritten.push([path, data]),
  });
  assert.equal(targetWritten.length, 0);
  assert.equal(optionWritten.length, 1);
});

test('applyProfileImport isolates per-file read, write, hook, and flush errors and enforces TOCTOU + actual byte caps', async () => {
  const mem = makeMemoryFs({
    onWrite: path => {
      if (path === '/swg/profiles/alice/write_fail.txt') {
        throw Object.assign(new Error('No space left'), { code: 'ENOSPC' });
      }
    },
    onFileWritten: path => {
      if (path === '/swg/profiles/alice/good.txt') {
        throw new Error('observer crashed');
      }
    },
    onFlush: async () => {
      throw new Error('IDB transaction aborted');
    },
  });

  const readFail = {
    name: 'read_fail.txt',
    webkitRelativePath: 'profiles/alice/read_fail.txt',
    size: 10,
    lastModified: 1000,
    async arrayBuffer() { throw new Error('disk read denied'); },
  };
  const detachedFile = {
    name: 'detached.txt',
    webkitRelativePath: 'profiles/alice/detached.txt',
    size: 4,
    lastModified: 1000,
    async arrayBuffer() {
      const ab = new ArrayBuffer(4);
      structuredClone(ab, { transfer: [ab] });
      return ab;
    },
  };
  const writeFail = makeDescriptor('profiles/alice/write_fail.txt', 'boom', { lastModified: 1000 });
  const lyingSize = makeDescriptor('profiles/alice/lying.txt', '0123456789abcdef', { size: 4, lastModified: 1000 });
  const good = makeDescriptor('profiles/alice/good.txt', 'ok!', { lastModified: 2000 });
  const toctou = makeDescriptor('profiles/alice/race.txt', 'stale', { lastModified: 1000 });

  const plan = planProfileImport([readFail, detachedFile, writeFail, lyingSize, good, toctou], {
    targetFs: mem.fs,
    maxFileBytes: 12,
  });
  assert.equal(plan.toImport.length, 6);

  // Newer file appears in targetFs AFTER planning (TOCTOU race).
  mem.seedFile('/swg/profiles/alice/race.txt', 'browser-newer', 5000);

  const res = await applyProfileImport(plan, mem.fs);
  assert.equal(res.imported.length, 1);
  assert.equal(res.imported[0].relativePath, 'profiles/alice/good.txt');
  assert.equal(res.imported[0].hookError, 'observer crashed');
  assert.equal(res.skipped.length, 1);
  assert.equal(res.skipped[0].relativePath, 'profiles/alice/race.txt');
  assert.equal(res.rejected.length, 1);
  assert.equal(res.rejected[0].reason, 'file-too-large');
  assert.equal(res.failed.length, 3);
  assert.deepEqual(
    res.failed.map(f => [f.relativePath, f.stage]),
    [
      ['profiles/alice/read_fail.txt', 'read'],
      ['profiles/alice/detached.txt', 'read'],
      ['profiles/alice/write_fail.txt', 'write'],
    ],
  );
  assert.equal(res.flushed, false);
  assert.equal(res.flushError, 'IDB transaction aborted');
  assert.equal(new TextDecoder().decode(mem.files.get('/swg/profiles/alice/race.txt').bytes), 'browser-newer');
});

test('applyProfileImport handles buffer detachment inside writeFile and targetFs.onFileWritten without corrupting option hook', async () => {
  const seenOption = [];
  const mem = makeMemoryFs({
    onWrite: (_path, data) => {
      // Simulate worker transfer detaching the passed buffer immediately after writeFile.
      structuredClone(data.buffer, { transfer: [data.buffer] });
    },
    onFileWritten: (_path, data) => {
      // Detach target hook copy too.
      structuredClone(data.buffer, { transfer: [data.buffer] });
    },
  });

  const res = await applyProfileImport(
    [makeDescriptor('profiles/alice/macros.txt', 'intact-bytes')],
    mem.fs,
    {
      onFileWritten: (path, data) => seenOption.push([path, new TextDecoder().decode(data)]),
    },
  );

  assert.equal(res.imported.length, 1);
  assert.equal(res.imported[0].bytes, 12);
  assert.equal(res.writtenBytes, 12);
  assert.deepEqual(seenOption, [['/swg/profiles/alice/macros.txt', 'intact-bytes']]);
});

test('applyProfileImport rejects tampered plan targetPath escaping mountPoint', async () => {
  const mem = makeMemoryFs();
  const fakePlan = {
    toImport: [{
      source: makeDescriptor('options.cfg', 'x'),
      rawPath: 'options.cfg',
      relativePath: '../escape.cfg',
      targetPath: '/etc/escape.cfg',
      size: 1,
      mtimeMs: 1000,
    }],
    skipped: [],
    rejected: [],
    totalBytes: 1,
    conflictPolicy: 'skip-newer',
    mountPoint: '/swg',
  };

  const res = await applyProfileImport(fakePlan, mem.fs);
  assert.equal(res.imported.length, 0);
  assert.equal(res.rejected.length, 1);
  assert.equal(res.rejected[0].reason, 'path-traversal');
  assert.equal(mem.files.size, 0);
});

test('AbortSignal aborts planProfileImport and applyProfileImport cleanly', async () => {
  const preAborted = new AbortController();
  preAborted.abort(new Error('cancelled'));
  assert.throws(() => planProfileImport([makeDescriptor('options.cfg', 'a')], { signal: preAborted.signal }), /cancelled/);

  const midAbort = new AbortController();
  const mem = makeMemoryFs();
  const items = [
    {
      name: 'options.cfg',
      webkitRelativePath: 'options.cfg',
      size: 1,
      lastModified: 1000,
      async arrayBuffer() {
        midAbort.abort(new Error('user aborted'));
        return enc.encode('a').buffer;
      },
    },
    makeDescriptor('user.cfg', 'b', { lastModified: 1000 }),
  ];

  await assert.rejects(() => applyProfileImport(items, mem.fs, { signal: midAbort.signal }), /user aborted/);
  assert.equal(mem.files.size, 0, 'aborted file must not be written');
});
