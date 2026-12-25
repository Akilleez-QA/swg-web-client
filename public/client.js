import { validHost, validPort, validServerName } from './endpoint.js';

const $ = id => document.getElementById(id);
const panel = $('panel');
const server = $('server');
const submit = $('submit');
const account = $('account');
const host = $('login-host');
const port = $('login-port');
const useLocal = $('use-local');
let preset;
let sessionEpoch = 0;
let checkRequest;
let fileRequest;
let checking = false;
let selectToken = '';
let selectedServer = null;
let blockedServerIp = null;
let selectPollTimer = null;
let selectingServer = false;
{
  const meta = document.querySelector?.('meta[name="swg-select-token"]');
  const raw = typeof meta?.getAttribute === 'function' ? meta.getAttribute('content') : '';
  if (typeof raw === 'string' && /^[0-9a-f]{48}$/.test(raw)) selectToken = raw;
  if (typeof meta?.remove === 'function') meta.remove();
}

const errors = {
  offline: 'No reply from LoginServer. Check the server IP, UDP login port and server status.',
  closed: 'LoginServer closed the connection. Try again when the cluster is ready.',
  protocol: 'This server sent an unsupported login response.',
  invalidServer: 'Enter an IPv4 address or host name and a UDP port from 1 to 65535.',
  nameNotFound: 'This server name was not found. Check the spelling and your network connection, or enter the IPv4 address of the server.',
  invalid: 'Enter an account name of up to 64 characters.',
  busy: 'Another check is in progress. Try again in a moment.',
  internal: 'The local gateway is unavailable. Start the web client and refresh the page.',
};

