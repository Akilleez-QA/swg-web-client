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
  check(exact(index, ['version', 'tag', 'files']) && index.version === 2 &&
    Array.isArray(index.files) && index.files.length <= 1024);
  const group = archives.get(index.tag);
  check(group && Buffer.byteLength(JSON.stringify(index)) <= 524288);
  let total = 0;
  const ranges = new Map();
  const files = index.files.map(row => {
    check(exact(row, ['name', 'bytes', 'sha256', 'archive', 'offset', 'packed', 'method']));
    const { name, bytes, sha256, archive, offset, packed, method } = row;
    const pack = group.find(item => item.name === archive);
    check(pack && Number.isSafeInteger(offset) && offset >= 36 &&
      Number.isSafeInteger(packed) && packed >= 1 && packed <= 4194304 &&
      offset <= pack.bytes - packed && (total += packed) <= 33554432 &&
      (method === 2 || (method === 0 && packed === bytes)));
    const url = 'https://github.com/Akilleez-QA/swg-web-client/releases/download/' + index.tag + '/' + pack.name;
    ranges.set(name, { url, total: pack.bytes, offset, packed, method, bytes, sha256 });
    return { name, bytes, sha256 };
  });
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
  const out = Buffer.alloc(length !== null ? Number(length) : limit);
  let offset = 0;
  try {
    signal?.throwIfAborted();
    for await (const chunk of response.body) {
      signal?.throwIfAborted();
      check(chunk instanceof Uint8Array && chunk.byteLength <= out.length - offset);
      out.set(chunk, offset);
      offset += chunk.byteLength;
    }
    check(offset > 0 && (length === null || offset === Number(length)));
    return out.subarray(0, offset);
  } catch (error) {
    await response.body?.cancel().catch(() => {});
    throw error;
  }
}

// GitHub redirects asset reads to short-lived signed CDN URLs. Never log or
// persist those URLs, send credentials, follow an off-site redirect or treat
// a full archive as a partial response.
export async function readReleaseMember(request, range, signal) {
  const { offset, packed, bytes, total, method, sha256 } = range;
  check(Number.isSafeInteger(offset) && offset >= 36 &&
    Number.isSafeInteger(packed) && packed >= 1 && packed <= 4194304 &&
    Number.isSafeInteger(bytes) && bytes >= 1 && bytes <= 4194304 &&
    Number.isSafeInteger(total) && offset <= total - packed &&
    (method === 2 || (method === 0 && packed === bytes)) &&
    typeof sha256 === 'string' && /^[a-f0-9]{64}$/.test(sha256));
  const interval = offset + '-' + (offset + packed - 1);
  let url = new URL(range.url);
  check(url.protocol === 'https:' && !url.username && !url.password && !url.port &&
    !url.hash && url.hostname === 'github.com');
  for (let hop = 0; hop <= 3; hop++) {
    signal?.throwIfAborted();
    const response = await request(url, {
      cache: 'no-store', credentials: 'omit', redirect: 'manual', signal,
      headers: { 'Accept-Encoding': 'identity', Range: 'bytes=' + interval },
    });
    if (redirectCodes.includes(response.status)) {
      await response.body?.cancel();
      const to = response.headers.get('location');
      check(to && !response.redirected);
      url = new URL(to, url);
      check(url.protocol === 'https:' && !url.username && !url.password && !url.port &&
        !url.hash && cdns.has(url.hostname));
      continue;
    }
    if (response.status !== 206 || response.headers.get('content-range') !== 'bytes ' + interval + '/' + total) {
      await response.body?.cancel();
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