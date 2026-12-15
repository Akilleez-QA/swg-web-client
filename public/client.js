import { enterWorld } from './world.js';
import { validHost, validPort } from './endpoint.js';

const $ = id => document.getElementById(id);
const panel = $('panel');
const server = $('server');
const submit = $('submit');
const account = $('account');
const login = $('login');
const roster = $('roster');
const host = $('login-host');
const port = $('login-port');
const useLocal = $('use-local');
let preset;
let signedIn;
let checking = false;

const errors = {
  offline: 'No reply from LoginServer. Check the server IP, UDP login port and server status.',
  closed: 'LoginServer closed the connection. Try again when the cluster is ready.',
  incomplete: 'The server answered, but the roster did not finish loading. Please try again.',
  protocol: 'This server sent an unsupported login response.',
  version: 'LoginServer requires a different client version.',
  rejected: 'LoginServer declined this account. Check the account name and whether the server supports password-free login.',
  invalidServer: 'Enter an IPv4 address and a UDP port from 1 to 65535.',
  invalid: 'Enter an account name of up to 64 bytes.',
  busy: 'Another check is in progress. Try again in a moment.',
  inWorld: 'A character session is already open. Leave the world in the other tab first.',
  internal: 'The local gateway is unavailable. Start the web client and refresh the page.',
};

const sample = {
  maxCharacters: 8,
  galaxies: [
    { id: 1, name: 'Aurora', status: 'Online', population: 'Light', online: 43 },
    { id: 2, name: 'Meridian', status: 'Loading' },
  ],
  characters: [
    { name: 'Kira Vel', id: '10000000001', galaxyId: 1, type: 'Normal', species: "Twi'lek", template: 1869526621 },
    { name: 'Dax Corren', id: '10000000002', galaxyId: 1, type: 'Normal', species: 'Rodian', template: 3415154589 },
    { name: 'Sevi Tal', id: '10000000003', galaxyId: 2, type: 'Jedi', species: 'Human', template: 3567725168 },
  ],
};

async function api(path, data) {
  const options = data ? {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
  } : {};
  const response = await fetch('/api/' + path, { ...options, signal: AbortSignal.timeout(16000) });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error);
  return result;
}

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
  $('enter').hidden = true;
  $('enter').onclick = null;
  $('status').textContent = '';
  panel.showModal();
}