async function api(path, data, signal) {
  const options = data ? {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
  } : {};
  const timeout = AbortSignal.timeout(data?.action === 'browse' ? 8000 : 30000);
  const response = await fetch('/api/' + path, {
    ...options,
    mode: 'same-origin',
    credentials: 'same-origin',
    cache: 'no-store',
    redirect: 'error',
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
  const contentType = response.headers?.get?.('content-type');
  const badMime = typeof contentType === 'string' && contentType.split(';', 1)[0].trim().toLowerCase() !== 'application/json';
  if (badMime || (response.ok && response.status !== 200)) {
    try { await response.body?.cancel?.(); } catch {}
    throw new Error('internal');
  }
  let result;
  try { result = await response.json(); } catch { throw new Error('internal'); }
  if (!response.ok) throw new Error(result?.error || 'internal');
  if (!result || typeof result !== 'object' || Array.isArray(result)) throw new Error('internal');
  return result;
}

const selectErrors = {
  inWorld: 'Leave the game first',
  token: 'Invalid or expired page token. Reload the page.',
  busy: 'Another check is in progress. Try again in a moment.',
  invalidServer: 'Enter an IPv4 address or host name and a UDP port from 1 to 65535.',
  nameNotFound: 'This server name was not found. Check the spelling and your network connection, or enter the IPv4 address of the server.',
  noBlockedServer: 'No matching blocked game server to allow.',
  blockedAddress: 'That server address is not allowed.',
  internal: 'The local gateway is unavailable. Start the web client and refresh the page.',
};

async function postSelectApi(path, data) {
  const response = await fetch('/api/' + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
    mode: 'same-origin',
    credentials: 'same-origin',
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
  });
  let result;
  try { result = await response.json(); } catch { result = null; }
  if (result && typeof result.nextToken === 'string' && /^[0-9a-f]{48}$/.test(result.nextToken)) {
    selectToken = result.nextToken;
  }
  return { ok: response.ok, status: response.status, data: result && typeof result === 'object' ? result : {} };
}

let selectMutationEpoch = 0;
let serverBusy = false;

function syncSelectButtons() {
  const disabled = selectingServer || serverBusy || !preset;
  $('select-server').disabled = disabled;
  $('allow-blocked-server').disabled = disabled || !blockedServerIp;
}

// chosen: the player has just chosen this server. Every other look leaves an error message where it stands.
function renderServerChoice(chosen = false) {
  const note = $('server-selected-note');
  const bar = $('blocked-server-bar');
  const text = $('blocked-server-text');
  if (selectedServer && typeof selectedServer.ip === 'string') {
    // addresses the server itself named, allowed for this session, are listed too.
    const game = [selectedServer.connectionIp, ...(Array.isArray(selectedServer.named) ? selectedServer.named : [])]
      .filter(ip => typeof ip === 'string' && ip);
    const extra = game.length ? ' · Game: ' + [...new Set(game)].join(', ') : '';
    if (chosen || !note.textContent || note.textContent.startsWith('Selected: ')) {
      note.textContent = 'Selected: ' + selectedServer.ip + ':' + selectedServer.port + extra;
      note.hidden = false;
    }
  } else {
    stopSelectPoll();
    if (!note.textContent || note.textContent.startsWith('Selected: ')) {
      note.textContent = '';
      note.hidden = true;
    }
  }
  if (blockedServerIp) {
    text.textContent = 'Blocked game server address: ' + blockedServerIp;
    bar.hidden = false;
  } else {
    text.textContent = '';
    bar.hidden = true;
  }
  syncSelectButtons();
}

async function syncServerChoice() {
  if (selectingServer || !preset) return;
  const myEpoch = selectMutationEpoch;
  try {
    const state = await api('select-server');
    if (myEpoch !== selectMutationEpoch || selectingServer) return;
    selectedServer = state.selected ?? null;
    blockedServerIp = typeof state.blocked?.ip === 'string' ? state.blocked.ip : null;
    renderServerChoice();
    if (selectedServer) startSelectPoll();
    else stopSelectPoll();
  } catch {}
}

async function pollServerChoice() {
  if (selectingServer || !selectedServer || !preset || document.hidden) return;
  const myEpoch = selectMutationEpoch;
  try {
    const state = await api('select-server');
    if (myEpoch !== selectMutationEpoch || selectingServer) return;
    selectedServer = state.selected ?? null;
    blockedServerIp = typeof state.blocked?.ip === 'string' ? state.blocked.ip : null;
    renderServerChoice();
  } catch {}
}

function stopSelectPoll() {
  if (selectPollTimer !== null) {
    clearInterval(selectPollTimer);
    selectPollTimer = null;
  }
}

function startSelectPoll() {
  stopSelectPoll();
  if (!selectedServer) return;
  selectPollTimer = setInterval(pollServerChoice, 3000);
}

async function chooseServerForPlay() {
  if (selectingServer || serverBusy || !preset) return;
  const target = formTarget();
  const note = $('server-selected-note');
  if (!target.host || !validPort(target.port)) {
    note.textContent = selectErrors.invalidServer;
    note.hidden = false;
    return;
  }
  const token = selectToken;
  selectToken = '';
  selectMutationEpoch += 1;
  selectingServer = true;
  syncSelectButtons();
  try {
    const res = await postSelectApi('select-server', { token, target });
    if (res.ok && res.data.selected) {
      selectedServer = res.data.selected;
      blockedServerIp = null;
      renderServerChoice(true);
      startSelectPoll();
      return true;
    } else {
      const msg = Object.hasOwn(selectErrors, res.data?.error) ? selectErrors[res.data.error]
        : (res.data?.error === 'blockedAddress' && typeof res.data?.message === 'string' ? res.data.message : selectErrors.internal);
      note.textContent = res.data?.error === 'blockedAddress' && typeof res.data?.message === 'string'
        ? res.data.message : msg;
      note.hidden = false;
    }
  } catch {
    note.textContent = selectErrors.internal;
    note.hidden = false;
  } finally {
    selectingServer = false;
    syncSelectButtons();
    note.animate?.([{ opacity: 0 }, { opacity: 1 }], 600);   // the same answer again is seen as a new one
  }
}

async function approveBlockedServer() {
  if (selectingServer || serverBusy || !blockedServerIp || !preset) return;
  const token = selectToken;
  selectToken = '';
  selectMutationEpoch += 1;
  selectingServer = true;
  syncSelectButtons();
  const note = $('server-selected-note');
  try {
    const res = await postSelectApi('allow-server', { token, host: blockedServerIp });
    if (res.ok && res.data.selected) {
      selectedServer = res.data.selected;
      blockedServerIp = null;
      renderServerChoice(true);
    } else {
      const msg = res.data?.error === 'blockedAddress' && typeof res.data?.message === 'string'
        ? res.data.message
        : (Object.hasOwn(selectErrors, res.data?.error) ? selectErrors[res.data.error] : selectErrors.internal);
      note.textContent = msg;
      note.hidden = false;
    }
  } catch {
    note.textContent = selectErrors.internal;
    note.hidden = false;
  } finally {
    selectingServer = false;
    syncSelectButtons();
  }
}

$('select-server').onclick = chooseServerForPlay;
$('allow-blocked-server').onclick = approveBlockedServer;
if (typeof window.addEventListener === 'function') window.addEventListener('pagehide', stopSelectPoll);
if (typeof document.addEventListener === 'function') {
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && preset) syncServerChoice();
  });
}

