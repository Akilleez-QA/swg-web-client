import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { opcode } from '../lib/login.js';
import {
  BASELINE_PACKAGE_IDS,
  MAP_DELTA_CMDS,
  OBJECT_TAGS,
  SET_DELTA_CMDS,
} from '../lib/parity/object-baselines.js';
import { SWG_GUILD_PERMISSIONS } from '../lib/parity/ui-mediators-wave2.js';
import { createGuildCityGcwRuntime } from '../lib/parity/live-guild-city-gcw.js';
import { mountGuildCityGcwPanel } from '../public/parity-guild-city-gcw.js';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));

// --- Deterministic binary wire writer (little-endian Archive / AutoByteStream) ---
class WireWriter {
  #parts = [];

  u8(v) {
    this.#parts.push(Buffer.from([v & 0xff]));
    return this;
  }

  u16(v) {
    const b = Buffer.alloc(2);
    b.writeUInt16LE(v >>> 0, 0);
    this.#parts.push(b);
    return this;
  }

  u32(v) {
    const b = Buffer.alloc(4);
    b.writeUInt32LE(v >>> 0, 0);
    this.#parts.push(b);
    return this;
  }

  i32(v) {
    const b = Buffer.alloc(4);
    b.writeInt32LE(v | 0, 0);
    this.#parts.push(b);
    return this;
  }

  f32(v) {
    const b = Buffer.alloc(4);
    b.writeFloatLE(v, 0);
    this.#parts.push(b);
    return this;
  }

  id(v) {
    const b = Buffer.alloc(8);
    b.writeBigInt64LE(BigInt(v), 0);
    this.#parts.push(b);
    return this;
  }

  text(s = '') {
    const raw = Buffer.from(String(s), 'utf8');
    this.u16(raw.length);
    this.#parts.push(raw);
    return this;
  }

  wide(s = '') {
    const str = String(s);
    this.u32(str.length);
    if (str.length > 0) this.#parts.push(Buffer.from(str, 'utf16le'));
    return this;
  }

  stringId(table = '', index = 0, key = '') {
    return this.text(table).u32(index).text(key);
  }

  raw(buf) {
    this.#parts.push(buf);
    return this;
  }

