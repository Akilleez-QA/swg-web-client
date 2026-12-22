import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { opcode, LoginError } from '../lib/login.js';
import {
  PLAYABLE_SPECIES,
  STARTER_PROFESSIONS,
  createAvatarCreateRuntime,
} from '../lib/parity/live-avatar-create.js';
import { mountAvatarCreatePanel } from '../public/parity-avatar-create.js';
import {
  parseClientCreateCharacter,
  parseDeleteCharacterMessage,
} from '../lib/parity/client-request-messages.js';
import {
  CHARACTER_TYPE,
  encodeClientCreateCharacterFailed,
  encodeClientCreateCharacterSuccess,
  encodeClientRandomNameResponse,
  encodeClientVerifyAndLockNameResponse,
  encodeEnumerateCharacterId,
  encodeErrorMessage,
} from '../lib/parity/login-central-messages.js';
import { DELETE_CHARACTER_RESULT } from '../lib/parity/character-messages.js';
import { parseParityMessage } from '../lib/parity/index.js';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));

class BufWriter {
  chunks = [];
  u16(v) {
    const b = Buffer.allocUnsafe(2);
    b.writeUInt16LE(v);
    this.chunks.push(b);
    return this;
  }
  u32(v) {
    const b = Buffer.allocUnsafe(4);
    b.writeUInt32LE(v >>> 0);
    this.chunks.push(b);
    return this;
  }
  i32(v) {
    const b = Buffer.allocUnsafe(4);
    b.writeInt32LE(v);
    this.chunks.push(b);
    return this;
  }
  header(name, memberCount) {
    return this.u16(memberCount).u32(opcode(name));
  }
  build() {
    return Buffer.concat(this.chunks);
  }
}

function makeDeleteReplyPacket(resultCode) {
  return new BufWriter()
    .header('DeleteCharacterReplyMessage', 2)
    .i32(resultCode)
    .build();
}

function makeMockDocument() {
  class MockNode {
    constructor(tag) {
      this.tagName = tag.toUpperCase();
      this.className = '';
      this.textContent = '';
      this.value = '';
      this.placeholder = '';
      this.type = '';
      this.min = '';
      this.max = '';
      this.step = '';
      this.disabled = false;
      this.hidden = false;
      this.dataset = {};
      this.attributes = {};
      this.children = [];
      this.parentNode = null;
      this._listeners = new Map();
    }
    get firstChild() {
      return this.children[0] ?? null;
    }
    setAttribute(k, v) {
      this.attributes[k] = String(v);
    }
    appendChild(child) {
      if (child.parentNode && child.parentNode !== this) {
        child.parentNode.removeChild(child);
      }
      child.parentNode = this;
      this.children.push(child);
      return child;
    }
    removeChild(child) {
      const idx = this.children.indexOf(child);
      if (idx >= 0) {
        this.children.splice(idx, 1);
        child.parentNode = null;
      }
      return child;
    }
    addEventListener(type, fn) {
      const list = this._listeners.get(type) ?? [];
      list.push(fn);
      this._listeners.set(type, list);
    }
    removeEventListener(type, fn) {
      const list = this._listeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    }
    dispatch(type) {
      const list = [...(this._listeners.get(type) ?? [])];
      for (const fn of list) fn({ type, target: this });
    }
    listenerCount(type) {
      if (type) return (this._listeners.get(type) ?? []).length;
      let total = 0;
      for (const list of this._listeners.values()) total += list.length;
      return total;
    }
  }

  return {
    createElement: (tag) => new MockNode(tag),
  };
}

function collectNodes(root, predicate, out = []) {
  if (predicate(root)) out.push(root);
  for (const child of root.children ?? []) {
    collectNodes(child, predicate, out);
  }
  return out;
}

function collectText(root) {
  let text = root.textContent || '';
  for (const child of root.children ?? []) {
    text += ` ${collectText(child)}`;
  }
  return text;
}