let filesReady = false;
let selectingFolder = false;

function fileIssue({ issue, detail, ready }) {
  const messages = {
    invalidRemaster: ready
      ? 'The HD packs on this computer are incomplete or changed. The original artwork is in use. The game\'s graphics options download HD.'
      : 'Check the HD files and select Check again.',
    noRemaster: 'The HD packs are no longer there. The original artwork is in use. The game\'s graphics options download HD.',
    invalid: 'That is not a full folder path. Paste the whole path, starting with a drive letter on Windows or / on Mac and Linux (no ~ and no backslashes there).',
    drives: 'Could not list drives. Paste the installation path from File Explorer.',
    folder: 'That folder could not be opened. Check the path for typing mistakes, reconnect its drive, or choose another installation.',
    startup: detail === 'client.cfg' ? 'That folder has no client.cfg. Choose the folder your game starts from.'
      : 'The game cannot start from that folder: its settings files name no game archive that is there.' + (detail ? ' Missing: ' + detail + '.' : ''),
    files: /, | and /.test(detail) ? 'These game files are missing from the folder: ' + detail + '. Add them, or choose the folder that has them.'
      : 'This game file is missing from the folder: ' + detail + '. Add it, or choose the folder that has it.',
    settings: 'Could not read game-folders.json. Choose the installation again.',
  };
  const error = (Object.hasOwn(messages, issue) ? messages[issue] : undefined) || (Object.hasOwn(errors, issue) ? errors[issue] : undefined);
  if (issue === 'noRemaster' || issue === 'invalidRemaster') return error;
  return error ? error + (ready ? ' Your current folder is still in use.' : '') : '';
}

function displayFiles(result) {
  document.documentElement.dataset.edition = result.edition === 'hd' ? 'hd' : 'historical';
  const { ready, folder, archives } = result;
  filesReady = Boolean(ready);
  const section = $('client-files');
  section.classList.toggle('ready', filesReady);
  section.setAttribute('aria-busy', 'false');
  $('files-label').textContent = filesReady ? 'Game files ready' : 'Locate your game files';
  $('folder-help').hidden = filesReady;
  $('folder-path').textContent = folder || '';
  $('folder-path').hidden = !folder;
  $('folder-path').title = filesReady
    ? folder + ' · ' + (Number.isFinite(archives) ? archives : 0) + ' archives'
    : folder || '';
  const error = fileIssue(result);
  $('folder-error').textContent = error;
  $('folder-error').hidden = !error;
  $('choose-folder').hidden = false;
  $('choose-folder').className = filesReady ? 'link' : 'primary';
  $('choose-folder').querySelector('span').textContent = filesReady ? 'Change folder' : 'Choose client folder';
  $('recheck-folder').hidden = filesReady;
  $('sign-in-fields').hidden = $('sign-in-fields').disabled = !filesReady;
  submit.disabled = $('start-classic').disabled = !filesReady || checking || !preset?.native;
  offerClassic();
}

// Signing in here opens the game and signs in to it, with the server and game folder chosen on this page.
// The game's own sign-in screen opens only if that fails.
async function openNative() {
  if (!filesReady || selectingFolder || submit.disabled || signingIn) return;
  // The name on screen now is the one that is sent: nothing can be typed until this ends.
  const username = account.value.trim();
  account.value = username;
  lockSignIn(true);
  let opening = false;
  try { opening = await handOver(username); } catch {}
  signingIn = false;
  // While the game page opens the name stays as sent. If the browser is told to stop, it can be changed again.
  if (opening) unlockTimer = setTimeout(lockSignIn, 3000, false);
  else lockSignIn(false);
}
let signingIn = false;
let unlockTimer;

