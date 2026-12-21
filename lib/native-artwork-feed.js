import { parseArtwork } from './native-artwork.js';
import { cacheArtwork, feedDirectory } from './native-artwork-store.js';

async function fetchBytes(request, url, limit, signal) {
  const response = await request(url, {
    signal, cache: 'no-store', credentials: 'omit', redirect: 'error',
    headers: { 'Accept-Encoding': 'identity' },
  });
  const size = response.headers.get('content-length');
  if (response.status !== 200 || !response.body || response.redirected ||
      ![null, 'identity'].includes(response.headers.get('content-encoding')) ||
      (size !== null && (!/^[0-9]+$/.test(size) || Number(size) > limit))) {
    await response.body?.cancel();
    throw Error('Unexpected artwork response.');
  }
  const out = Buffer.alloc(limit);
  let offset = 0;
  for await (const chunk of response.body) {
    if (chunk.byteLength > limit - offset) throw Error('Artwork response too large.');
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  if (!offset || (size !== null && offset !== Number(size))) throw Error('Incomplete artwork response.');
  return out.subarray(0, offset);
}

// Only a local operator may set the feed. URLs in game files, launch requests,
// server packets and asset metadata never select a host or a download path.
export function createArtworkFeed(app, source, request = fetch) {
  let base;
  try {
    base = new URL(source);
    if (base.protocol !== 'https:' || base.username || base.password ||
        base.href.includes('?') || base.href.includes('#')) throw Error();
    if (!base.pathname.endsWith('/')) base.pathname += '/';
  } catch { throw Error('Use an HTTPS artwork directory without credentials, query or fragment.'); }
  return async function update(admit) {
    let directory;
    const deadline = AbortSignal.timeout(45000);
    try {
      directory = feedDirectory(app, base.href);
      await cacheArtwork(directory, async () => {
        const index = await fetchBytes(request, new URL('active.json', base), 524288,
          AbortSignal.any([deadline, AbortSignal.timeout(8000)]));
        const candidate = parseArtwork(new TextDecoder('utf-8', { fatal: true }).decode(index));
        admit(candidate.files);
        return candidate;
      }, ({ sha256, bytes }) => fetchBytes(request, new URL('blobs/' + sha256, base), bytes, deadline));
      return { directory, status: 'current' };
    } catch {
      // The gateway will check the last selection before serving a byte.
      return { directory, status: 'offline' };
    }
  };
}