function connectionStatus(ok, latency) {
  server.classList.toggle('online', ok);
  server.classList.toggle('offline', !ok);
  $('server-label').textContent = ok ? 'Server online' : 'No response';
  if (!$('check').hidden) {
    $('status').className = ok ? 'online' : 'offline';
    $('status').textContent = ok ? 'Handshake confirmed in ' + latency + ' ms.' : errors.offline;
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
  host.setCustomValidity(validHost(target.host) ? '' : 'Enter the numeric server address supplied by the operator.');
  port.setCustomValidity(/^\d{1,5}$/.test(port.value.trim()) && validPort(target.port)
    ? '' : 'Enter a UDP port from 1 to 65535.');
  useLocal.hidden = !preset?.host || matchesPreset(target);
  $('notice').hidden = true;
  server.classList.remove('online', 'offline');
  $('server-label').textContent = 'Check server';
}

function setServerBusy(busy) {
  for (const control of [host, port, useLocal, $('refresh'), $('check'), submit]) control.disabled = busy;
}

host.oninput = port.oninput = serverChanged;
useLocal.onclick = () => {
  host.value = preset.host;
  port.value = preset.port;
  serverChanged();
  account.focus();
};

server.onclick = () => {
  if (!signedIn && (!host.reportValidity() || !port.reportValidity())) return;
  const target = signedIn?.target ?? formTarget();
  const local = matchesPreset(target) && preset.gamePort;
  dialog(local ? 'Local Docker' : 'SWG network', 'Login server', [
    fields([['Server IP', target.host], ['Login UDP', target.port],
      ['Game UDP', local || 'From the selected galaxy'], ['Sign-in', 'Account name only']]),
    element('p', 'Check whether LoginServer responds without sending your account name. Galaxy availability is checked at sign-in.'),
  ], true);
};

async function checkConnection() {
  if (checking) return;
  checking = true;
  setServerBusy(true);
  $('check').textContent = 'Checking…';
  $('server-label').textContent = 'Checking…';
  $('status').textContent = '';
  try {
    const { latencyMs } = await api('check', { target: signedIn?.target ?? formTarget() });
    connectionStatus(true, latencyMs);
  } catch (error) {
    connectionStatus(false);
    if (!$('check').hidden) $('status').textContent = errors[error.message] || errors.internal;
  } finally {
    checking = false;
    setServerBusy(false);
    $('check').textContent = 'Check connection';
  }
}
$('check').onclick = checkConnection;

$('about').onclick = () => dialog('SWG Source  /  v0.7 preview', 'About this client', [
  element('p', 'WASD moves relative to the camera and activates mouse look. Move the mouse to turn and hold Shift to walk. Alt switches between mouse look and the cursor. With the cursor visible, drag to look or right-drag to turn. Esc stops movement and releases the mouse. V switches cameras.'),
  element('p', 'Click a character or terminal to select it. Right-click or press R to open its menu. Tab cycles visible targets, E examines and N toggles names. Escape closes a panel or clears the selection.'),
  element('p', 'Press I for your inventory, equipment and status. In the offline preview, try on a jacket and use Restore outfit. Live inventory is read only.'),
  element('p', 'Choose Converse on a friendly speaker or Use on a supported terminal. Click a reply beside the speaker or press its number. Esc ends the conversation. Try the visitor pass in the offline preview. Live choices can affect your character.'),
  element('p', 'The client uses local models and animations for you and nearby characters. Missing outfits and unsupported appearances use substitutes from the same installation.'),
  element('p', 'Use Leave world to log out before closing the tab. The client waits for the game server to confirm logout.'),
  element('p', 'Preview mode uses fictional characters. Preview messages stay in this tab.'),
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

function characterRow(character, galaxy, preview) {
  const row = element('button', undefined, 'row');
  const initials = character.name.trim().split(/\s+/).slice(0, 2).map(word => [...word][0]).join('');
  const avatar = element('span', initials.toUpperCase(), 'avatar');
  avatar.setAttribute('aria-hidden', 'true');
  const title = element('span', character.name, 'group-title');
  const description = [character.species, character.type === 'Normal' ? '' : character.type].filter(Boolean);
  title.append(element('small', description.join(' · ') || 'Standard character'));
  const arrow = icon('right');
  arrow.classList.add('chevron');
  row.append(avatar, title, arrow);
  row.onclick = () => {
    const available = preview || galaxy.status === 'Online';
    dialog(preview ? 'Preview  /  Sample character' : 'Character details', character.name, [
      fields([['Galaxy', galaxy.name], ['Status', galaxy.status], ['Species', character.species || 'Unknown'],
        ['Character type', character.type],
        ['Network ID', character.id], ['Template CRC', '0x' + character.template.toString(16).toUpperCase().padStart(8, '0')]]),
      element('p', preview ? 'Explore the chat and mailbox with sample data. Nothing is sent to the server.'
        : available ? 'Your character will appear online. Movement changes your saved position. Entering may disconnect another session on this account.'
          : 'Refresh the roster when this galaxy is online.'),
    ]);
    const enter = $('enter');
    enter.hidden = !available;
    enter.textContent = preview ? 'Preview session' : 'Enter world';
    enter.onclick = () => {
      panel.close();
      enter.onclick = null;
      enterWorld({ character, galaxy, preview, ...signedIn, onReturn: (reason, loggedOut) => {
        $('logout-notice').hidden = !loggedOut;
        $('logout-notice').textContent = loggedOut ? character.name + ' logged out. Server confirmed.' : '';
        $('refresh-error').hidden = !reason;
        $('refresh-error').textContent = reason || '';
        roster.hidden = false;
        row.focus({ preventScroll: true });
        window.scrollTo(0, 0);
      } });
    };
  };
  return row;
}

function showRoster(data, preview) {
  const galaxies = new Map(data.galaxies.map(g => [g.id, { ...g, characters: [] }]));
  for (const character of data.characters) {
    if (!galaxies.has(character.galaxyId)) {
      galaxies.set(character.galaxyId, { name: 'Galaxy ' + character.galaxyId, status: 'Unknown', characters: [] });
    }
    galaxies.get(character.galaxyId).characters.push(character);
  }
  $('refresh').hidden = preview;
  server.hidden = preview;
  $('logout-notice').hidden = true;
  $('refresh-error').hidden = true;
  $('mode').textContent = preview ? 'Offline preview  /  Sample data'
    : signedIn.target.host + ':' + signedIn.target.port + '  /  ' + signedIn.username;
  const count = data.characters.length;
  $('summary').textContent = count + (data.maxCharacters > 0 ? ' of ' + data.maxCharacters : '') +
    (data.maxCharacters === 1 || (!data.maxCharacters && count === 1) ? ' character' : ' characters') +
    '  ·  ' + galaxies.size + (galaxies.size === 1 ? ' galaxy' : ' galaxies');
  const list = $('galaxies');
  list.replaceChildren();
  for (const galaxy of galaxies.values()) {
    const group = element('details');
    group.open = true;
    const heading = element('summary');
    const title = element('span', galaxy.name, 'group-title');
    const population = [];
    if (galaxy.online != null) population.push(galaxy.online + ' online');
    if (galaxy.population && galaxy.status !== 'Offline') population.push(galaxy.population + ' population');
    if (population.length) title.append(element('small', population.join(' · ')));
    const arrow = icon('right');
    arrow.classList.add('chevron');
    heading.append(icon('planet'), title, element('span', galaxy.status, 'state ' + galaxy.status.toLowerCase()), arrow);
    group.append(heading);
    for (const character of galaxy.characters) group.append(characterRow(character, galaxy, preview));
    if (!galaxy.characters.length) group.append(element('p', 'No characters on this galaxy.', 'empty'));
    list.append(group);
  }
  if (!galaxies.size) list.append(element('p', 'No galaxies were returned for this account.', 'empty'));
  $('back').querySelector('span').textContent = preview ? 'Back to sign in' : 'Sign out';
  login.hidden = true;
  roster.hidden = false;
  $('roster-title').focus({ preventScroll: true });
  window.scrollTo(0, 0);
}

function reset() {
  panel.close();
  $('enter').onclick = null;
  $('logout-notice').textContent = '';
  $('details').replaceChildren();
  $('panel-title').textContent = $('panel-kicker').textContent = '';
  $('galaxies').replaceChildren();
  $('summary').textContent = $('mode').textContent = '';
  $('notice').hidden = true;
  signedIn = undefined;
  server.hidden = false;
  account.value = '';
  roster.hidden = true;
  login.hidden = false;
}
$('back').onclick = () => {
  reset();
  account.focus({ preventScroll: true });
  window.scrollTo(0, 0);
};
window.addEventListener('pagehide', reset);
$('preview').onclick = () => showRoster(sample, true);
$('explore').onclick = () => {
  login.hidden = true;
  enterWorld({ character: sample.characters[0], galaxy: sample.galaxies[0], preview: true,
    onReturn: () => {
      if (location.hash === '#preview') history.replaceState(null, '', location.pathname);
      login.hidden = false;
      account.focus({ preventScroll: true });
    } });
};

async function loadRoster(refresh) {
  if (submit.disabled) return;
  const request = refresh ? signedIn : { username: account.value.trim(), target: formTarget() };
  $('logout-notice').hidden = true;
  const notice = $(refresh ? 'refresh-error' : 'notice');
  notice.hidden = true;
  setServerBusy(true);
  $('explore').disabled = $('back').disabled = $('preview').disabled = server.disabled = account.disabled = true;
  $('refresh').querySelector('span').textContent = 'Refreshing…';
  submit.querySelector('span').textContent = 'Loading roster…';
  try {
    const result = await api('login', request);
    signedIn = request;
    $('server-label').textContent = 'Server online';
    server.classList.remove('offline');
    server.classList.add('online');
    showRoster(result, false);
  } catch (error) {
    if (error.message === 'offline') connectionStatus(false);
    notice.textContent = errors[error.message] || errors.internal;
    notice.hidden = false;
  } finally {
    setServerBusy(false);
    $('explore').disabled = $('back').disabled = $('preview').disabled = server.disabled = account.disabled = false;
    $('refresh').querySelector('span').textContent = 'Refresh';
    submit.querySelector('span').textContent = 'Sign in';
  }
}
$('refresh').onclick = () => loadRoster(true);
$('credentials').onsubmit = event => {
  event.preventDefault();
  return loadRoster(false);
};

if (location.hash === '#preview') $('explore').click();
try {
  preset = await api('target');
  if (preset.host && !preset.gamePort) useLocal.textContent = 'Use saved server';
  host.value = preset.host;
  port.value = preset.port;
  serverChanged();
  server.disabled = host.disabled = port.disabled = submit.disabled = false;
  if (preset.host) await checkConnection();
  else if (!login.hidden) host.focus();
} catch {
  $('notice').textContent = errors.internal;
  $('notice').hidden = false;
}