// Only while the next start would be in HD: a way back to the original artwork for a computer where HD does not get far
// enough to reach the game's own options. It saves the same choice as those options and keeps the HD files.
const hdChoice = post => fetch(preset.native + 'hd-choice.json', {
  mode: 'same-origin', credentials: 'same-origin', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(5000),
  ...(post && { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-SWG-HD': '1' }, body: JSON.stringify(post) }),
}).then(async response => {
  const now = await response.json();
  if (!response.ok || typeof now?.hd !== 'boolean') throw new Error('internal');
  return now;
});
async function offerClassic() {
  const button = $('start-classic');
  button.hidden = true;
  if (!preset?.native || !filesReady) return;
  try {
    const now = await hdChoice();
    button.hidden = !(now.hd && now.installed === true);
  } catch {}
}
$('start-classic').onclick = async () => {
  const button = $('start-classic');
  if (button.disabled || !filesReady || selectingFolder || submit.disabled || signingIn) return;
  button.disabled = true;
  $('notice').hidden = true;
  try {
    if ((await hdChoice({ hd: false })).hd) throw new Error('internal');
    button.hidden = true;
    await openNative();
  } catch {
    $('notice').textContent = 'Classic could not be saved. Try again in a moment.';
    $('notice').hidden = false;
  } finally { button.disabled = submit.disabled; }
};
function lockSignIn(on) {
  clearTimeout(unlockTimer);
  signingIn = account.readOnly = $('password').readOnly = on;
}

async function handOver(username) {
  $('notice').hidden = true;
  // Without an address here, the client uses the server in the game folder's own login.cfg.
  if ((host.value.trim() || port.value.trim()) && !await chooseServerForPlay()) return false;
  if (username) {
    try {
      // The gateway keeps this in memory and hands it to the client once. Nothing is stored in the browser.
      await api('native-sign-in', { username, password: $('password').value });
    } catch (error) {
      $('notice').textContent = Object.hasOwn(errors, error?.message) ? errors[error.message] : errors.internal;
      $('notice').hidden = false;
      return false;
    }
  }
  // Opening the game ends full screen; the game page goes back to it (this tab only).
  try { document.fullscreenElement ? sessionStorage.setItem('swg-full-screen', '1') : sessionStorage.removeItem('swg-full-screen'); } catch {}
  window.location.assign(preset.native + (username ? '#sign-in' : ''));
  return true;
}

async function setupFiles(action) {
  if (selectingFolder) return;
  selectingFolder = true;
  const controller = new AbortController();
  fileRequest = controller;
  const epoch = sessionEpoch;
  $('client-files').classList.remove('ready');
  $('client-files').setAttribute('aria-busy', 'true');
  $('files-label').textContent = 'Checking game files…';
  for (const id of ['folder-path', 'folder-help', 'folder-error', 'choose-folder', 'recheck-folder',
    'notice']) $(id).hidden = true;
  // Fields that are already shown stay usable, so no letter typed meanwhile is lost. Sign in waits for the answer.
  if (!filesReady) $('sign-in-fields').hidden = $('sign-in-fields').disabled = true;
  try {
    const result = await api('game-files', { action }, controller.signal);
    if (controller.signal.aborted || epoch !== sessionEpoch) return;
    displayFiles(result);
  } catch (error) {
    if (controller.signal.aborted || epoch !== sessionEpoch) return;
    displayFiles({ ready: false, issue: Object.hasOwn(errors, error?.message) ? error.message : 'internal' });
  } finally {
    if (fileRequest === controller) {
      fileRequest = undefined;
      selectingFolder = false;
    }
  }
  if (controller.signal.aborted || epoch !== sessionEpoch) return;
  else if (action !== 'status') {
    setupFocus();
  }
}

const folderDialog = $('folder-dialog');
const installation = $('installation');
const folderList = $('folder-list');
const feedback = $('folder-feedback');
let listing;
let folderRequest;
// Mac and Linux gateways have no drive list, so the drive button is hidden there.
const rooted = path => typeof path === 'string' && path.startsWith('/');

function folderMessage(message, state = '') {
  feedback.className = state;
  feedback.textContent = message;
}

function folderControls() {
  const verifying = installation.readOnly;
  const path = installation.value.trim();
  $('folder-home').disabled = verifying;
  $('folder-up').disabled = verifying || !listing?.folder || (rooted(listing.folder) && !listing.parent);
  $('browse-folder').disabled = verifying || !path;
  $('use-folder').disabled = verifying || !path || (!listing && Boolean(folderRequest)) ||
    (path === listing?.folder && !listing.index);
  folderList.inert = verifying;
}

function showFolders(result) {
  listing = result;
  const currentFolder = typeof result.folder === 'string' ? result.folder : '';
  installation.value = currentFolder;
  if (rooted(currentFolder)) $('folder-home').hidden = true;
  const rows = document.createDocumentFragment();
  const folders = Array.isArray(result.folders) ? result.folders.filter(n => typeof n === 'string') : [];
  for (const name of folders) {
    const row = element('button');
    row.type = 'button';
    row.append(icon(currentFolder ? 'folder-icon' : 'drive-icon'), element('span', name), icon('right'));
    row.onclick = () => openFolder(!currentFolder ? name : rooted(currentFolder)
      ? currentFolder.replace(/\/$/, '') + '/' + name : currentFolder.replace(/\\$/, '') + '\\' + name);
    rows.append(row);
  }
  if (!folders.length) rows.append(element('p', currentFolder ? 'No subfolders' : 'No drives found'));
  folderList.replaceChildren(rows);
  folderList.scrollTop = 0;
  if (!result.folder) folderMessage('Choose a drive to browse or paste a folder path.');
  else if (result.index) folderMessage('Found the game files. Select “Use folder” to check the archives.', 'found');
  else folderMessage('Open the folder that holds client.cfg.');
  folderControls();
  folderList.querySelector('button')?.focus({ preventScroll: true });
}

function stopFolderRequest() {
  folderRequest?.abort();
  folderRequest = undefined;
}

async function openFolder(folder, verify = false) {
  stopFolderRequest();
  const controller = new AbortController();
  folderRequest = controller;
  installation.readOnly = verify;
  if (!verify) {
    folderList.replaceChildren(element('p', 'Loading folders…'));
    installation.value = folder;
    listing = undefined;
  }
  folderControls();
  folderMessage(verify ? 'Checking game archives, models and textures…' : '');
  try {
    const result = await api('game-files', { action: verify ? 'use' : 'browse', folder }, controller.signal);
    if (controller.signal.aborted || !folderDialog.open) return;
    if (result.issue) {
      folderMessage(fileIssue(result), 'error');
    } else if (!verify) {
      showFolders(result);
      return;
    } else {
      displayFiles(result);
      folderDialog.close();
      setupFocus();
      return;
    }
  } catch (error) {
    if (controller.signal.aborted || !folderDialog.open) return;
    const fallback = verify ? 'internal' : folder ? 'folder' : 'drives';
    const issue = Object.hasOwn(errors, error?.message) ? error.message : fallback;
    if (!verify && !folder && issue === 'invalid') {
      $('folder-home').hidden = true;
      folderMessage('Paste the full folder path above, for example /Games/SWG, then select “Use folder”.');
    } else folderMessage(fileIssue({ issue }), 'error');
  } finally {
    if (folderRequest === controller) folderRequest = undefined;
  }
  if (!verify) folderList.replaceChildren(element('p', $('folder-home').hidden
    ? 'Folders appear here after you open a path.' : 'Choose This PC to see your drives.'));
  installation.readOnly = false;
  folderControls();
  installation.focus();
  installation.select();
}

$('choose-folder').onclick = () => {
  folderDialog.showModal();
  openFolder($('folder-path').textContent);
};
$('folder-home').onclick = () => openFolder('');
$('folder-up').onclick = () => { if (listing?.parent != null) openFolder(listing.parent); };
$('browse-folder').onclick = () => openFolder(installation.value);
installation.oninput = () => {
  if (folderRequest) {
    stopFolderRequest();
    folderList.replaceChildren(element('p', 'Press Enter to browse this path.'));
  }
  folderControls();
  folderMessage('Press Enter to open this path or use the folder directly.');
};
installation.onkeydown = event => {
  if (event.key !== 'Enter') return;
  event.preventDefault();
  if (!installation.readOnly) openFolder(installation.value);
};
$('folder-form').onsubmit = event => {
  event.preventDefault();
  if (!$('use-folder').disabled) openFolder(installation.value, true);
};
$('cancel-folder').onclick = () => folderDialog.close();
folderDialog.onclose = stopFolderRequest;
$('recheck-folder').onclick = () => setupFiles('recheck');

function element(tag, value, className) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (value !== undefined) node.textContent = value;
  return node;
}

function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const use = document.createElementNS(svg.namespaceURI, 'use');
  use.setAttribute('href', '#' + name);
  svg.setAttribute('aria-hidden', 'true');
  svg.append(use);
  return svg;
}