test('PLAYABLE_SPECIES and STARTER_PROFESSIONS are frozen SWG catalogs', () => {
  assert.ok(Object.isFrozen(PLAYABLE_SPECIES));
  assert.ok(Object.isFrozen(STARTER_PROFESSIONS));
  assert.equal(PLAYABLE_SPECIES.length, 10);
  assert.equal(STARTER_PROFESSIONS.length, 6);

  const ids = PLAYABLE_SPECIES.map((s) => s.id);
  for (const expected of ['bothan', 'human', 'ithorian', 'moncal', 'rodian', 'sullustan', 'trandoshan', 'twilek', 'wookiee', 'zabrak']) {
    assert.ok(ids.includes(expected), `missing species ${expected}`);
  }
  const wookiee = PLAYABLE_SPECIES.find((s) => s.id === 'wookiee');
  assert.equal(wookiee.allowsSurname, false);
  assert.ok(Object.isFrozen(wookiee));
  assert.ok(Object.isFrozen(wookiee.appearanceVars));

  const profIds = STARTER_PROFESSIONS.map((p) => p.id);
  for (const expected of ['artisan', 'brawler', 'entertainer', 'marksman', 'medic', 'scout']) {
    assert.ok(profIds.includes(expected), `missing profession ${expected}`);
  }
  assert.ok(Object.isFrozen(STARTER_PROFESSIONS[0]));
});

test('ClientCreateCharacter binary round-trip via buildCreatePacket and parity parsers', () => {
  const rt = createAvatarCreateRuntime({ clusterId: 7 });
  assert.equal(rt.selectSpecies({ id: 'twilek', sex: 'female' }).ok, true);
  assert.equal(rt.selectProfession('marksman').ok, true);
  assert.equal(rt.setScale(1.05).ok, true);
  assert.equal(rt.setAppearanceVar('index_color_skin', 12).ok, true);
  assert.equal(rt.setAppearanceVar('blend_jaw', 0.75).ok, true);
  assert.equal(rt.setName("Ayla'Secura Starwind").ok, true);

  const pkt = rt.buildCreatePacket();
  assert.ok(pkt instanceof Uint8Array);

  const parsedDirect = parseClientCreateCharacter(pkt);
  const parsedUnified = parseParityMessage(pkt);
  assert.deepEqual(parsedUnified, parsedDirect);
  assert.equal(parsedDirect.type, 'ClientCreateCharacter');
  assert.equal(parsedDirect.characterName, "Ayla'Secura Starwind");
  assert.equal(parsedDirect.templateName, 'object/creature/player/shared_twilek_female.iff');
  assert.equal(parsedDirect.profession, 'combat_marksman_novice');
  assert.equal(parsedDirect.skillTemplate, 'combat_marksman_novice');
  assert.equal(parsedDirect.workingSkill, 'combat_marksman_novice');
  assert.equal(parsedDirect.startingLocation, 'corellia:coronet');
  assert.equal(parsedDirect.jedi, false);
  assert.ok(Math.abs(parsedDirect.scaleFactor - 1.05) < 1e-5);
  assert.match(parsedDirect.appearanceData, /blend_jaw=0\.75/);
  assert.match(parsedDirect.appearanceData, /index_color_skin=12/);

  // Echoing the packet back through applyPacket updates lastCreateEcho.
  const echo = rt.applyPacket(pkt);
  assert.equal(echo.applied, true);
  assert.equal(echo.type, 'ClientCreateCharacter');
  assert.equal(rt.getSnapshot().lastCreateEcho.characterName, "Ayla'Secura Starwind");
});

test('validation rules reject invalid names, Wookiee surnames, reserved names, scale bounds, and unsafe appearance keys', () => {
  const rt = createAvatarCreateRuntime();

  assert.throws(() => rt.buildCreatePacket(), (err) => err instanceof LoginError && err.code === 'invalid');

  // Empty / short / long / whitespace / digits / control / multiple spaces / consecutive separators
  for (const [bad, expectedCode] of [
    ['', 'empty_name'],
    ['Al', 'first_name_too_short'],
    [' Luke', 'leading_trailing_whitespace'],
    ['Luke2', 'invalid_characters'],
    ['Lu\nke', 'control_characters'],
    ['Luke--Sky', 'consecutive_separators'],
    ['Luke Middle Sky', 'too_many_words'],
    ['Luke Sk', 'surname_too_short'],
    ['Admin', 'reserved_name'],
  ]) {
    rt.setName(bad);
    const v = rt.validate();
    assert.equal(v.ok, false, `expected "${bad}" to fail`);
    assert.equal(v.errors[0].code, expectedCode, `wrong error code for "${bad}"`);
  }

  // Wookiee surname forbidden
  assert.equal(rt.selectSpecies('wookiee').ok, true);
  rt.setName('Chewbacca Kashyyyk');
  assert.equal(rt.validate().errors[0].code, 'surname_not_allowed');
  rt.setName('Chewbacca');
  assert.equal(rt.validate().ok, true);

  // Scale clamped on species switch & rejected when out of range
  assert.equal(rt.setScale(0.5).ok, false);
  assert.equal(rt.setScale(Number.NaN).ok, false);
  assert.equal(rt.setScale(1.1).ok, true);

  // Species & profession validation
  assert.equal(rt.selectSpecies('ewok').ok, false);
  assert.equal(rt.selectProfession('jedi_master').ok, false);

  // Appearance var guards (including prototype pollution keys)
  assert.equal(rt.setAppearanceVar('__proto__', 1).ok, false);
  assert.equal(rt.setAppearanceVar('constructor', 1).ok, false);
  assert.equal(rt.setAppearanceVar('prototype', 1).ok, false);
  assert.equal(rt.setAppearanceVar('index_color_skin', 999).ok, false);
  assert.equal(rt.setAppearanceVar('index_color_skin', Number.POSITIVE_INFINITY).ok, false);
  assert.equal(rt.setAppearanceVar('custom_slider', 42).ok, true);
  assert.equal(rt.setAppearanceVar('custom_slider', 300).ok, false);
});

