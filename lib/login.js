// WhiteNGold's GameNetworkMessage, AutoByteStream and the login archives.
// Unlike the outer datagrams these fields are little endian, even on Linux x64.
export const NETWORK_VERSION = '20100225-17:43';

export class LoginError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

// Crc::calculate, distinct from the reflected CRC32 on UDP datagrams.
export function opcode(name) {
  let crc = -1;
  for (const byte of Buffer.from(name, 'ascii')) {
    crc ^= byte << 24;
    for (let i = 0; i < 8; i++) crc = (crc << 1) ^ (crc < 0 ? 0x04c11db7 : 0);
  }
  return ~crc >>> 0;
}

const ids = Object.fromEntries([
  'LoginClientToken', 'LoginEnumCluster', 'LoginClusterStatus', 'EnumerateCharacterId',
  'LoginIncorrectClientId', 'ErrorMessage',
].map(name => [name, opcode(name)]));

export function loginMessage(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new LoginError('invalid');
  const { username, ...other } = input;
  if (Object.keys(other).length || typeof username !== 'string' ||
      !username.trim() || /[\x00-\x1f\x7f]/.test(username) || Buffer.byteLength(username) > 64) {
    throw new LoginError('invalid');
  }
  // Only account-name sign-in is supported. Never send a password here.
  const fields = [username.trim(), '', NETWORK_VERSION];
  const packet = Buffer.alloc(6 + fields.reduce((n, s) => n + 2 + Buffer.byteLength(s), 0));
  packet.writeUInt16LE(4); // command + 3 Archive strings
  packet.writeUInt32LE(opcode('LoginClientId'), 2);
  let pos = 6;
  for (const field of fields) {
    pos = packet.writeUInt16LE(Buffer.byteLength(field), pos);
    pos += packet.write(field, pos);
  }
  return packet;
}

function asBuffer(packet) {
  if (Buffer.isBuffer(packet)) return packet;
  if (packet instanceof Uint8Array) return Buffer.from(packet.buffer, packet.byteOffset, packet.byteLength);
  throw new LoginError('protocol');
}

export class Reader {
  pos = 0;
  constructor(packet) { this.packet = asBuffer(packet); }
  take(n) {
    if (!Number.isSafeInteger(n) || n < 0) throw new LoginError('protocol');
    const end = this.pos + n;
    if (end > this.packet.length) throw new LoginError('protocol');
    const start = this.pos;
    this.pos = end;
    return this.packet.subarray(start, end);
  }
  u16() { return this.take(2).readUInt16LE(); }
  u32() { return this.take(4).readUInt32LE(); }
  int() { return this.take(4).readInt32LE(); }
  byte() { return this.take(1)[0]; }
  id() { return this.take(8).readBigInt64LE().toString(); }
  wide() { return this.take(this.u32() * 2).toString('utf16le'); }
  float() {
    const value = this.take(4).readFloatLE();
    if (!Number.isFinite(value)) throw new LoginError('protocol');
    return value;
  }
  text() {
    const n = this.u16();
    return this.take(n === 65535 ? this.u32() : n).toString('utf8');
  }
  array(readItem) {
    const length = this.u32();
    if (length > 1024) throw new LoginError('protocol');
    return Array.from({ length }, readItem);
  }
}

const states = ['Offline', 'Loading', 'Online', 'Locked', 'Restricted', 'Full'];
const loads = ['Very light', 'Light', 'Medium', 'Heavy', 'Very heavy', 'Extremely heavy', 'Full'];

// The roster contains the CRC of a player template name, not a species label.
// Match known server and shared templates. Leave unrecognized templates alone.
const playerTemplates = new Map();
for (const [file, species] of Object.entries({
  bothan: 'Bothan', human: 'Human', ithorian: 'Ithorian', moncal: 'Mon Calamari',
  rodian: 'Rodian', sullustan: 'Sullustan', trandoshan: 'Trandoshan',
  twilek: "Twi'lek", wookiee: 'Wookiee', zabrak: 'Zabrak',
})) {
  for (const sex of ['male', 'female']) {
    for (const prefix of ['', 'shared_']) {
      playerTemplates.set(opcode('object/creature/player/' + prefix + file + '_' + sex + '.iff'), species);
    }
  }
}

function readStatus(r, ports) {
  const id = r.u32();
  r.text(); // ConnectionServer address stays on the gateway
  ports.set(id, r.u16());
  r.u16(); // ping port
  const online = r.int();
  const population = loads[r.int()] ?? 'Unknown';
  const slots = r.int();
  r.take(4); // time zone
  const status = states[r.int()] ?? 'Unknown';
  r.take(9); // recommendation, player and trial limits
  return { id, status, population, online: online < 0 ? null : online, slots };
}