function fields(items) {
  const list = element('dl');
  for (const [name, value] of items) {
    const row = element('div');
    row.append(element('dt', name), element('dd', value));
    list.append(row);
  }
  return list;
}

function dialog(kicker, title, contents, connection = false) {
  $('panel-kicker').textContent = kicker;
  $('panel-title').textContent = title;
  $('details').replaceChildren(...contents);
  $('check').hidden = !connection;
  $('status').textContent = '';
  panel.showModal();
}

function connectionStatus(ok, latency) {
  server.classList.toggle('online', ok);
  server.classList.toggle('offline', !ok);
  $('server-label').textContent = ok ? 'Server online' : 'No response';
  if (!$('check').hidden) {
    $('status').className = ok ? 'online' : 'offline';
    $('status').textContent = ok
      ? (Number.isFinite(latency) ? 'Handshake confirmed in ' + latency + ' ms.' : 'Handshake confirmed.')
      : errors.offline;
  }
}

function matchesPreset(target) {
  return preset?.host && target.host === preset.host && target.port === preset.port;
}

function formTarget() {
  return { host: host.value.trim(), port: Number(port.value.trim()) };
}

function serverChanged() {
  const target = formTarget();
  // Both empty: the game takes the server from the game folder's login.cfg.
  const empty = !target.host && !port.value.trim();
  host.setCustomValidity(empty || validHost(target.host) || validServerName(target.host) ? '' : 'Enter the server address or host name supplied by the operator.');
  port.setCustomValidity(empty || /^\d{1,5}$/.test(port.value.trim()) && validPort(target.port)
    ? '' : 'Enter a UDP port from 1 to 65535.');
  useLocal.hidden = !preset?.host || matchesPreset(target);
  $('notice').hidden = true;
  server.classList.remove('online', 'offline');
  $('server-label').textContent = 'Check server';
}

