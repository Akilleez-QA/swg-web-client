// HD packs built on the player's computer from our recipes and their own game files (SWG_HD_RECIPES=1 only).
// The gateway shows what is missing before the game starts. Nothing is downloaded until the player presses
// Start, and only recipe files named in the pinned catalog, from our release address, are fetched; each one is
// checked against its pinned SHA-256 before it is used. Packs are built by lib/hd-recipe.js into the game folder.
import { constants, closeSync, fstatSync, lstatSync, mkdirSync, openSync, readSync, renameSync, statfsSync, unlinkSync,
  writeSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { isAbsolute, join } from 'node:path';
import { buildFromRecipe, partialNote } from './hd-recipe.js';
import { parseUniqueJson } from './native-artwork.js';

export const releaseBase = 'https://github.com/Akilleez-QA/swg-web-client/releases/download/';
// GitHub answers a release download with a redirect to its own download hosts.
const downloadHosts = new Set(['github.com', 'objects.githubusercontent.com', 'release-assets.githubusercontent.com']);
const spare = 2 ** 30;
const packName = /^akilleez_hd_[a-z0-9_]{1,48}\.tre$/;
const recipeFile = /^akilleez_hd_[a-z0-9_]{1,48}\.recipe$/;
const tagName = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const hex64 = v => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v);
const size = v => Number.isSafeInteger(v) && v > 0 && v < 2 ** 31;

// Refuses a catalog that is not exactly what this version understands.
export function checkCatalog(catalog) {
  const ok = catalog && typeof catalog === 'object' && typeof catalog.tag === 'string' && tagName.test(catalog.tag) &&
    Array.isArray(catalog.packs) && catalog.packs.length > 0 && catalog.packs.length <= 64 &&
    catalog.packs.every(p => p && typeof p.name === 'string' && packName.test(p.name) && size(p.bytes) && hex64(p.sha256) &&
      p.recipe && typeof p.recipe.name === 'string' && recipeFile.test(p.recipe.name) && size(p.recipe.bytes) && hex64(p.recipe.sha256)) &&
    new Set(catalog.packs.map(p => p.name)).size === catalog.packs.length &&
    new Set(catalog.packs.map(p => p.recipe.name)).size === catalog.packs.length;
  if (!ok) throw Error('The HD pack catalog is not valid.');
  return catalog;
}

const sizeOf = path => {
  try { const st = lstatSync(path); return st.isFile() && st.nlink === 1 ? st.size : -1; } catch { return -1; }
};
const gib = n => (n / 2 ** 30).toFixed(n >= 10 * 2 ** 30 ? 0 : 1) + ' GB';
const mib = n => (n >= 2 ** 30 ? gib(n) : Math.max(1, Math.round(n / 2 ** 20)) + ' MB');
const plainSpace = (need, free) => 'There is not enough free disk space: the HD packs need ' + gib(need) +
  ' (including 1 GB spare) and ' + gib(Math.max(0, free)) + ' is free. Free up space, then press Start again.';

function hashFile(path) {
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const digest = createHash('sha256'), buffer = Buffer.allocUnsafe(4 * 1024 * 1024), total = fstatSync(fd).size;
    for (let at = 0; at < total;) {
      const n = readSync(fd, buffer, 0, Math.min(buffer.length, total - at), at);
      if (!n) break;
      digest.update(buffer.subarray(0, n)); at += n;
    }
    return digest.digest('hex');
  } finally { closeSync(fd); }
}

class Paused extends Error {}