// SWG-Source adds two booleans per galaxy. Parse the entire array with one
// layout at a time so that a partial record cannot shift the next galaxy.
function readStatuses(r) {
  const start = r.pos;
  for (const extended of [false, true]) {
    r.pos = start;
    const ports = new Map();
    try {
      const statuses = new Map(r.array(() => {
        const item = readStatus(r, ports);
        if (extended && (r.byte() > 1 || r.byte() > 1)) throw new LoginError('protocol');
        return [item.id, item];
      }));
      if (r.pos === r.packet.length) return { statuses, ports };
    } catch (error) {
      if (!(error instanceof LoginError) || extended) throw error;
    }
  }
  throw new LoginError('protocol');
}

function readCharacter(r) {
  const name = r.wide();
  const template = r.u32();
  const id = r.id();
  const galaxyId = r.u32();
  const type = ['Unknown', 'Normal', 'Jedi', 'Spectral'][r.int()] ?? 'Unknown';
  return { name, template, id, galaxyId, type, species: playerTemplates.get(template) };
}

// One login returns a snapshot. No station ID, connection address, raw error
// message, password or login token is included in the browser response.
export class LoginSnapshot {
  #accepted = false;
  #consumed = false;
  #token;
  #ports = new Map();
  #clusters;
  #statuses;
  #characters;
  #maxCharacters;

  receive(packet) {
    const r = new Reader(packet);
    const members = r.u16();
    const command = r.u32();
    let commit;
    switch (command) {
      case ids.LoginIncorrectClientId: throw new LoginError('version');
      case ids.ErrorMessage: throw new LoginError('rejected');
      case ids.LoginClientToken: {
        if (this.#accepted || this.#consumed) throw new LoginError('protocol');
        const size = r.u32();
        if (members !== 4 || !size || size > 255) throw new LoginError('protocol');
        const tokenSlice = r.take(size);
        r.take(4);
        r.text();
        commit = () => {
          this.#token = Buffer.from(tokenSlice);
          this.#accepted = true;
        };
        break;
      }
      case ids.LoginEnumCluster: {
        const clusters = r.array(() => ({ id: r.u32(), name: r.text(), timeZone: r.int() }));
        const maxCharacters = r.int();
        commit = () => {
          this.#clusters = clusters;
          this.#maxCharacters = maxCharacters;
        };
        break;
      }
      case ids.LoginClusterStatus: {
        const { statuses, ports } = readStatuses(r);
        commit = () => {
          this.#statuses = statuses;
          this.#ports = ports;
        };
        break;
      }
      case ids.EnumerateCharacterId: {
        const characters = r.array(() => readCharacter(r));
        commit = () => {
          this.#characters = characters;
        };
        break;
      }
      default: return; // e.g. server time, character creation flags and Jedi slot
    }
    if (r.pos !== r.packet.length) throw new LoginError('protocol');
    commit();
  }

  result() {
    if (!this.#accepted || !this.#clusters || !this.#statuses || !this.#characters) return;
    return {
      maxCharacters: this.#maxCharacters,
      galaxies: this.#clusters.map(cluster => ({
        ...cluster, status: 'Unknown', ...this.#statuses.get(cluster.id),
      })),
      characters: this.#characters,
    };
  }

  // Only the game gateway can consume this single-use handoff. Verify against
  // a fresh enumeration so a stale roster or a client-supplied ID cannot select
  // a character from another account or switch the destination.
  handoff(selection, port) {
    if (!selection || typeof selection !== 'object') throw new LoginError('character');
    const snapshot = this.result();
    const character = snapshot?.characters.find(c => c.id === selection.id && c.galaxyId === selection.galaxyId);
    const galaxy = snapshot?.galaxies.find(g => g.id === selection.galaxyId);
    if (!character || !galaxy || !this.#token) throw new LoginError('character');
    const gamePort = this.#ports.get(galaxy.id);
    if (galaxy.status !== 'Online' || !gamePort || (port !== undefined && gamePort !== port)) {
      throw new LoginError('galaxy');
    }
    const token = this.#token;
    this.#token = undefined;
    this.#consumed = true;
    return { token, character, galaxy, gamePort };
  }

  clear() {
    this.#token?.fill(0);
    this.#token = undefined;
    this.#accepted = false;
    this.#consumed = true;
    this.#ports.clear();
    this.#clusters = undefined;
    this.#statuses = undefined;
    this.#characters = undefined;
    this.#maxCharacters = undefined;
  }
}