function setServerBusy(busy) {
  serverBusy = Boolean(busy);
  for (const control of [host, port, useLocal, $('check')]) control.disabled = busy;
  submit.disabled = $('start-classic').disabled = busy || !filesReady || selectingFolder || !preset?.native;
  syncSelectButtons();
}

host.oninput = port.oninput = serverChanged;
useLocal.onclick = () => {
  host.value = preset.host;
  port.value = preset.port;
  serverChanged();
  account.focus();
};

server.onclick = () => {
  if (!host.reportValidity() || !port.reportValidity()) return;
  const target = formTarget();
  const local = matchesPreset(target) && preset.gamePort;
  dialog(local ? 'Local Docker' : 'SWG network', 'Login server', [
    fields([['Server IP', target.host], ['Login UDP', target.port],
      ['Game UDP', local || 'From the selected galaxy']]),
    element('p', 'Check whether LoginServer responds without sending your account name.'),
  ], true);
};

async function checkConnection() {
  if (checking) return;
  checking = true;
  const controller = new AbortController();
  checkRequest = controller;
  const epoch = sessionEpoch;
  setServerBusy(true);
  $('check').textContent = 'Checking…';
  $('server-label').textContent = 'Checking…';
  $('status').textContent = '';
  try {
    const { latencyMs } = await api('check', { target: formTarget() }, controller.signal);
    if (controller.signal.aborted || epoch !== sessionEpoch) return;
    connectionStatus(true, latencyMs);
  } catch (error) {
    if (controller.signal.aborted || epoch !== sessionEpoch) return;
    connectionStatus(false);
    if (!$('check').hidden) $('status').textContent = Object.hasOwn(errors, error?.message) ? errors[error.message] : errors.internal;
  } finally {
    if (checkRequest === controller) {
      checkRequest = undefined;
      checking = false;
      setServerBusy(false);
      $('check').textContent = 'Check connection';
    }
  }
}
$('check').onclick = checkConnection;

$('about').onclick = () => dialog('SWG Source  /  v0.7 preview', 'About this client', [
  element('p', 'Signing in opens the original game client. It runs in this browser and uses the game files in the folder you chose. Your files are only read.'),
  element('p', 'The settings, key bindings and controls are those of the game. The graphics options also hold the HD artwork.'),
  element('p', 'Leave the game with its own Exit or Logout before closing the tab.'),
]);

