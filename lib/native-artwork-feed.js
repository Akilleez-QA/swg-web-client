import { parseReleaseIndex, readBody, readReleaseMember } from './native-release-artwork.js';
import { parseArtwork } from './native-artwork.js';
import { cacheArtwork, feedDirectory } from './native-artwork-store.js';

async function fetchBytes(request, url, limit, signal) {
  signal?.throwIfAborted();
  const response = await request(url, {
    signal, cache: 'no-store', credentials: 'omit', redirect: 'error',
    headers: { 'Accept-Encoding': 'identity' },
  });
  if (response.status !== 200) {
    await response.body?.cancel();
    throw Error('Unexpected artwork response.');
  }
  return readBody(response, limit, signal);
}

// Only a local operator may set the feed. URLs in game files, launch requests,
// server packets and asset metadata cannot specify arbitrary download URLs.
export function createArtworkFeed(app, source, request = fetch) {
  let base;
  try {
    if (typeof source !== 'string') throw Error();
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
      let ranges;
      await cacheArtwork(directory, async () => {
        const index = await fetchBytes(request, new URL('active.json', base), 524288,
          AbortSignal.any([deadline, AbortSignal.timeout(8000)]));
        const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(index);
        const data = JSON.parse(text);
        let candidate;
        if (data?.version === 2) {
          ({ selection: candidate, ranges } = parseReleaseIndex(data));
        } else candidate = parseArtwork(text);
        admit(candidate.files);
        return candidate;
      }, row => ranges
        ? readReleaseMember(request, ranges.get(row.name), deadline)
        : fetchBytes(request, new URL('blobs/' + row.sha256, base), row.bytes, deadline));
      return { directory, status: 'current' };
    } catch {
      // The gateway will check the last selection before serving a byte.
      return { directory, status: 'offline' };
    }
  };
}