test('ClientCreateCharacterSuccess/Failed, RandomName, VerifyAndLockName, EnumerateCharacterId, and ErrorMessage packets', () => {
  const rt = createAvatarCreateRuntime({ clusterId: 3 });

  const enumPkt = encodeEnumerateCharacterId({
    data: [
      {
        name: 'Kira Sol',
        objectTemplateId: opcode('object/creature/player/shared_human_female.iff') | 0,
        networkId: '100001',
        clusterId: 3,
        characterType: CHARACTER_TYPE.CT_normal,
      },
    ],
  });
  const enumRes = rt.applyPacket(enumPkt);
  assert.equal(enumRes.applied, true);
  assert.equal(rt.getSnapshot().roster.length, 1);
  assert.equal(rt.getSnapshot().roster[0].species, 'Human');

  const randPkt = encodeClientRandomNameResponse({
    creatureTemplate: 'object/creature/player/shared_human_male.iff',
    name: 'Talon Vex',
    errorMessage: { table: '', textIndex: 0, text: '' },
  });
  assert.equal(rt.applyPacket(randPkt).applied, true);
  assert.equal(rt.getSnapshot().name, 'Talon Vex');

  const verifyFailPkt = encodeClientVerifyAndLockNameResponse({
    characterName: 'Talon Vex',
    errorMessage: { table: 'ui/ui_chars', textIndex: 0, text: 'name_declined_in_use' },
  });
  rt.applyPacket(verifyFailPkt);
  assert.equal(rt.getSnapshot().lastNameCheck.ok, false);

  const failPkt = encodeClientCreateCharacterFailed({
    name: 'Talon Vex',
    errorMessage: { table: 'ui/ui_chars', textIndex: 0, text: 'name_declined_in_use' },
  });
  rt.applyPacket(failPkt);
  assert.equal(rt.getSnapshot().createStatus, 'failed');
  assert.equal(rt.getSnapshot().lastCreateResult.ok, false);

  const okPkt = encodeClientCreateCharacterSuccess({ networkId: '9007199254740993' });
  rt.applyPacket(okPkt);
  assert.equal(rt.getSnapshot().createStatus, 'created');
  assert.equal(rt.getSnapshot().lastCreateResult.networkId, '9007199254740993');
  assert.equal(rt.getSnapshot().roster.length, 2);

  const errPkt = encodeErrorMessage({
    errorName: 'ClusterUnavailable',
    description: 'Server restarting',
    fatal: false,
  });
  rt.applyPacket(errPkt);
  assert.equal(rt.getSnapshot().lastError.errorName, 'ClusterUnavailable');
});