const full = $('fullscreen');
full.hidden = !document.fullscreenEnabled;
full.onclick = async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch {
    dialog('Display', 'Full screen unavailable', [element('p', 'Your browser blocked full screen for this page.')]);
  }
};
document.onfullscreenchange = () => {
  const active = Boolean(document.fullscreenElement);
  full.title = active ? 'Exit full screen' : 'Full screen';
  full.setAttribute('aria-label', full.title);
  full.replaceChildren(icon(active ? 'shrink' : 'full'));
};

function abortCheck() {
  if (!checkRequest) return;
  checkRequest.abort();
  checkRequest = undefined;
  checking = false;
  setServerBusy(false);
  $('check').textContent = 'Check connection';
}

function reset() {
  sessionEpoch += 1;
  abortCheck();
  if (fileRequest) {
    fileRequest.abort();
    fileRequest = undefined;
    selectingFolder = false;
    setServerBusy(false);
    $('choose-folder').disabled = false;
    $('client-files').setAttribute('aria-busy', 'false');
  }
  stopFolderRequest();
  if (folderDialog.open) folderDialog.close();
  panel.close();
  $('details').replaceChildren();
  $('panel-title').textContent = $('panel-kicker').textContent = '';
  $('notice').hidden = true;
  account.value = $('password').value = '';
  lockSignIn(false);
}
// Letters go where the player is already typing: only a page without a field in use gets the focus set.
const typing = () => /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName ?? '');
function setupFocus() {
  if (typing()) return;
  const target = !filesReady ? $('choose-folder') : account;
  target?.focus({ preventScroll:true });
}
window.addEventListener('pagehide', reset);

// Beside every error message of this page: a problem report, saved on this computer. Nothing is sent.
if (typeof MutationObserver === 'function') {
  const save = element('button', 'Save problem report');
  save.type = 'button';
  save.className = 'link';
  let about = '';
  save.onclick = async () => {
    save.disabled = true;
    try {
      const at = preset.native, r = await import(at + 'native-report.mjs'), p = await import(at + 'native-perf.mjs').catch(() => null);
      await r.saveProblemReport(async () => {
        const log = r.createReportLog();
        log.error(about);
        return { log, doc: document, words: await r.reportWords({ program: at + 'SwgClient.wasm', scripts: ['/client.js'] }),
          facts: { state: 'failed', browser: p?.browserVersion?.(), renderer: p?.rendererString?.() },
          secrets: [account.value, $('password').value, host.value, $('folder-path').textContent, installation.value] };
      });
      save.textContent = 'Saved as swg-problem-report.txt';
    } catch { save.textContent = 'The report could not be saved'; }
    save.disabled = false;
  };
  // Where errors appear, and when what stands there is one. The newest message has the button.
  const places = { notice: () => true, 'folder-error': () => true, status: e => e.className === 'offline',
    'folder-feedback': e => e.className === 'error', 'server-selected-note': e => !e.textContent.startsWith('Selected: ') };
  for (const [id, wrong] of Object.entries(places)) {
    const place = $(id);
    new MutationObserver(changes => {
      // The button leaving for another place is no new message: two messages at once would take it from each other for ever.
      if (changes.every(c => c.type === 'childList' && [...c.addedNodes, ...c.removedNodes].every(n => n === save || n.data === ' '))) return;
      if (!preset?.native || place.hidden || place.contains(save) || !place.textContent || !wrong(place)) return;
      about = place.textContent;
      save.textContent = 'Save problem report';
      place.append(' ', save);
    }).observe(place, { attributes: true, attributeFilter: ['hidden', 'class'], childList: true });
  }
}
$('credentials').onsubmit = event => {
  event.preventDefault();
  return openNative();
};

try {
  preset = await api('target');
  if (preset.host && !preset.gamePort) useLocal.textContent = 'Use saved server';
  host.value = preset.host;
  port.value = preset.port;
  serverChanged();
  $('no-game').hidden = Boolean(preset.native);
  server.disabled = host.disabled = port.disabled = false;
  $('server-choice').hidden = false;
  syncSelectButtons();
  await syncServerChoice();
  await setupFiles('status');
  // As soon as the account field is there, letters go into it. Without game files the server address comes first, as before.
  if (!typing()) {
    if (filesReady) account.focus({ preventScroll: true });
    else if (!preset.host) host.focus();
  }
  if (preset.host) await checkConnection();
} catch {
  displayFiles({ ready: false, issue: 'internal' });
}
