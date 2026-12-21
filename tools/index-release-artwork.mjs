#!/usr/bin/env node
// Print a metadata-only selection from an installed HD release.
// node tools/index-release-artwork.mjs --library /absolute/receipt.json texture/panel.dds
import { createHash } from 'node:crypto';
import { isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { openLibrary } from '../lib/hd-library.js';
import { release } from '../lib/hd-release.js';
import { checkArtwork } from '../lib/native-artwork.js';

const member = /^(?:texture\/[a-z0-9_-]+\.dds|appearance\/(?:[a-z0-9_-]+\/)*[a-z0-9_-]+\.msh)$/;
const maxFile = 4 * 1024 * 1024, maxTotal = 32 * 1024 * 1024;
const usage = 'Use --library ABSOLUTE_RECEIPT FILE [FILE ...]';

function redactSecrets(text) {
  return String(text ?? '')
    .replace(/([a-z][a-z0-9+.-]*:\/\/)[^/\s'"`<>]*@/gi, '$1[REDACTED]@')
    .replace(/([a-z][a-z0-9+.-]*:\/\/[^\s'"`<>?#]+)[?#][^\s'"`<>]*/gi, '$1[REDACTED]')
    .replace(/([^\s@:/'"`<>]+:[^\s@:/'"`<>]+@)/g, '[REDACTED]@')
    .replace(/((?:Authorization|Proxy-Authorization)\s*:\s*(?:Basic|Bearer|Digest|token)\s+)\S+/gi, '$1[REDACTED]')
    .replace(/((?:Set-)?Cookie\s*:\s*)[^\r\n]+/gi, '$1[REDACTED]')
    .replace(/([?&](?:token|access_token|auth|key|secret|password|sig|signature)=)[^&\s'"`<>#]+/gi, '$1[REDACTED]')
    .replace(/(file:\/\/)[^\s'"`<>)]+/gi, '$1[REDACTED]')
    .replace(/(,\s*[a-z]{2,16}\s+)'(?:\/|[A-Za-z]:\\)[^']*'/gi, "$1'[PATH]'");
}

// A test may supply a miniature catalog. The CLI always uses the shipped one.
export function indexReleaseArtwork(options, catalog = release) {
  if (!options || typeof options !== 'object' || Array.isArray(options)) throw Error(usage);
  const { library, names } = options;
  if (typeof library !== 'string' || library.includes('\0') || !isAbsolute(library) ||
      !Array.isArray(names) || !names.length || names.length > 1024) throw Error(usage);
  if (!catalog || typeof catalog !== 'object' || Array.isArray(catalog)) throw Error('Unexpected release tag.');
  if (new Set(names).size !== names.length ||
      Array.from(names).some(name => typeof name !== 'string' || name.length >= 260 || !member.test(name)))
    throw Error('Use unique lowercase texture DDS or appearance MSH paths.');
  const source = openLibrary(library, catalog);
  if (!source) throw Error('Missing HD library receipt.');
  const key = source.status?.library === 'starter' ? 'starterTag' : 'tag';
  const tag = catalog[key];
  if (tag !== release[key]) throw Error('Unexpected release tag.');

  let total = 0, stored = 0;
  const files = [...names].sort().map(name => {
    const info = source.memberInfo(name);
    if (!info) throw Error('Missing from the installed HD library: ' + name);
    const { archive, length: bytes, offset, packed, method } = info;
    if (!Number.isSafeInteger(bytes) || !Number.isSafeInteger(packed) ||
        !Number.isSafeInteger(offset) || offset < 0 ||
        bytes < 36 || bytes > maxFile || packed < 1 || packed > maxFile ||
        (total += bytes) > maxTotal || (stored += packed) > maxTotal)
      throw Error('Artwork budget exceeded at ' + name);
    const hit = source.read(name);
    if (!hit || hit.archive !== archive || !(hit.bytes instanceof Uint8Array) || hit.bytes.length !== bytes)
      throw Error('The HD library changed during indexing.');
    checkArtwork(name, hit.bytes);
    const sha256 = createHash('sha256').update(hit.bytes).digest('hex');
    return { name, bytes, sha256, archive, offset, packed, method };
  });
  if (source.check()) throw Error('The HD library changed during indexing.');
  const index = { version: 2, tag, files };
  if (Buffer.byteLength(JSON.stringify(index)) > 524288) throw Error('Artwork index too large.');
  return index;
}

if (import.meta.main ?? (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))) {
  try {
    const { values, positionals } = parseArgs({
      options: { library: { type: 'string', multiple: true } }, allowPositionals: true,
    });
    if (values.library?.length !== 1) throw Error(usage);
    const index = indexReleaseArtwork({ library: values.library[0], names: positionals });
    process.stdout.write(JSON.stringify(index));
  } catch (error) {
    console.error(error?.code || error instanceof SyntaxError ? 'Could not read the release or its arguments.' : redactSecrets(error?.message ?? 'Could not read the release or its arguments.'));
    process.exitCode = 1;
  }
}
