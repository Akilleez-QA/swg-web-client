import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { closeSync, constants, fstatSync, lstatSync, statSync, openSync, readdirSync, readSync, realpathSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { readdir, realpath, stat } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve, win32 } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { openLibrary } from './hd-library.js';
import { folderNames, playerArchives, playerSettings } from './player-archives.js';
import { VisualMounts } from './visual-mounts.js';
import { LoginError } from './login.js';
import { parseUniqueJson } from './native-artwork.js';
import { sameRealPath } from './native-cfg-includes.js';

const settings = fileURLToPath(new URL('../game-folders.json', import.meta.url));
const script = fileURLToPath(new URL('../ChooseGameFolder.ps1', import.meta.url));
const MAX_SETTINGS_BYTES = 64 * 1024;
const OPEN_READ = (constants.O_RDONLY ?? 0) | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);
const utf8Fatal = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

function readSettings(file) {
  let before;
  try { before = lstatSync(file, { bigint: true }); }
  catch (error) {
    if (error?.code === 'ENOENT') return undefined;
    throw error;
  }
  if (!before.isFile() || before.nlink !== 1n || before.size > BigInt(MAX_SETTINGS_BYTES)) throw new Error('settings');
  const fd = openSync(file, OPEN_READ);
  let hasError = false;
  try {
    const after = fstatSync(fd, { bigint: true });
    if (!after.isFile() || after.nlink !== 1n || after.dev !== before.dev || after.ino !== before.ino ||
        after.size !== before.size || after.mtimeNs !== before.mtimeNs || after.ctimeNs !== before.ctimeNs) {
      throw new Error('settings');
    }
    const size = Number(after.size);
    const bytes = Buffer.alloc(size);
    for (let pos = 0; pos < size;) {
      const n = readSync(fd, bytes, pos, size - pos, pos);
      if (!n) throw new Error('settings');
      pos += n;
    }
    const done = fstatSync(fd, { bigint: true });
    if (done.nlink !== 1n || done.dev !== before.dev || done.ino !== before.ino ||
        done.size !== before.size || done.mtimeNs !== before.mtimeNs || done.ctimeNs !== before.ctimeNs) {
      throw new Error('settings');
    }
    return utf8Fatal.decode(bytes).replace(/^\uFEFF/, '');
  } catch (error) {
    hasError = true;
    throw error;
  } finally {
    try { closeSync(fd); } catch (closeErr) { if (!hasError) throw closeErr; }
  }
}

async function runWindows(args, signal, timeout, env = process.env) {
  if (process.platform !== 'win32') throw new Error('Windows required');
  if (!process.env.SystemRoot) throw new Error('SystemRoot required');
  const shell = join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const { stdout } = await promisify(execFile)(shell, ['-NoProfile', ...args],
    { windowsHide: true, signal, timeout, encoding: 'utf8', env });
  return stdout.trim();
}

// A fresh Windows runs no .ps1 file under its default execution policy (-File fails), but it does
// run commands. The picker's text is read from this package and run as one command, so the folder
// window opens without changing any setting. The path travels in the environment, never quoted.
export const PICKER_COMMAND = '& ([scriptblock]::Create([IO.File]::ReadAllText($env:SWG_FOLDER_PICKER)))';
function pickFolder(signal) {
  return runWindows(['-STA', '-NonInteractive', '-Command', PICKER_COMMAND], signal, 300000,
    { ...process.env, SWG_FOLDER_PICKER: script });
}

