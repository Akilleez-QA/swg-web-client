// Offline verification for the optional HD rock materials. No gateway, game
// assets or credentials are needed to run the rest of the client.
import { createHash } from 'node:crypto';
import { constants, fstatSync, lstatSync, realpathSync, unlinkSync } from 'node:fs';
import { lstat, open, realpath, unlink } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseUniqueJson } from '../lib/native-artwork.js';
import { sameRealPath } from '../lib/native-cfg-includes.js';
import { selectRockSource } from '../lib/rock-orm.js';

const release = '7f1e8f516ecc676cdf575e646a2b7326dd5546e56283e27b3518612cb8320c5f';
const manifests = ['pbr_orm_sidecar_manifest.json', 'pbr_orm_manifest.json',
  'pbr_eye_manifest.json', 'pbr_materials_measured_w11.json'];
const stamp = s => [s.dev, s.ino, s.size, s.mtimeNs, s.ctimeNs].join(':');
const stat = path => lstat(path, { bigint: true });
const hash = data => createHash('sha256').update(data).digest('hex');

function check(ok, message) {
  if (!ok) throw new Error(message);
}

const maxManifestBytes = 16 * 1024 * 1024;

function redactSecrets(text) {
  return String(text ?? '')
    .replace(/(?<![a-z0-9+.-])([a-z][a-z0-9+.-]*:\/\/[^\s'"`<>]*)/gi, url => {
      const schemeEnd = url.indexOf('://') + 3;
      let rest = url.slice(schemeEnd);
      const slash = rest.search(/[/\\?#]/);
      const authority = slash >= 0 ? rest.slice(0, slash) : rest;
      const at = authority.lastIndexOf('@');
      if (at >= 0) rest = '[REDACTED]@' + rest.slice(at + 1);
      const qf = rest.search(/[?#]/);
      if (qf >= 0) rest = rest.slice(0, qf) + '[REDACTED]';
      return url.slice(0, schemeEnd) + rest;
    })
    .replace(/(?<![^\s@:/'"`<>])[^\s@:/'"`<>]+:[^\s@:/'"`<>]+@/g, '[REDACTED]@')
    .replace(/((?:Authorization|Proxy-Authorization)\s*:\s*)(?:(?:Basic|Bearer|Digest|Token|ApiKey)\s+)?[^\r\n]+/gi, (m, prefix) => {
      const scheme = /^(?:Basic|Bearer|Digest|Token|ApiKey)\s+/i.exec(m.slice(prefix.length));
      return scheme ? `${prefix}${scheme[0]}[REDACTED]` : `${prefix}[REDACTED]`;
    })
    .replace(/((?:Set-)?Cookie\s*:\s*)[^\r\n]+/gi, '$1[REDACTED]')
    .replace(/((?:X-Api-Key|Api-Key)\s*:\s*)[^\r\n]+/gi, '$1[REDACTED]')
    .replace(/([?&](?:token|access_token|auth|key|api_key|apikey|secret|client_secret|password|passwd|pwd|sig|signature|jwt|session|security_token)=)[^&\s'"`<>#]+/gi, '$1[REDACTED]')
    .replace(/(^|[\s'"`(\[,;]|--)((?:token|access_token|api_key|apikey|client_secret|password|passwd|pwd|secret|sig|signature|jwt|x-amz-signature|x-amz-credential|x-amz-security-token)=)[^\s&'"`<>#,;\])]+/gi, '$1$2[REDACTED]')
    .replace(/(file:\/\/)[^\s'"`<>)]+/gi, '$1[REDACTED]')
    .replace(/(,\s*[a-z]{2,16}\s+|->\s+)'(?:\/|[A-Za-z]:[\\/])(?:[^'\r\n]|'(?![\r\n]|$| -> '|[,;.)\]]))*(?:'|(?=\r|\n|$))/gi, "$1'[PATH]'");
}

async function inspect(file, expectedLength) {
  if (expectedLength !== undefined) {
    check(Number.isSafeInteger(expectedLength) && expectedLength > 0, 'Unexpected length for ' + basename(file));
  }
  const before = await stat(file);
  const valid = expectedLength === undefined
    ? before.size > 0n && before.size <= BigInt(maxManifestBytes)
    : before.size === BigInt(expectedLength);
  check(before.isFile() && before.nlink === 1n && valid, 'Unexpected input ' + basename(file));
  const fd = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  let hasError = false;
  try {
    const id = stamp(before);
    const openedStat = await fd.stat({ bigint: true });
    check(openedStat.isFile() && openedStat.nlink === 1n && stamp(openedStat) === id, 'Input changed while opening');
    let data, sha;
    if (expectedLength === undefined) {
      const chunks = [];
      let total = 0;
      const limit = maxManifestBytes;
      const block = Buffer.allocUnsafe(Math.min(64 * 1024, limit + 1));
      while (true) {
        const { bytesRead } = await fd.read(block, 0, Math.min(block.length, limit + 1 - total), null);
        if (bytesRead === 0) break;
        total += bytesRead;
        check(total <= limit, 'Input grew beyond limit ' + basename(file));
        chunks.push(Buffer.from(block.subarray(0, bytesRead)));
      }
      data = Buffer.concat(chunks, total);
      sha = hash(data);
    } else {
      const digest = createHash('sha256');
      const block = Buffer.allocUnsafe(1024 * 1024);
      let offset = 0;
      while (offset < expectedLength) {
        const { bytesRead } = await fd.read(block, 0, Math.min(block.length, expectedLength - offset), offset);
        check(bytesRead > 0, 'Incomplete read of ' + basename(file));
        digest.update(block.subarray(0, bytesRead));
        offset += bytesRead;
      }
      sha = digest.digest('hex');
    }
    const afterFd = await fd.stat({ bigint: true });
    const afterPath = await stat(file);
    check(afterFd.isFile() && afterFd.nlink === 1n && stamp(afterFd) === id &&
      afterPath.isFile() && afterPath.nlink === 1n && stamp(afterPath) === id,
      'Input changed during verification');
    return { data, sha, stamp: id };
  } catch (err) {
    hasError = true;
    throw err;
  } finally {
    try { await fd.close(); } catch (closeErr) { if (!hasError) throw closeErr; }
  }
}

async function main(args) {
  check(Array.isArray(args) && args.length === 2 &&
    args.every(a => typeof a === 'string' && a.length > 0 && !a.includes('\0')),
    'Usage: node tools/seal-rock-trees.mjs ARCHIVE_DIRECTORY NEW_PRIVATE_RECEIPT');
  let root;
  try { root = await realpath(args[0]); }
  catch { throw new Error('Archive directory is invalid or unavailable'); }
  check((await stat(root)).isDirectory(), 'Archive directory is invalid or unavailable');
  const output = resolve(args[1]);
  let parent;
  try { parent = await realpath(dirname(output)); }
  catch { throw new Error('Use a separate, existing directory for the private receipt'); }
  const rel = relative(root, join(parent, basename(output)));
  check(sameRealPath(dirname(output), parent) && (isAbsolute(rel) || rel.startsWith('..' + sep)),
    'Use a separate, existing directory for the private receipt');
  check(await stat(output).then(() => false, err => err?.code === 'ENOENT'),
    'Choose a new receipt path. Existing files are never replaced.');

  const ensureRoot = async () => {
    let current;
    try { current = await realpath(root); }
    catch { throw new Error('Archive directory is invalid or unavailable'); }
    check(current === root && (await stat(root)).isDirectory(), 'Archive directory is invalid or unavailable');
  };

  const inventory = [];
  let pack;
  for (const name of manifests) {
    await ensureRoot();
    const { sha, data } = await inspect(join(root, name));
    inventory.push([name, sha]);
    if (name === manifests[0]) {
      try { pack = parseUniqueJson(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(data)); }
      catch { throw new Error('Unrecognized HD archive set'); }
    }
  }
  check(pack && typeof pack === 'object' && !Array.isArray(pack) &&
    Array.isArray(pack.shards) && pack.shards.length === 10, 'Expected ten archives');
  for (const s of pack.shards) {
    check(s && typeof s === 'object' && !Array.isArray(s) &&
      typeof s.filename === 'string' && (s.sha256 === undefined || typeof s.sha256 === 'string'), 'Invalid shard entry');
    inventory.push([s.filename, s.sha256 ?? '']);
  }
  check(hash(inventory.map(([name, sha]) => sha + '  ' + name + '\n').join('')) === release,
    'Unrecognized HD archive set');

  const files = {};
  for (const [index, shard] of pack.shards.entries()) {
    const name = 'akilleez_hd_pbr_orm_' + String(index + 1).padStart(2, '0') + '.tre';
    check(shard.filename === name && shard.verify_tre?.ok === true, 'Unexpected archive order');
    await ensureRoot();
    const { stamp, sha } = await inspect(join(root, name), shard.bytes);
    check(sha === shard.sha256, 'Digest mismatch in ' + name);
    files[name] = { stamp, sha };
    console.log('Verified', name);
  }
  await ensureRoot();
  for (const [name, entry] of Object.entries(files)) {
    const cur = await stat(join(root, name));
    check(cur.isFile() && cur.nlink === 1n && stamp(cur) === entry.stamp, 'Archive changed during verification');
  }
  let pendingReceipt = null;
  let createdStamp = null;
  let pendingFd = null;
  const onSignal = signal => {
    if (pendingReceipt) {
      try {
        let expectedStamp = createdStamp;
        if (pendingFd !== null) {
          try { expectedStamp = stamp(fstatSync(pendingFd, { bigint: true })); } catch {}
        }
        const current = lstatSync(pendingReceipt, { bigint: true });
        if (current.isFile() && current.nlink === 1n &&
            (expectedStamp ? stamp(current) === expectedStamp : current.size === 0n)) {
          unlinkSync(pendingReceipt);
        }
      } catch {}
    }
    process.exit(signal === 'SIGINT' ? 130 : 143);
  };
  process.on('SIGINT', onSignal);
  process.on('SIGTERM', onSignal);
  try {
    let currentParent;
    try { currentParent = await realpath(dirname(output)); }
    catch { throw new Error('Use a separate, existing directory for the private receipt'); }
    check(currentParent === parent, 'Use a separate, existing directory for the private receipt');
    const file = await open(output, 'wx', 0o600);
    pendingReceipt = output;
    pendingFd = file.fd;
    let sealed = false;
    try {
      createdStamp = stamp(await file.stat({ bigint: true }));
      try {
        await file.writeFile(JSON.stringify({ version: 1, root, files }, null, 2));
      } finally {
        try { createdStamp = stamp(await file.stat({ bigint: true })); } catch {}
      }
      await file.sync();
      const written = await file.stat({ bigint: true });
      check(written.isFile() && written.nlink === 1n, 'Receipt changed while writing');
      createdStamp = stamp(written);
      await ensureRoot();
      // Exercise the same reader used by the gateway, including its member hashes.
      const read = selectRockSource({ SWG_HD_ROCK_ORM_TRE_ROOT: root, SWG_HD_ROCK_ORM_TRE_SEAL: output });
      for (const id of ['lg', 'm', 'm_a1', 'sm'])
        check(read('w4_rock_endr_mossyrock_' + id + '_l0')?.length === 5592560,
          'The reader rejected the receipt. Keep this set disabled and check archive identity.');
      const beforeChmod = await file.stat({ bigint: true });
      const diskBeforeChmod = await stat(output);
      check(beforeChmod.isFile() && beforeChmod.nlink === 1n && stamp(beforeChmod) === createdStamp &&
        diskBeforeChmod.isFile() && diskBeforeChmod.nlink === 1n && stamp(diskBeforeChmod) === createdStamp,
        'Receipt changed during verification');
      try {
        await file.chmod(0o400);
      } finally {
        try { createdStamp = stamp(await file.stat({ bigint: true })); } catch {}
      }
      sealed = true;
    } finally {
      if (!sealed) {
        try { createdStamp = stamp(await file.stat({ bigint: true })); } catch {}
      }
      pendingFd = null;
      if (sealed) await file.close();
      else {
        try { await file.close(); } catch {}
      }
    }
    pendingReceipt = null;
    createdStamp = null;
  } catch (err) {
    if (pendingReceipt && createdStamp) {
      try {
        const current = lstatSync(pendingReceipt, { bigint: true });
        if (current.isFile() && current.nlink === 1n && stamp(current) === createdStamp) {
          await unlink(pendingReceipt);
        }
      } catch {}
    } else if (pendingReceipt) {
      try {
        const current = lstatSync(pendingReceipt, { bigint: true });
        if (current.isFile() && current.nlink === 1n && current.size === 0n) {
          await unlink(pendingReceipt);
        }
      } catch {}
    }
    throw err;
  } finally {
    process.off('SIGINT', onSignal);
    process.off('SIGTERM', onSignal);
  }
  console.log('Verified all four rock materials. Keep the receipt private.');
}

const isMain = import.meta.main ?? (() => {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
})();
if (isMain) {
  main(process.argv.slice(2)).catch(err => {
    console.error(redactSecrets(err?.message ?? String(err)));
    process.exitCode = 1;
  });
}
