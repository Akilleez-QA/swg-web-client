// A version 2 index is a recipe for existing public release members.
// It has no field for an arbitrary download URL. A publisher supplies the
// selected member hashes, offsets and sizes. The client supplies the origin,
// supported tags, allowed archive names and exact total archive lengths.
import { createHash } from 'node:crypto';
import { inflateSync } from 'node:zlib';
import { release } from './hd-release.js';
import { parseArtwork } from './native-artwork.js';

const freezePack = item => Object.freeze({ name: item.name, bytes: item.bytes });
const archives = new Map([
  [release.tag, [...release.core, ...release.materials].map(freezePack)],
  [release.starterTag, release.starter.map(freezePack)],
]);
const cdns = new Set(['release-assets.githubusercontent.com', 'objects.githubusercontent.com']);
const redirectCodes = [301, 302, 303, 307, 308];
function check(ok) {
  if (!ok) throw Error('Invalid artwork release index or member.');
}
function exact(v, keys) {
  return v !== null && typeof v === 'object' && !Array.isArray(v) &&
    Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k));
}

export function parseReleaseIndex(index) {
  check(exact(index, ['version', 'tag', 'files']));
  const { version, tag, files: rawFiles } = index;
  check(version === 2 && Array.isArray(rawFiles) && rawFiles.length <= 1024);
  const group = archives.get(tag);
  check(group);
  let total = 0;
  const ranges = new Map();
  const files = [];
  const rawRows = [];
  for (let i = 0; i < rawFiles.length; i++) {
    const row = rawFiles[i];
    check(exact(row, ['name', 'bytes', 'sha256', 'archive', 'offset', 'packed', 'method']));
    const { name, bytes, sha256, archive, offset, packed, method } = row;
    check(typeof name === 'string' && name.length < 260 &&
      typeof sha256 === 'string' && /^[a-f0-9]{64}$/.test(sha256) &&
      typeof archive === 'string' &&
      Number.isSafeInteger(bytes) && bytes >= 1 && bytes <= 4194304);
    const pack = group.find(item => item.name === archive);
    check(pack && Number.isSafeInteger(offset) && offset >= 36 &&
      Number.isSafeInteger(packed) && packed >= 1 && packed <= 4194304 &&
      offset <= pack.bytes - packed && (total += packed) <= 33554432 &&
      (method === 2 || (method === 0 && packed === bytes)));
    const url = 'https://github.com/Akilleez-QA/swg-web-client/releases/download/' + tag + '/' + pack.name;
    ranges.set(name, { url, total: pack.bytes, offset, packed, method, bytes, sha256 });
    files.push({ name, bytes, sha256 });
    rawRows.push({ name, bytes, sha256, archive, offset, packed, method });
  }
  check(Buffer.byteLength(JSON.stringify({ version: 2, tag, files: rawRows })) <= 524288);
  // Share the complete name, ordering, digest, count and decoded byte
  // validation with the local publisher before issuing the first range.
  return { selection: parseArtwork(JSON.stringify({ version: 1, files })), ranges };
}

export async function readBody(response, limit, signal) {
  const length = response.headers.get('content-length');
  if (!Number.isSafeInteger(limit) || limit < 1 || !response.body || response.redirected ||
      ![null, 'identity'].includes(response.headers.get('content-encoding')) ||
      (length !== null && (!/^[1-9][0-9]*$/.test(length) || Number(length) > limit))) {
    await response.body?.cancel().catch(() => {});
    throw Error('Unexpected artwork response.');
  }
  if (signal?.aborted) {
    await response.body?.cancel().catch(() => {});
    signal.throwIfAborted();
  }
  const out = Buffer.alloc(length !== null ? Number(length) : limit);
  const reader = typeof response.body.getReader === 'function' ? response.body.getReader() : null;
  let cancelled = false;
  const cancelBody = async reason => {
    if (cancelled) return;
    cancelled = true;
    try { await (reader ? reader.cancel(reason) : response.body?.cancel(reason)); }
    catch {}
  };
  const onAbort = () => { void cancelBody(signal.reason); };
  signal?.addEventListener('abort', onAbort, { once: true });
  let offset = 0;
  try {
    signal?.throwIfAborted();
    const append = chunk => {
      signal?.throwIfAborted();
      check(chunk instanceof Uint8Array && chunk.byteLength <= out.length - offset);
      out.set(chunk, offset);
      offset += chunk.byteLength;
    };
    if (reader) {
      for (;;) {
        const { done, value } = await reader.read();
        signal?.throwIfAborted();
        if (done) break;
        append(value);
      }
    } else {
      for await (const chunk of response.body) append(chunk);
    }
    check(offset > 0 && (length === null || offset === Number(length)));
    return out.subarray(0, offset);
  } catch (error) {
    await cancelBody(error);
    throw error;
  } finally {
    signal?.removeEventListener('abort', onAbort);
    try { reader?.releaseLock(); } catch {}
  }
}

// GitHub redirects asset reads to short-lived signed CDN URLs. Never log or
// persist those URLs, send credentials, follow an off-site redirect or treat
// a full archive as a partial response.
export async function readReleaseMember(request, range, signal) {
  check(range !== null && typeof range === 'object');
  const { offset, packed, bytes, total, method, sha256 } = range;
  check(Number.isSafeInteger(offset) && offset >= 36 &&
    Number.isSafeInteger(packed) && packed >= 1 && packed <= 4194304 &&
    Number.isSafeInteger(bytes) && bytes >= 1 && bytes <= 4194304 &&
    Number.isSafeInteger(total) && offset <= total - packed &&
    (method === 2 || (method === 0 && packed === bytes)) &&
    typeof sha256 === 'string' && /^[a-f0-9]{64}$/.test(sha256));
  const interval = offset + '-' + (offset + packed - 1);
  let url;
  try { url = new URL(range.url); } catch { check(false); }
  check(url.protocol === 'https:' && !url.username && !url.password && !url.port &&
    !url.hash && !url.href.includes('#') && url.hostname === 'github.com');
  for (let hop = 0; hop <= 3; hop++) {
    signal?.throwIfAborted();
    const response = await request(url, {
      cache: 'no-store', credentials: 'omit', redirect: 'manual', signal,
      headers: { 'Accept-Encoding': 'identity', Range: 'bytes=' + interval },
    });
    if (redirectCodes.includes(response.status)) {
      await response.body?.cancel().catch(() => {});
      signal?.throwIfAborted();
      const to = response.headers.get('location');
      check(to && !response.redirected);
      try { url = new URL(to, url); } catch { check(false); }
      check(url.protocol === 'https:' && !url.username && !url.password && !url.port &&
        !url.hash && !url.href.includes('#') && cdns.has(url.hostname));
      continue;
    }
    if (response.status !== 206 || response.redirected ||
        response.headers.get('content-range') !== 'bytes ' + interval + '/' + total) {
      await response.body?.cancel().catch(() => {});
      throw Error('Wrong release range.');
    }
    const raw = await readBody(response, packed, signal);
    check(raw.length === packed);
    let data = raw;
    if (method === 2) {
      const result = inflateSync(raw, { maxOutputLength: bytes, info: true });
      check(result.engine.bytesWritten === packed);
      data = result.buffer;
    }
    check(data.length === bytes && createHash('sha256').update(data).digest('hex') === sha256);
    return data;
  }
  throw Error('Too many release redirects.');
}