test('DeleteCharacterMessage round-trip, confirmDelete/cancelDelete, and DeleteCharacterReplyMessage handling', () => {
  const rt = createAvatarCreateRuntime({
    clusterId: 5,
    characters: [
      {
        name: 'Jori Daragon',
        networkId: '5001',
        clusterId: 9,
        objectTemplateId: opcode('object/creature/player/shared_human_male.iff'),
        characterType: CHARACTER_TYPE.CT_normal,
      },
      {
        name: 'Gav Daragon',
        networkId: '5002',
        clusterId: 9,
        objectTemplateId: opcode('object/creature/player/shared_human_male.iff'),
        characterType: CHARACTER_TYPE.CT_normal,
      },
    ],
  });

  // Invalid character ID rejected
  assert.equal(rt.confirmDelete('not-an-id').ok, false);
  assert.equal(rt.confirmDelete('0').ok, false);
  assert.throws(() => rt.buildDeletePacket('-5', 9), (err) => err instanceof LoginError);

  // Confirm -> valid DeleteCharacterMessage binary round-trip
  const confirmed = rt.confirmDelete('5001');
  assert.equal(confirmed.ok, true);
  assert.equal(confirmed.confirmed, true);
  assert.equal(confirmed.clusterId, 9);
  const parsedDel = parseDeleteCharacterMessage(confirmed.packet);
  assert.deepEqual(parseParityMessage(confirmed.packet), parsedDel);
  assert.deepEqual(parsedDel, {
    type: 'DeleteCharacterMessage',
    clusterId: 9,
    characterId: '5001',
  });
  assert.equal(rt.getSnapshot().pendingDelete.characterId, '5001');
  assert.equal(rt.getSnapshot().deleteStatus, 'pending');

  // Cancel clears pending delete
  const cancelled = rt.cancelDelete();
  assert.equal(cancelled.ok, true);
  assert.equal(cancelled.cancelled, true);
  assert.equal(rt.getSnapshot().pendingDelete, null);
  assert.equal(rt.getSnapshot().deleteStatus, 'cancelled');

  // Failure reply preserves roster
  rt.confirmDelete('5001');
  rt.applyPacket(makeDeleteReplyPacket(DELETE_CHARACTER_RESULT.rc_ALREADY_IN_PROGRESS));
  assert.equal(rt.getSnapshot().deleteStatus, 'failed');
  assert.equal(rt.getSnapshot().lastDeleteResult.resultName, 'rc_ALREADY_IN_PROGRESS');
  assert.equal(rt.getSnapshot().roster.length, 2);

  // Success reply removes pending target from roster
  rt.confirmDelete('5001');
  rt.applyPacket(makeDeleteReplyPacket(DELETE_CHARACTER_RESULT.rc_OK));
  assert.equal(rt.getSnapshot().deleteStatus, 'deleted');
  assert.equal(rt.getSnapshot().lastDeleteResult.ok, true);
  assert.deepEqual(rt.getSnapshot().roster.map((c) => c.networkId), ['5002']);
});

test('snapshots are frozen, subscribe/unsubscribe and reset work, malformed packets throw protocol error', () => {
  const rt = createAvatarCreateRuntime();
  const seen = [];
  const unsub = rt.subscribe((snap) => seen.push(snap.seq));

  rt.setName('Corran Horn');
  unsub();
  rt.setName('Mirax Terrik');
  assert.equal(seen.length, 1);

  const snap = rt.getSnapshot();
  assert.ok(Object.isFrozen(snap));
  assert.ok(Object.isFrozen(snap.appearance));
  assert.ok(Object.isFrozen(snap.validation));
  assert.ok(Object.isFrozen(snap.roster));

  assert.throws(() => rt.applyPacket('bad'), (err) => err instanceof LoginError && err.code === 'protocol');
  assert.throws(() => rt.applyPacket(new Uint8Array([1, 2])), (err) => err instanceof LoginError && err.code === 'protocol');

  rt.reset();
  assert.equal(rt.getSnapshot().name, '');
  assert.equal(rt.getSnapshot().createStatus, 'idle');
  assert.equal(rt.getSnapshot().deleteStatus, 'idle');
});

