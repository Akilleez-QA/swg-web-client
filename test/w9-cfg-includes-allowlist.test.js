import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import {
  BLOCKED_EXTENSIONS,
  DEFAULT_ALLOWED_EXTENSIONS,
  discoverCfgIncludes,
  extractCfgIncludes,
  normalizeIncludePath,
} from '../lib/native-cfg-includes.js';

function withTempRoot(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'swg-w9-cfg-allow-'));
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function writeFile(root, relPath, content) {
  const full = join(root, relPath);
  const lastSlash = full.lastIndexOf('/');
  if (lastSlash > 0) mkdirSync(full.slice(0, lastSlash), { recursive: true });
  writeFileSync(full, Buffer.isBuffer(content) ? content : Buffer.from(content, 'latin1'));
}

describe('W9 cfg includes extension/dotfile/reserved-name allowlist', () => {
  it('exports frozen default allowlist of .cfg and .inc', () => {
    assert.deepEqual(DEFAULT_ALLOWED_EXTENSIONS, ['.cfg', '.inc']);
    assert.equal(Object.isFrozen(DEFAULT_ALLOWED_EXTENSIONS), true);
    assert.ok(BLOCKED_EXTENSIONS.has('.env'));
    assert.ok(BLOCKED_EXTENSIONS.has('.pem'));
    assert.ok(BLOCKED_EXTENSIONS.has('.key'));
    assert.ok(BLOCKED_EXTENSIONS.has('.exe'));
  });

  it('allows valid .cfg and .inc paths including case variants and ./ prefixes', () => {
    assert.deepEqual(normalizeIncludePath('client.cfg'), {
      ok: true,
      relPath: 'client.cfg',
      segments: ['client.cfg'],
    });
    assert.deepEqual(normalizeIncludePath('sub/overrides.inc'), {
      ok: true,
      relPath: 'sub/overrides.inc',
      segments: ['sub', 'overrides.inc'],
    });
    assert.deepEqual(normalizeIncludePath('./CLIENT.CFG'), {
      ok: true,
      relPath: 'CLIENT.CFG',
      segments: ['CLIENT.CFG'],
    });
    assert.deepEqual(normalizeIncludePath('sub\\config.INC'), {
      ok: true,
      relPath: 'sub/config.INC',
      segments: ['sub', 'config.INC'],
    });
    assert.deepEqual(normalizeIncludePath('console.cfg'), {
      ok: true,
      relPath: 'console.cfg',
      segments: ['console.cfg'],
    });
  });

  it('rejects dotfiles, hidden directories, and secret/credential/executable extensions', () => {
    assert.deepEqual(normalizeIncludePath('.env'), { ok: false, reason: 'dotfile' });
    assert.deepEqual(normalizeIncludePath('.env.local'), { ok: false, reason: 'dotfile' });
    assert.deepEqual(normalizeIncludePath('.git'), { ok: false, reason: 'dotfile' });
    assert.deepEqual(normalizeIncludePath('.git/config.cfg'), { ok: false, reason: 'dotfile' });
    assert.deepEqual(normalizeIncludePath('sub/.hidden.cfg'), { ok: false, reason: 'dotfile' });
    assert.deepEqual(normalizeIncludePath('secret.pem'), { ok: false, reason: 'blocked-extension' });
    assert.deepEqual(normalizeIncludePath('server.key'), { ok: false, reason: 'blocked-extension' });
    assert.deepEqual(normalizeIncludePath('prod.env'), { ok: false, reason: 'blocked-extension' });
    assert.deepEqual(normalizeIncludePath('runner.exe'), { ok: false, reason: 'blocked-extension' });
    assert.deepEqual(normalizeIncludePath('secret.pem.cfg'), { ok: false, reason: 'blocked-extension' });
    assert.deepEqual(normalizeIncludePath('server.key.inc'), { ok: false, reason: 'blocked-extension' });
    assert.deepEqual(normalizeIncludePath('id_rsa.cfg'), { ok: false, reason: 'blocked-extension' });
    assert.deepEqual(normalizeIncludePath('data.json'), { ok: false, reason: 'disallowed-extension' });
    assert.deepEqual(normalizeIncludePath('readme.txt'), { ok: false, reason: 'disallowed-extension' });
    assert.deepEqual(normalizeIncludePath('noext'), { ok: false, reason: 'disallowed-extension' });
  });

  it('rejects Windows reserved device names including trailing-space stems', () => {
    for (const bad of [
      'con.cfg',
      'CON.CFG',
      'con .cfg',
      'con   .inc',
      'nul.inc',
      'aux.cfg',
      'prn.cfg',
      'com1.cfg',
      'lpt9.inc',
      'sub/con .cfg',
      'sub/nul/a.cfg',
    ]) {
      assert.deepEqual(normalizeIncludePath(bad), { ok: false, reason: 'reserved-name' }, bad);
    }
  });

  it('rejects disallowed targets during discoverCfgIncludes without reading them', () => {
    withTempRoot(root => {
      writeFile(root, 'client.cfg', [
        '.include ".env"',
        '.include "secret.pem"',
        '.include "server.key"',
        '.include "settings.json"',
        '.include "tool.exe"',
        '.include "con .cfg"',
        '.include "nul.inc"',
        '.include "good.inc"',
        '.include "ok.cfg"',
      ].join('\n') + '\n');
      writeFile(root, '.env', 'TOKEN=secret\n');
      writeFile(root, 'secret.pem', '-----BEGIN PRIVATE KEY-----\n');
      writeFile(root, 'server.key', 'key=1\n');
      writeFile(root, 'settings.json', '{"secret":true}\n');
      writeFile(root, 'tool.exe', 'MZ\n');
      writeFile(root, 'con .cfg', 'bad=1\n');
      writeFile(root, 'nul.inc', 'bad=2\n');
      writeFile(root, 'good.inc', 'ok=1\n');
      writeFile(root, 'ok.cfg', 'ok=2\n');

      const manifest = discoverCfgIncludes(root, { seeds: ['client.cfg'] });
      assert.deepEqual(manifest.files.map(f => f.relPath), ['client.cfg', 'good.inc', 'ok.cfg']);
      assert.deepEqual(manifest.missing, []);
      assert.deepEqual(manifest.cycles, []);
      assert.deepEqual(
        manifest.rejected.map(r => [r.raw, r.reason]),
        [
          ['.env', 'dotfile'],
          ['secret.pem', 'blocked-extension'],
          ['server.key', 'blocked-extension'],
          ['settings.json', 'disallowed-extension'],
          ['tool.exe', 'blocked-extension'],
          ['con .cfg', 'reserved-name'],
          ['nul.inc', 'reserved-name'],
        ],
      );
    });
  });

  it('supports custom allowedExtensions while still blocking secrets, dotfiles, and reserved names', () => {
    withTempRoot(root => {
      writeFile(root, 'client.cfg', [
        '.include "notes.txt"',
        '.include "extra.cfg"',
        '.include "old.inc"',
        '.include "secret.pem"',
        '.include ".env"',
        '.include "con .cfg"',
      ].join('\n') + '\n');
      writeFile(root, 'notes.txt', 'note=1\n');
      writeFile(root, 'extra.cfg', 'extra=1\n');
      writeFile(root, 'old.inc', 'old=1\n');
      writeFile(root, 'secret.pem', 'pem=1\n');
      writeFile(root, '.env', 'env=1\n');
      writeFile(root, 'con .cfg', 'con=1\n');

      const manifest = discoverCfgIncludes(root, {
        seeds: ['client.cfg'],
        allowedExtensions: ['.cfg', '.TXT', '.pem'],
      });
      assert.deepEqual(manifest.files.map(f => f.relPath), ['client.cfg', 'notes.txt', 'extra.cfg']);
      assert.deepEqual(
        manifest.rejected.map(r => [r.raw, r.reason]),
        [
          ['old.inc', 'disallowed-extension'],
          ['secret.pem', 'blocked-extension'],
          ['.env', 'dotfile'],
          ['con .cfg', 'reserved-name'],
        ],
      );
    });

    assert.throws(() => normalizeIncludePath('a.cfg', { allowedExtensions: 'cfg' }), TypeError);
    assert.throws(() => normalizeIncludePath('a.cfg', { allowedExtensions: ['cfg'] }), TypeError);
    assert.throws(() => normalizeIncludePath('a.cfg', { allowedExtensions: ['../cfg'] }), TypeError);
  });

  it('decodes raw UTF-16LE and UTF-16BE byte BOMs cleanly in extractCfgIncludes', () => {
    const text = '.include "a.cfg"\r\n.include \'b.inc\'\r\n// .include "ignored.cfg"\r\n';
    const utf16le = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')]);
    const payloadBe = Buffer.from(text, 'utf16le');
    payloadBe.swap16();
    const utf16be = Buffer.concat([Buffer.from([0xfe, 0xff]), payloadBe]);

    assert.deepEqual(
      extractCfgIncludes(utf16le).includes.map(x => x.raw),
      ['a.cfg', 'b.inc'],
    );
    assert.deepEqual(
      extractCfgIncludes(utf16be).includes.map(x => x.raw),
      ['a.cfg', 'b.inc'],
    );
  });
});