  build() {
    return Buffer.concat(this.#parts);
  }
}

function wireMessage(name, memberCount, writeBody) {
  const w = new WireWriter().u16(memberCount).u32(opcode(name));
  if (writeBody) writeBody(w);
  return w.build();
}

function buildObjectPacket(targetId, wireTag, packageId, payloadBuf, delta = false) {
  const header = new WireWriter()
    .u16(5)
    .u32(opcode(delta ? 'DeltasMessage' : 'BaselinesMessage'))
    .id(targetId)
    .raw(Buffer.from(wireTag, 'ascii'))
    .u8(packageId)
    .u32(payloadBuf.length)
    .build();
  return Buffer.concat([header, payloadBuf]);
}

function encodeAutoDeltaSetBaseline(revision, items, writeItem) {
  const w = new WireWriter().u32(items.length).u32(revision);
  for (const item of items) writeItem(w, item);
  return w.build();
}

function encodeAutoDeltaSetDelta(revision, changes, writeItem) {
  const w = new WireWriter().u32(changes.length).u32(revision);
  for (const ch of changes) {
    w.u8(ch.cmd);
    if (ch.cmd !== SET_DELTA_CMDS.CLEAR) writeItem(w, ch.value);
  }
  return w.build();
}

function encodeAutoDeltaMapBaseline(revision, entries, writeKey, writeValue) {
  const w = new WireWriter().u32(entries.length).u32(revision);
  for (const [k, v] of entries) {
    w.u8(MAP_DELTA_CMDS.ADD);
    writeKey(w, k);
    writeValue(w, v);
  }
  return w.build();
}

function encodeAutoDeltaMapDelta(revision, changes, writeKey, writeValue) {
  const w = new WireWriter().u32(changes.length).u32(revision);
  for (const ch of changes) {
    w.u8(ch.cmd);
    writeKey(w, ch.key);
    writeValue(w, ch.value);
  }
  return w.build();
}

function encodeGildSharedBaseline(targetId, abbrevs, revision = 1) {
  const payload = new WireWriter()
    .u16(5)
    .f32(0)
    .stringId('', 0, '')
    .wide('')
    .i32(1)
    .raw(encodeAutoDeltaSetBaseline(revision, abbrevs, (w, s) => w.text(s)))
    .build();
  return buildObjectPacket(targetId, OBJECT_TAGS.GILD, BASELINE_PACKAGE_IDS.SHARED, payload, false);
}

function encodeGildSharedNpBaseline(targetId, opts = {}) {
  const rev = opts.revision ?? 1;
  const regionMap = opts.regions ?? [];
  const groupMap = opts.groups ?? [];
  const regionHist = opts.regionHistory ?? [];
  const groupHist = opts.groupHistory ?? [];
  const otherRegions = opts.otherGalaxies ?? [];
  const otherGroups = opts.groupOtherGalaxies ?? [];
  const payload = new WireWriter()
    .u16(8)
    .u32(1)
    .stringId('', 0, '')
    .raw(encodeAutoDeltaMapBaseline(rev, regionMap, (w, k) => w.text(k), (w, v) => w.i32(v)))
    .raw(encodeAutoDeltaMapBaseline(rev, groupMap, (w, k) => w.text(k), (w, v) => w.i32(v)))
    .raw(
      encodeAutoDeltaMapBaseline(
        rev,
        regionHist,
        (w, k) => w.text(k.key).i32(k.index),
        (w, v) => w.i32(v),
      ),
    )
    .raw(
      encodeAutoDeltaMapBaseline(
        rev,
        groupHist,
        (w, k) => w.text(k.key).i32(k.index),
        (w, v) => w.i32(v),
      ),
    )
    .raw(
      encodeAutoDeltaMapBaseline(
        rev,
        otherRegions,
        (w, k) => w.text(k.first).text(k.second),
        (w, v) => w.i32(v),
      ),
    )
    .raw(
      encodeAutoDeltaMapBaseline(
        rev,
        otherGroups,
        (w, k) => w.text(k.first).text(k.second),
        (w, v) => w.i32(v),
      ),
    )
    .build();
  return buildObjectPacket(targetId, OBJECT_TAGS.GILD, BASELINE_PACKAGE_IDS.SHARED_NP, payload, false);
}

function encodeGuildResponse(targetId, guildName, memberTitle) {
  return wireMessage('GuildResponseMessage', 4, (w) => {
    w.id(targetId).text(guildName).text(memberTitle);
  });
}

function encodeGcwRegionsRsp(planetRegions) {
  return wireMessage('GcwRegionsRsp', 2, (w) => {
    w.u32(planetRegions.length);
    for (const [planet, regions] of planetRegions) {
      w.text(planet).u32(regions.length);
      for (const [name, x, z, size] of regions) {
        w.text(name).f32(x).f32(z).f32(size);
      }
    }
  });
}

function encodeGcwGroupsRsp(groups) {
  return wireMessage('GcwGroupsRsp', 2, (w) => {
    w.u32(groups.length);
    for (const [groupName, entries] of groups) {
      w.text(groupName).u32(entries.length);
      for (const [k, score] of entries) {
        w.text(k).i32(score);
      }
    }
  });
}

// --- Minimal pure-JS mock DOM for node:test ---
function createMockDocument() {
  class MockElement {
    constructor(tagName) {
      this.tagName = String(tagName).toUpperCase();
      this.className = '';
      this.textContent = '';
      this.value = '';
      this.checked = false;
      this.dataset = {};
      this.style = {};
      this.attributes = new Map();
      this.children = [];
      this.parentNode = null;
      this.listeners = new Map();
    }

    get firstChild() {
      return this.children[0] ?? null;
    }

    setAttribute(name, value) {
      this.attributes.set(name, String(value));
    }

    getAttribute(name) {
      return this.attributes.get(name) ?? null;
    }

    appendChild(child) {
      if (child.parentNode) child.parentNode.removeChild(child);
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

    replaceChildren(...nodes) {
      for (const c of this.children) c.parentNode = null;
      this.children = [];
      for (const n of nodes) this.appendChild(n);
    }

    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(fn);
    }

    removeEventListener(type, fn) {
      const list = this.listeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    }

    dispatchEvent(type, ev = {}) {
      const eventObj = { type, preventDefault() {}, ...ev };
      const list = this.listeners.get(type) ?? [];
      for (const fn of [...list]) fn(eventObj);
    }

    collectText() {
      let out = this.textContent || '';
      for (const child of this.children) {
        out += ` ${child.collectText()}`;
      }
      return out.trim();
    }

    findAll(predicate, acc = []) {
      if (predicate(this)) acc.push(this);
      for (const child of this.children) child.findAll(predicate, acc);
      return acc;
    }

    findByClass(cls) {
      return this.findAll((el) => el.className.split(/\s+/).includes(cls))[0] ?? null;
    }
  }

  return {
    createElement(tag) {
      return new MockElement(tag);
    },
  };
}

function makeClock(start = 1000) {
  let t = start;
  return () => {
    t += 100;
    return t;
  };
}

test('decodes binary GILD baselines/deltas, GuildResponseMessage, GcwRegionsRsp, and GcwGroupsRsp', () => {
  const runtime = createGuildCityGcwRuntime({ planet: 'tatooine', clock: makeClock() });
  const events = [];
  const unsub = runtime.subscribe((snap) => events.push(snap));

  // GILD package 3 baseline (abbrevs) sent as a sliced Uint8Array with non-zero byteOffset
  const gild3Buf = encodeGildSharedBaseline('500', ['1:REBEL', '2:IMP']);
  const padded = Buffer.concat([Buffer.from([0xaa, 0xbb, 0xcc]), gild3Buf, Buffer.from([0xdd])]);
  const gild3Slice = new Uint8Array(padded.buffer, padded.byteOffset + 3, gild3Buf.length);
  assert.equal(runtime.applyPacket(gild3Slice), true);

  // GILD package 3 delta (INSERT 3:HUTT, ERASE 2:IMP)
  const gild3DeltaPayload = new WireWriter()
    .u16(1)
    .u16(4) // fieldIndex 4 = abbrevs
    .raw(
      encodeAutoDeltaSetDelta(
        3,
        [
          { cmd: SET_DELTA_CMDS.INSERT, value: '3:HUTT' },
          { cmd: SET_DELTA_CMDS.ERASE, value: '2:IMP' },
        ],
        (w, s) => w.text(s),
      ),
    )
    .build();
  assert.equal(
    runtime.applyPacket(buildObjectPacket('500', OBJECT_TAGS.GILD, BASELINE_PACKAGE_IDS.SHARED, gild3DeltaPayload, true)),
    true,
  );

  // GILD package 6 baseline (GCW percentiles, history, other galaxies)
  assert.equal(
    runtime.applyPacket(
      encodeGildSharedNpBaseline('500', {
        regions: [['tatooine_bestine', 62], ['naboo_theed', 35]],
        groups: [['combat', 58]],
        regionHistory: [[{ key: 'tatooine_bestine', index: 1 }, 60]],
        groupHistory: [[{ key: 'combat', index: 1 }, 54]],
        otherGalaxies: [[{ first: 'Bria', second: 'tatooine_bestine' }, 48]],
        groupOtherGalaxies: [[{ first: 'Bria', second: 'combat' }, 51]],
      }),
    ),
    true,
  );

  // GILD package 6 delta updating tatooine_bestine imperial percentile to 70
  const gild6DeltaPayload = new WireWriter()
    .u16(1)
    .u16(2) // fieldIndex 2 = gcwImperialScorePercentileThisGalaxy
    .raw(
      encodeAutoDeltaMapDelta(
        2,
        [{ cmd: MAP_DELTA_CMDS.SET, key: 'tatooine_bestine', value: 70 }],
        (w, k) => w.text(k),
        (w, v) => w.i32(v),
      ),
    )
    .build();
  assert.equal(
    runtime.applyPacket(buildObjectPacket('500', OBJECT_TAGS.GILD, BASELINE_PACKAGE_IDS.SHARED_NP, gild6DeltaPayload, true)),
    true,
  );

  // GuildResponseMessage
  assert.equal(runtime.applyPacket(encodeGuildResponse('101', 'Mos Eisley Guard', 'Captain')), true);
  assert.equal(runtime.applyPacket(encodeGuildResponse('102', 'Mos Eisley Guard', 'Scout')), true);

  // GcwRegionsRsp
  assert.equal(
    runtime.applyPacket(
      encodeGcwRegionsRsp([
        ['tatooine', [['bestine', -1290, -3590, 450], ['anchorhead', 40, -5348, 300]]],
      ]),
    ),
    true,
  );

  // GcwGroupsRsp
  assert.equal(
    runtime.applyPacket(
      encodeGcwGroupsRsp([
        ['combat', [['rebel_score', 400], ['imperial_score', 600]]],
        ['space', [['rebel_score', 520], ['imperial_score', 480]]],
      ]),
    ),
    true,
  );

  const guildSummary = runtime.getGuildSummary();
  assert.equal(guildSummary.guildName, 'Mos Eisley Guard');
  assert.deepEqual(guildSummary.abbrevs, ['1:REBEL', '3:HUTT']);
  assert.equal(guildSummary.memberCount, 2);
  assert.equal(guildSummary.guildRecordsCount, 2);

  const gcw = runtime.getGcwStanding();
  assert.equal(gcw.regions.length, 3);
  const bestine = gcw.regions.find((r) => r.key === 'tatooine_bestine');
  assert.ok(bestine);
  assert.equal(bestine.imperialPercent, 70);
  assert.equal(bestine.rebelPercent, 30);
  assert.equal(bestine.controller, 'imperial');
  assert.equal(bestine.x, -1290);
  assert.equal(bestine.size, 450);

  const combatGrp = gcw.groups.find((g) => g.group === 'combat');
  assert.ok(combatGrp);
  assert.equal(combatGrp.imperialPercent, 60);
  assert.equal(combatGrp.rebelPercent, 40);
  assert.equal(gcw.imperialHistory[0].imperialPercent, 60);
  assert.equal(gcw.otherGalaxies[0].galaxy, 'Bria');
  assert.equal(gcw.groupOtherGalaxies[0].group, 'combat');

  assert.ok(events.length >= 7);
  unsub();

  // Snapshots must be frozen
  const snap = runtime.getSnapshot();
  assert.equal(Object.isFrozen(snap), true);
  assert.equal(Object.isFrozen(snap.guild.roster), true);
  assert.equal(Object.isFrozen(snap.gcw.regions), true);
  assert.equal(runtime.getSnapshot().stats.gildUpdates, 4);
  assert.equal(runtime.getSnapshot().stats.gildSchemaLoaded, true);
});

test('handles malformed, non-GILD, and unrelated packets gracefully', () => {
  const runtime = createGuildCityGcwRuntime();

  assert.equal(runtime.applyPacket(null), false);
  assert.equal(runtime.applyPacket('not-bytes'), false);
  assert.equal(runtime.applyPacket(new Uint8Array([1, 2, 3])), false);

  // Truncated GuildResponseMessage
  assert.equal(runtime.applyPacket(wireMessage('GuildResponseMessage', 4, (w) => w.id('1'))), false);

  // Valid unrelated HeartBeat
  assert.equal(runtime.applyPacket(wireMessage('HeartBeat', 1)), false);

  // Valid non-GILD BaselinesMessage (CREO)
  const creoEmpty = new WireWriter().u16(0).build();
  assert.equal(
    runtime.applyPacket(buildObjectPacket('10', OBJECT_TAGS.CREO, BASELINE_PACKAGE_IDS.SHARED, creoEmpty, false)),
    false,
  );

  const stats = runtime.getSnapshot().stats;
  assert.equal(stats.packetsInvalid, 4);
  assert.equal(stats.packetsIgnored, 2);
  assert.equal(stats.packetsApplied, 0);
});

test('supports roster/GCW filters, sponsored list, region selection, prototype safety, and reset', () => {
  const runtime = createGuildCityGcwRuntime({ planet: 'tatooine', clock: makeClock() });

  runtime.applyMessage({
    type: 'GuildMemberUpdate',
    member: {
      key: 'm_lead',
      name: 'Leia',
      title: 'Leader',
      rank: 10,
      permissions: SWG_GUILD_PERMISSIONS.MAIL | SWG_GUILD_PERMISSIONS.SPONSOR | SWG_GUILD_PERMISSIONS.KICK,
      online: true,
      level: 80,
    },
  });
  runtime.applyMessage({
    type: 'GuildMemberUpdate',
    member: {
      key: 'm_scout',
      name: 'Wedge',
      title: 'Pilot',
      rank: 3,
      permissions: SWG_GUILD_PERMISSIONS.MAIL,
      online: false,
      level: 50,
    },
  });
  runtime.applyMessage({
    type: 'GuildSponsorUpdate',
    entry: { key: 'sp_han', name: 'Han', sponsorName: 'Leia', status: 'pending', title: 'Smuggler' },
  });
  runtime.applyMessage({
    type: 'GuildCityUpdate',
    city: { name: 'Anchorhead', planet: 'tatooine', rank: 4, citizens: 42, mayor: 'Leia' },
  });
  runtime.applyMessage({
    type: 'GcwRegionUpdate',
    regionKey: 'tat_contested',
    planet: 'tatooine',
    name: 'Bestine',
    rebel: 51,
    imperial: 49,
  });
  runtime.applyMessage({
    type: 'GcwRegionUpdate',
    regionKey: 'nab_imp',
    planet: 'naboo',
    name: 'Theed',
    rebel: 20,
    imperial: 80,
  });

  // Prototype-pollution keys are safely mapped
  assert.equal(
    runtime.applyMessage({ type: 'GuildMemberUpdate', member: { key: '__proto__', name: 'Safe' } }),
    true,
  );
  assert.equal(Object.prototype.polluted, undefined);

  // Filter: onlineOnly + requiredPermissions array
  runtime.setFilter({ onlineOnly: true, requiredPermissions: ['KICK'] });
  assert.deepEqual(
    runtime.getSnapshot().guild.roster.map((m) => m.name),
    ['Leia'],
  );

  // Filter: search + include offline
  runtime.setFilter({ onlineOnly: false, requiredPermissions: 0, search: 'wedge' });
  assert.deepEqual(
    runtime.getSnapshot().guild.roster.map((m) => m.name),
    ['Wedge'],
  );

  // Filter: minRank/maxRank swap handling + clear search
  runtime.setFilter({ search: '', minRank: 9, maxRank: 2 });
  assert.deepEqual(
    runtime.getSnapshot().guild.roster.map((m) => m.name),
    ['Wedge'],
  );

  // GCW filters & region selection
  runtime.setFilter({ minRank: 0, maxRank: 10, planet: 'tatooine', contestedOnly: true });
  const tatContested = runtime.getGcwStanding().regions;
  assert.equal(tatContested.length, 1);
  assert.equal(tatContested[0].name, 'Bestine');

  assert.equal(runtime.selectRegion('unknown_reg'), null);
  const selected = runtime.selectRegion('Bestine');
  assert.ok(selected);
  assert.equal(selected.key, 'tat_contested');
  assert.equal(runtime.getGcwStanding().selectedRegion.selected, true);
  assert.equal(runtime.selectRegion(null), null);

  // Sponsored & city checks
  assert.equal(runtime.getGuildSummary().pendingCount, 1);
  assert.equal(runtime.getGuildSummary().city.name, 'Anchorhead');

  // Reset clears everything cleanly
  runtime.reset();
  assert.equal(runtime.getGuildSummary().memberCount, 0);
  assert.equal(runtime.getGuildSummary().sponsoredCount, 0);
  assert.equal(runtime.getGuildSummary().city, null);
  assert.equal(runtime.getGcwStanding().allRegionCount, 0);
  assert.equal(runtime.getGcwStanding().selectedRegionKey, null);
});

test('public/parity-guild-city-gcw.js passes static DOM sink and external dependency checks', () => {
  const src = readFileSync(join(REPO_ROOT, 'public/parity-guild-city-gcw.js'), 'utf8');
  const forbidden = [
    /\binnerHTML\b/,
    /\bouterHTML\b/,
    /\binsertAdjacentHTML\b/,
    /\bdocument\.write\b/,
    /\beval\s*\(/,
    /\bnew\s+Function\b/,
    /\bimport\s+.*\s+from\s+['"]/,
    /\bfetch\s*\(/,
  ];
  for (const re of forbidden) {
    assert.equal(re.test(src), false, `Forbidden pattern matched in public/parity-guild-city-gcw.js: ${re}`);
  }
});

test('mountGuildCityGcwPanel mounts, renders all sections, escapes XSS, filters, selects regions, and destroys cleanly', () => {
  const doc = createMockDocument();
  const container = doc.createElement('div');
  const runtime = createGuildCityGcwRuntime({ planet: 'tatooine', guildName: 'Red Squadron', clock: makeClock() });
  const panel = mountGuildCityGcwPanel(container, runtime, { document: doc });

  assert.equal(panel.el.dataset.parityFeature, 'guild-city-gcw');
  assert.equal(container.children.length, 1);

  runtime.applyMessage({
    type: 'GuildMemberUpdate',
    member: {
      key: 'm_luke',
      name: 'Luke<script>alert(1)</script>',
      title: 'Commander',
      rank: 9,
      permissions: SWG_GUILD_PERMISSIONS.MAIL | SWG_GUILD_PERMISSIONS.WAR,
      online: true,
      level: 80,
    },
  });
  runtime.applyMessage({
    type: 'GuildSponsorUpdate',
    entry: { key: 'sp_biggs', name: 'Biggs', sponsorName: 'Luke', status: 'sponsored', title: 'Pilot' },
  });
  runtime.applyMessage({
    type: 'GuildCityUpdate',
    city: { name: 'Bestine Outpost', planet: 'tatooine', rank: 3, citizens: 28, mayor: 'Luke' },
  });
  runtime.applyPacket(
    encodeGcwRegionsRsp([
      ['tatooine', [['bestine', -1290, -3590, 450]]],
    ]),
  );
  runtime.applyPacket(
    encodeGcwGroupsRsp([
      ['combat', [['rebel_score', 750], ['imperial_score', 250]]],
    ]),
  );

  const text = panel.el.collectText();
  assert.match(text, /Red Squadron/);
  assert.match(text, /Luke<script>alert\(1\)<\/script>/);
  assert.match(text, /MAIL, WAR/);
  assert.match(text, /Rank 9: 1/);
  assert.match(text, /Biggs \[sponsored\] by Luke/);
  assert.match(text, /Bestine Outpost/);
  assert.match(text, /R 75% \/ I 25%/);

  // Check balance bars have numeric widths
  const bars = panel.el.findAll((el) => el.className === 'pgcg-balance-bar');
  assert.ok(bars.length >= 2);
  const groupBar = bars[bars.length - 1];
  assert.equal(groupBar.children[0].style.width, '75%');
  assert.equal(groupBar.children[1].style.width, '25%');

  // Click region button selects region in runtime
  const regionBtn = panel.el.findByClass('pgcg-region-btn');
  assert.ok(regionBtn);
  regionBtn.dispatchEvent('click');
  assert.equal(runtime.getGcwStanding().selectedRegionKey, 'tatooine_bestine');
  assert.match(panel.el.collectText(), /Selected: tatooine\/bestine/);

  // Filter input hides non-matching member
  const searchInput = panel.el.findByClass('pgcg-filter-search');
  searchInput.value = 'no_match_zzz';
  searchInput.dispatchEvent('input');
  assert.match(panel.el.collectText(), /No guild members match current filters/);

  // Clear button restores roster
  const clearBtn = panel.el.findByClass('pgcg-filter-clear');
  clearBtn.dispatchEvent('click');
  assert.match(panel.el.collectText(), /Luke<script>alert\(1\)<\/script>/);

  // Destroy detaches element, removes listeners, and ignores subsequent update()
  panel.destroy();
  assert.equal(container.children.length, 0);
  assert.equal(searchInput.listeners.get('input')?.length ?? 0, 0);
  assert.equal(clearBtn.listeners.get('click')?.length ?? 0, 0);
  const textBefore = panel.el.collectText();
  panel.update(runtime.getSnapshot());
  assert.equal(panel.el.collectText(), textBefore);
});