// Where built packs go: the HD library's folder (hd-library.json 'root') when one is installed, else `fallback`.
// The game folder itself is never written.
export function packFolder(libraryFile, fallback) {
  return () => {
    try {
      const fd = openSync(libraryFile, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
      try {
        const st = fstatSync(fd);
        if (st.isFile() && st.size <= 65536) {
          const raw = Buffer.allocUnsafe(st.size);
          for (let p = 0; p < raw.length;) { const n = readSync(fd, raw, p, raw.length - p, p); if (!n) break; p += n; }
          const root = parseUniqueJson(raw.toString('utf8'))?.root;
          if (typeof root === 'string' && isAbsolute(root)) return root;
        }
      } finally { closeSync(fd); }
    } catch {}
    return fallback;
  };
}

// catalog: pinned packs; workDir: where recipes are downloaded (never the game folder); packDir(folder): where the
// gateway reads HD packs for that game folder, which is where they are built.
export function createHdPacks({ catalog, workDir, packDir = folder => folder, fetcher = globalThis.fetch,
  freeBytes = dir => { const s = statfsSync(dir, { bigint: true }); return Number(s.bavail * s.bsize); },
  build = buildFromRecipe } = {}) {
  checkCatalog(catalog);
  if (typeof workDir !== 'string' || !isAbsolute(workDir)) throw Error('The HD pack work folder must be a full path.');
  const verified = new Map(); // pack path -> "size:mtime" of a file whose SHA-256 matched
  let job = null; // { folder, pack, phase, done, total, abort }
  let paused = false, message = '', problem = '';
  const notes = []; // plain notes about packs built without some files
  const live = new Map(); // pack name -> { phase, done, total }

  const packState = (folder, p) => {
    const target = join(packDir(folder), p.name);
    const have = sizeOf(target);
    if (have === p.bytes) return { state: 'ready' };
    const note = have >= 0 && partialNote(target);
    if (note) return { state: 'partial', skipped: note.skipped };
    if (have >= 0) return { state: 'other' };
    if (sizeOf(target + '.part') >= 0) return { state: 'interrupted' };
    return { state: 'missing' };
  };
  const recipeHave = p => {
    const full = sizeOf(join(workDir, p.recipe.name));
    if (full === p.recipe.bytes) return full;
    return Math.max(0, Math.min(p.recipe.bytes, sizeOf(join(workDir, p.recipe.name + '.download'))));
  };

  function status(folder) {
    const packs = catalog.packs.map(p => {
      const s = packState(folder, p);
      const running = job?.pack === p.name ? live.get(p.name) : null;
      const partBytes = s.state === 'interrupted' ? Math.max(0, sizeOf(join(packDir(folder), p.name + '.part'))) : 0;
      const built = s.state === 'ready' || s.state === 'partial';
      return { name: p.name, bytes: p.bytes, state: running ? running.phase : s.state,
        ...(s.skipped && { left: s.skipped.length, leftNames: s.skipped.slice(0, 5) }),
        download: { bytes: p.recipe.bytes, done: built ? p.recipe.bytes : recipeHave(p) },
        build: { bytes: p.bytes, done: built ? p.bytes : running?.phase === 'building' ? running.done : partBytes } };
    });
    const open = packs.filter(p => p.state !== 'ready' && p.state !== 'partial');
    const downloadLeft = open.reduce((n, p) => n + p.download.bytes - p.download.done, 0);
    const diskNeed = open.length ? open.reduce((n, p) => n + p.bytes - p.build.done + p.download.bytes - p.download.done, 0) + spare : 0;
    let free = null;
    try { free = freeBytes(packDir(folder)); } catch { try { free = freeBytes(folder); } catch {} }
    return {
      state: job ? 'working' : paused ? 'paused' : problem ? 'stopped' : open.length ? 'missing' : 'ready',
      packs, missing: open.length, downloadLeft, downloadText: mib(downloadLeft), diskNeed, diskText: gib(diskNeed),
      free, freeText: free === null ? '' : gib(free), message: job ? message : problem || message,
    };
  }

  // True while any pack is not built, so the page is offered before the game.
  const needed = folder => catalog.packs.some(p => !['ready', 'partial'].includes(packState(folder, p).state));

  async function download(p, signal) {
    const done = join(workDir, p.recipe.name), part = done + '.download';
    if (sizeOf(done) === p.recipe.bytes) {
      const key = done + ':' + lstatSync(done).mtimeMs;
      if (verified.get(done) === key || hashFile(done) === p.recipe.sha256) { verified.set(done, key); return done; }
      unlinkSync(done);
    }
    let have = Math.max(0, sizeOf(part));
    if (have > p.recipe.bytes) { unlinkSync(part); have = 0; }
    if (have < p.recipe.bytes) {
      let url = new URL(catalog.tag + '/' + p.recipe.name, releaseBase), response;
      for (let hop = 0; ; hop++) {
        if (url.protocol !== 'https:' || !downloadHosts.has(url.hostname) || url.href.includes('@') || hop > 5)
          throw Object.assign(Error('download'), { plain: 'The download of ' + p.name + ' was sent to an address that is not ours, so it was stopped.' });
        response = await fetcher(url.href, { redirect: 'manual', signal, credentials: 'omit',
          headers: { 'Accept-Encoding': 'identity', ...(have && { Range: 'bytes=' + have + '-' }) } });
        if (![301, 302, 303, 307, 308].includes(response.status)) break;
        await response.body?.cancel?.().catch?.(() => {});
        url = new URL(response.headers.get('location') ?? '', url);
      }
      const range = response.headers?.get?.('content-range') ?? '';
      if (response.status === 206 && !range.startsWith('bytes ' + have + '-')) {
        try { unlinkSync(part); } catch {}
        throw Object.assign(Error('download'), { plain: 'The download of ' + p.name + ' could not continue where it stopped, so it starts again from the beginning. Press Start.' });
      }
      if (response.status === 200 && have) have = 0;
      else if (response.status !== (have ? 206 : 200))
        throw Object.assign(Error('download'), { plain: 'The download of ' + p.name + ' failed (the server answered ' + response.status + '). Press Start to try again.' });
      const fd = openSync(part, constants.O_WRONLY | constants.O_CREAT | (have ? 0 : constants.O_TRUNC) | (constants.O_NOFOLLOW ?? 0), 0o644);
      try {
        for await (const chunk of response.body) {
          if (have + chunk.length > p.recipe.bytes) throw Object.assign(Error('download'), { plain: 'The download of ' + p.name + ' was larger than expected and was removed. Press Start to download it again.', remove: true });
          for (let at = 0; at < chunk.length;) at += writeSync(fd, chunk, at, chunk.length - at, have + at);
          have += chunk.length;
          live.set(p.name, { phase: 'downloading', done: have, total: p.recipe.bytes });
          if (paused) throw new Paused();
        }
      } catch (error) {
        if (error?.remove) { try { unlinkSync(part); } catch {} }
        throw error;
      } finally { closeSync(fd); }
      if (have !== p.recipe.bytes) throw Object.assign(Error('download'), { plain: 'The download of ' + p.name + ' stopped early. Press Start to continue it.' });
    }
    if (hashFile(part) !== p.recipe.sha256) {
      unlinkSync(part);
      throw Object.assign(Error('download'), { plain: 'The downloaded recipe for ' + p.name + ' was damaged and has been removed. Press Start to download it again.' });
    }
    renameSync(part, done);
    verified.set(done, done + ':' + lstatSync(done).mtimeMs);
    return done;
  }

  async function run(folder) {
    for (const p of catalog.packs) {
      const s = packState(folder, p).state, out = packDir(folder);
      if (s === 'ready' || s === 'partial') continue;
      if (s === 'other') throw Object.assign(Error('other'), { plain: p.name + ' in the HD pack folder is not the released pack. Move it away, then press Start again.' });
      mkdirSync(out, { recursive: true });
      job.pack = p.name;
      const abort = new AbortController();
      job.abort = abort;
      message = 'Downloading the recipe for ' + p.name + '.';
      live.set(p.name, { phase: 'downloading', done: recipeHave(p), total: p.recipe.bytes });
      const recipe = await download(p, abort.signal);
      message = 'Building ' + p.name + ' from your game files.';
      live.set(p.name, { phase: 'building', done: 0, total: p.bytes });
      const result = await build({ recipe, client: folder, out, enabled: true, freeBytes,
        progress: x => { live.set(p.name, { phase: x.phase === 'building' ? 'building' : 'checking', done: x.bytes, total: x.total }); if (paused) throw new Paused(); } });
      if (result.state === 'partial') notes.push(result.message);
      else if (result.bytes !== p.bytes || result.sha256 !== p.sha256)
        throw Object.assign(Error('catalog'), { plain: 'The recipe for ' + p.name + ' does not match this version of the client.' });
      try { unlinkSync(recipe); } catch {}
      live.delete(p.name);
    }
  }

  // Starts (or resumes) the work. Returns at once; poll status().
  function start(folder) {
    if (job) return status(folder);
    paused = false; problem = ''; message = '';
    const before = status(folder);
    if (!before.missing) return before;
    if (before.free !== null && before.free < before.diskNeed) { problem = plainSpace(before.diskNeed, before.free); return status(folder); }
    try { mkdirSync(workDir, { recursive: true }); } catch { problem = 'The HD pack work folder could not be created.'; return status(folder); }
    job = { folder, pack: null, abort: null };
    notes.length = 0;
    job.done = run(folder).then(() => { message = ['All HD packs are built.', ...notes].join(' '); }, error => {
      if (error instanceof Paused || (paused && error?.name === 'AbortError')) { message = 'Paused. Press Start to continue where it stopped.'; return; }
      if (error?.plain) problem = error.plain;
      else if (error?.code === 'space') problem = error.message + ' Free up space, then press Start again.';
      else if (['missing', 'different', 'changed', 'exists', 'mismatch', 'recipe'].includes(error?.code)) problem = error.message;
      else if (error?.name === 'AbortError' || error?.name === 'TypeError') problem = 'The download stopped (no connection?). Press Start to continue it.';
      else problem = 'The HD packs could not be built. Press Start to try again; finished work is kept.';
    }).finally(() => { live.clear(); job = null; });
    return status(folder);
  }

  function pause(folder) {
    if (job) { paused = true; job.abort?.abort(); }
    return status(folder);
  }

  return { status, start, pause, needed, idle: () => job?.done ?? Promise.resolve() };
}