// Explorer's Copy as path can include quotes or the index filename. Windows takes
// a folder on a drive or in a shared folder, \\computer\share\SWG.
// Other systems pass their platform and take one absolute path from the root:
// no dot segments, no backslashes and no leading // (a network path).
const SHARE = /^\\\\[^\\?.][^\\]*\\[^\\]+(?:\\|$)/;
export function installationFolder(value, platform = 'win32') {
  if (typeof value !== 'string' || value.length > 1024 || /[\x00-\x1f\x7f]/.test(value)) return;
  if (platform !== 'win32') {
    const path = value.trim().replace(/^(["'])(.*)\1$/, '$2');
    if (!/^\/(?!\/)/.test(path) || path.includes('\\')) return;
    const parts = path.split('/').filter(Boolean);
    if (parts.some(part => part === '.' || part === '..')) return;
    if (parts.at(-1)?.toLowerCase() === 'sku0_client.toc') parts.pop();
    return '/' + parts.join('/');
  }
  const path = value.trim().replace(/^"(.*)"$/, '$1').replaceAll('/', '\\');
  const share = SHARE.test(path);
  if (!share && !/^[a-z]:\\/i.test(path)) return;
  const parts = path.slice(share ? 2 : 3).split('\\').filter(Boolean);
  if (parts.some(part => part === '.' || part === '..' || /[<>:"|?*]|[ .]$/.test(part) ||
      /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(part))) return;
  if (parts.at(-1)?.toLowerCase() === 'sku0_client.toc') parts.pop();
  if (share) return parts.length < 2 ? undefined : '\\\\' + parts.join('\\');
  return win32.join(path.slice(0, 3), ...parts);
}

// Only enumerate one level at a time. The start page gets directory names
// and a hint about the index, never file listings or archive contents here.
export async function listFolders(folder, signal) {
  try {
    if (folder === undefined || folder === null || folder === '') {
      // Ask Windows for assigned letters without touching disconnected drives.
      // Only this constant expression goes to PowerShell, never a supplied path.
      const drives = await runWindows(['-NonInteractive', '-Command', '[Environment]::GetLogicalDrives()'], signal, 4500);
      return { folder: '', folders: drives.split(/\r?\n/).filter(name => /^[A-Z]:\\$/i.test(name)) };
    }
    if (typeof folder !== 'string' || folder.length > 1024 || /[\x00-\x1f\x7f]/.test(folder)) {
      return { issue: 'folder' };
    }
    const isWinPath = process.platform === 'win32';
    const cleaned = folder.trim().replace(/^"(.*)"$/, '$1');
    let target;
    if (isWinPath) {
      if (cleaned.replaceAll('/', '\\').split('\\').includes('..')) return { issue: 'folder' };
      target = installationFolder(cleaned, 'win32');
      if (!target) return { issue: 'folder' };
    } else {
      if (cleaned.includes('\\') || !isAbsolute(cleaned) || cleaned.split('/').includes('..')) return { issue: 'folder' };
      target = resolve(cleaned);
    }
    target = await realpath(target);
    if (!(await stat(target)).isDirectory()) return { issue: 'folder' };
    const entries = await readdir(target, { withFileTypes: true });
    const linked = entry => { try { return entry.isSymbolicLink() && statSync(join(target, entry.name)).isDirectory(); } catch { return false; } };
    const folders = entries.filter(entry => !/^[.$]/.test(entry.name) && entry.name !== 'System Volume Information' &&
      (entry.isDirectory() || linked(entry)))
      .map(entry => entry.name).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    const index = entries.some(entry => !entry.isDirectory() && ['sku0_client.toc', 'client.cfg'].includes(entry.name.toLowerCase()));
    const parent = isWinPath ? win32.dirname(target) : dirname(target);
    return { folder: target, parent: parent === target ? '' : parent, folders, index };
  } catch { return { issue: (folder === undefined || folder === null || folder === '') ? 'drives' : 'folder' }; }
}

// A folder on a drive, or on Windows also in a share. A network drive resolves to its share.
export function allowedRoot(folder, platform) {
  return platform === 'win32' ? /^[a-z]:\\/i.test(folder) || SHARE.test(folder) : !/^[\\/]{2}/.test(folder);
}

function save(file, config) {
  const temp = file + '.' + randomUUID() + '.tmp';
  try {
    writeFileSync(temp, JSON.stringify(config, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    renameSync(temp, file);
  } catch (error) {
    if (error?.code !== 'EEXIST') {
      try { unlinkSync(temp); } catch {}
    }
    throw error;
  }
}

const HD_SETTINGS = ['custom.cfg', 'remaster_gfx.cfg', 'nextgen.cfg'];
// What the client would do with this folder: rows are the archives its settings files name and that are there.
function startOf(folder) {
  try {
    const names = folderNames(folder);
    if (!names.has('client.cfg')) return { rows: [], detail: 'client.cfg' };
    const { rows, missing, absent } = playerArchives(folder, names, playerSettings(folder, names).files);
    // With HD the game reads custom.cfg too. A folder is refused only if the game would stop with and without it.
    const always = missing.length && HD_SETTINGS.some(name => names.has(name))
      && !playerArchives(folder, names, playerSettings(folder, names, HD_SETTINGS).files).missing.length ? [] : missing;
    const few = list => list.slice(0, 5).join(', ') + (list.length > 5 ? ` and ${list.length - 5} more` : '');
    // files: archives without which the game stops, although others are there.
    return { rows, files: rows.length ? few(always.filter(name => !name.startsWith('akilleez_hd_'))) : '', detail: few([...missing, ...absent]) };
  } catch { return { rows: [] }; }
}
const playable = folder => startOf(folder).rows.length > 0;
const complete = folder => { const start = startOf(folder); return start.rows.length > 0 && !start.files; };

// The folder itself, or the one game folder directly in it or above it.
function gameFolder(folder) {
  if (playable(folder)) return folder;
  let inside = [];
  try {
    inside = readdirSync(folder, { withFileTypes: true }).filter(e => e.isDirectory()).slice(0, 200)
      .map(e => join(folder, e.name)).filter(playable);
  } catch {}
  if (inside.length === 1) return inside[0];
  return !inside.length && playable(dirname(folder)) ? dirname(folder) : folder;
}

// The HD packs the player has: the HD library, or packs in the game folder itself.
const maxMember = 32 * 1024 * 1024;
function hdOverlay(folder) {
  const overlay = openLibrary() ?? new VisualMounts(folder, maxMember);
  return overlay.status.visuals || overlay.status.loose ? overlay : undefined;
}

// The chosen game folder and edition. Any folder the client can start from is accepted. A new choice is
// tested before it replaces the saved one.
export class GameFiles {
  #file;
  #pick;
  #config = {};
  #unsaved = false;
  #state;
  #fallback;
  #loading;
  #retry;
  #generation = 0;
  #overlay;   // the HD packs in use

  constructor({ file = settings, pick = pickFolder, client = process.env.SWG_CLIENT } = {}) {
    this.#file = file;
    this.#pick = pick;
    this.#fallback = client ?? '';
  }

  #failed(issue, detail, folder = '') {
    if (this.#state?.ready) return { ...this.#state, issue, detail };
    return this.#state = { ready: false, issue, detail, folder };
  }

  // Classic unless the player chose HD. HD files on the disk are not a choice.
  #edition() { return this.#config.edition ?? 'historical'; }

  async #open(folder, persist, signal, edition = this.#edition(), { explicit = false, requireSave = false } = {}) {
    this.#generation++;
    if (!folder) return this.#failed('missing');
    if (typeof folder !== 'string' || folder.length > 1024 || /[\x00-\x1f\x7f]/.test(folder) ||
        !allowedRoot(folder, process.platform) || !isAbsolute(folder)) {
      return this.#failed('folder');
    }
    folder = resolve(folder);
    try {
      folder = realpathSync.native(folder);   // a link is followed once, here
      if (!allowedRoot(folder, process.platform) || !lstatSync(folder).isDirectory()) return this.#failed('folder', undefined, folder);
      readdirSync(folder);
      folder = gameFolder(folder);
    } catch { return this.#failed('folder', undefined, folder); }

    const start = startOf(folder);
    if (!start.rows.length) return this.#failed('startup', start.detail, folder);
    if (start.files) return this.#failed('files', start.files, folder);
    if (signal?.aborted) return this.#state;
    let overlay, issue;
    if (edition === 'hd') {
      // Without usable HD packs the game starts with its original artwork.
      try { overlay = hdOverlay(folder); if (!overlay) issue = 'noRemaster'; }
      catch { issue = 'invalidRemaster'; }
      if (issue && explicit) return this.#failed(issue, undefined, folder);
      if (issue) edition = 'historical';
    }
    if (persist) {
      const config = { ...this.#config };
      if (!explicit) config.client = folder;
      if (explicit || config.edition) config.edition = edition;
      // The folder picker and legacy API allow a session-only choice. A native restart
      // needs a saved choice, and must not publish the new edition when writing fails.
      try { save(this.#file, config); this.#unsaved = false; }
      catch {
        if (requireSave) throw Error('Could not save the edition.');
        this.#unsaved = true;
      }
      this.#config = config;
    }
    this.#retry = undefined;
    this.#overlay = overlay;
    return this.#state = { ready: true, folder, archives: start.rows.length, edition, ...(overlay && { overlay: overlay.status }),
      ...(this.#config.edition ? { savedEdition: this.#config.edition } : {}), ...(issue ? { issue } : {}) };
  }

  reload() {
    if (this.#loading) return this.#loading;
    this.close();
    this.#retry = undefined;
    this.#config = {};
    this.#unsaved = false;
    try {
      const raw = readSettings(this.#file);
      if (raw !== undefined) {
        const data = parseUniqueJson(raw);
        if (!data || typeof data !== 'object' || Array.isArray(data) ||
            (Object.hasOwn(data, 'edition') && !['historical','hd'].includes(data.edition)) ||
            (Object.hasOwn(data, 'client') && typeof data.client !== 'string')) {
          return this.#failed('settings');
        }
        const config = Object.create(null);
        for (const key of ['client', 'edition']) {
          if (Object.hasOwn(data, key)) config[key] = data[key];
        }
        this.#config = config;
      }
    } catch {
      return this.#failed('settings');
    }
    const loading = this.#open(this.#config.client || this.#fallback, false)
      .finally(() => { if (this.#loading === loading) this.#loading = undefined; });
    this.#loading = loading;
    return loading;
  }

  status(recheck = false) {
    if (!this.#state) return this.reload();
    if (recheck && this.#state.ready && (this.#overlay?.check() || !complete(this.#state.folder))) {
      const { folder } = this.#state;
      this.#state = undefined;
      return this.#open(folder, false);
    }
    return this.#state;
  }

  async selectEdition(edition, signal, { requireSave = false, expectedFolder } = {}) {
    if (!['historical','hd'].includes(edition)) throw new LoginError('invalid');
    // Cold callers share the same readiness barrier. A folder selection can
    // finish during that wait, so never reopen the earlier snapshot.
    await (this.#loading ?? this.status(true));
    const state = this.#state;
    if (!state?.ready || signal?.aborted || (expectedFolder !== undefined && state.folder !== expectedFolder)) return state;
    if (!this.#unsaved && state.edition === edition && this.#config.edition === edition) return state;
    return this.#open(state.folder, true, signal, edition, { explicit: true, requireSave });
  }

  async choose(signal, path) {
    if (signal?.aborted) return this.#state;
    await this.status(true);
    if (signal?.aborted) return this.#state;
    if (path !== undefined && path !== null && typeof path !== 'string') return this.#failed('folder');
    let folder;
    try { folder = path ?? await this.#pick(signal); }
    catch { return signal?.aborted ? this.#state : this.#failed('picker'); }
    if (!folder || signal?.aborted) return this.#state;
    if (typeof folder !== 'string') return this.#failed('picker');
    const expected = this.#generation + 1;
    const result = await this.#open(folder, true, signal);
    if (this.#generation === expected && !signal?.aborted) {
      this.#retry = !result?.ready ? folder : undefined;
    }
    return result;
  }

  recheck(signal) {
    return this.#retry ? this.choose(signal, this.#retry) : this.reload();
  }

  close() {
    this.#generation++;
    this.#loading = undefined;
    this.#state = this.#overlay = undefined;
  }
}

// The Windows launcher uses the same validation and persistence as the browser.
const isMain = import.meta.main ?? (() => {
  if (!process.argv[1]) return false;
  try {
    return sameRealPath(realpathSync.native(fileURLToPath(import.meta.url)), realpathSync.native(resolve(process.argv[1])));
  } catch {
    return false;
  }
})();

if (isMain) {
  const files = new GameFiles();
  const previous = await files.status();
  const result = await files.choose(undefined, process.argv[2]);
  if (result === previous) console.log('Folder selection cancelled.');
  else if (result.issue) {
    console.error('Cannot use that game folder (%s). Choose the folder your game starts from.', result.detail || result.issue);
    process.exitCode = 1;
  } else console.log('Found %d game archives. Saved %s', result.archives, result.folder);
  files.close();
}