test('static sink hygiene check for live-avatar-create.js and public/parity-avatar-create.js', () => {
  const forbidden = [
    /\binnerHTML\b/,
    /\bouterHTML\b/,
    /\binsertAdjacentHTML\b/,
    /\bdocument\.write\s*\(/,
    /\beval\s*\(/,
    /\bnew\s+Function\b/,
  ];
  for (const rel of ['lib/parity/live-avatar-create.js', 'public/parity-avatar-create.js']) {
    const src = readFileSync(join(REPO_ROOT, rel), 'utf8');
    for (const re of forbidden) {
      assert.equal(re.test(src), false, `${rel} matched forbidden sink ${re}`);
    }
  }
});

test('mountAvatarCreatePanel mounts, reacts to controls, confirms/cancels delete dialog, updates, and destroys cleanly', () => {
  const doc = makeMockDocument();
  const container = doc.createElement('div');
  const createdPackets = [];
  const deletedPackets = [];

  const rt = createAvatarCreateRuntime({
    clusterId: 4,
    characters: [
      {
        name: 'Wedge Antilles',
        networkId: '777',
        clusterId: 4,
        objectTemplateId: opcode('object/creature/player/shared_human_male.iff'),
        characterType: CHARACTER_TYPE.CT_normal,
      },
    ],
  });

  const panel = mountAvatarCreatePanel(container, rt, {
    document: doc,
    onCreatePacket: (pkt) => createdPackets.push(pkt),
    onDeletePacket: (pkt) => deletedPackets.push(pkt),
  });

  assert.equal(panel.el.dataset.parityFeature, 'avatar-create');
  assert.equal(container.children.length, 1);

  const speciesSelect = collectNodes(panel.el, (n) => n.dataset?.role === 'species-select')[0];
  const profSelect = collectNodes(panel.el, (n) => n.dataset?.role === 'profession-select')[0];
  const scaleInput = collectNodes(panel.el, (n) => n.dataset?.role === 'scale-input')[0];
  const nameInput = collectNodes(panel.el, (n) => n.dataset?.role === 'name-input')[0];
  const createBtn = collectNodes(panel.el, (n) => n.dataset?.role === 'create-btn')[0];
  const deleteDialog = collectNodes(panel.el, (n) => n.dataset?.role === 'delete-dialog')[0];
  const confirmBtn = collectNodes(panel.el, (n) => n.dataset?.role === 'confirm-delete-btn')[0];
  const cancelBtn = collectNodes(panel.el, (n) => n.dataset?.role === 'cancel-delete-btn')[0];

  assert.equal(createBtn.disabled, true);
  assert.equal(deleteDialog.hidden, true);
  assert.equal(speciesSelect.children.length, 10);
  assert.equal(profSelect.children.length, 6);

  // Species, profession, scale, skin slider, name -> Create packet
  speciesSelect.value = 'rodian';
  speciesSelect.dispatch('change');
  assert.equal(rt.getSnapshot().species, 'rodian');

  profSelect.value = 'scout';
  profSelect.dispatch('change');
  assert.equal(rt.getSnapshot().profession, 'scout');

  scaleInput.value = '1.02';
  scaleInput.dispatch('input');
  assert.equal(rt.getSnapshot().scale, 1.02);

  const skinSlider = collectNodes(panel.el, (n) => n.dataset?.varKey === 'index_color_skin')[0];
  assert.ok(skinSlider);
  skinSlider.value = '7';
  skinSlider.dispatch('input');
  assert.equal(rt.getSnapshot().appearance.index_color_skin, 7);

  nameInput.value = 'Greedo Tetsu';
  nameInput.dispatch('input');
  assert.equal(createBtn.disabled, false);

  createBtn.dispatch('click');
  assert.equal(createdPackets.length, 1);
  assert.equal(parseClientCreateCharacter(createdPackets[0]).characterName, 'Greedo Tetsu');

  // Open DeleteAvatarConfirmation -> Cancel
  const delBtn = collectNodes(panel.el, (n) => n.dataset?.characterId === '777')[0];
  assert.ok(delBtn);
  delBtn.dispatch('click');
  assert.equal(deleteDialog.hidden, false);
  assert.match(collectText(deleteDialog), /DeleteAvatarConfirmation/);
  assert.match(collectText(deleteDialog), /Wedge Antilles/);

  cancelBtn.dispatch('click');
  assert.equal(deleteDialog.hidden, true);
  assert.equal(rt.getSnapshot().deleteStatus, 'cancelled');
  assert.equal(deletedPackets.length, 0);

  // Open again -> Confirm Delete -> DeleteCharacterMessage emitted
  const delBtn2 = collectNodes(panel.el, (n) => n.dataset?.characterId === '777')[0];
  delBtn2.dispatch('click');
  confirmBtn.dispatch('click');
  assert.equal(deleteDialog.hidden, true);
  assert.equal(deletedPackets.length, 1);
  assert.deepEqual(parseDeleteCharacterMessage(deletedPackets[0]), {
    type: 'DeleteCharacterMessage',
    clusterId: 4,
    characterId: '777',
  });

  // Update handles explicit snapshots cleanly, then destroy cleans up DOM & listeners
  panel.update(rt.getSnapshot());
  panel.destroy();
  assert.equal(container.children.length, 0);
  const allListeners = collectNodes(panel.el, () => true).reduce((sum, n) => sum + n.listenerCount(), 0);
  assert.equal(allListeners, 0);
  // Idempotent destroy
  panel.destroy();
});
