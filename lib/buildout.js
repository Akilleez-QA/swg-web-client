// Client buildout areas, as SharedBuildoutAreaManager::load and
// WorldSnapshot::load add them to the client's world snapshot.
import { DataTable } from './datatable.js';

const BUILDING_OFFSET = 2000;               // WorldSnapshot cs_buildingObjIdOffset
const CELL_TEMPLATE = 'object/cell/shared_cell.iff';
const u8Proto = Object.getPrototypeOf(Uint8Array.prototype);
const u8Tag = Object.getOwnPropertyDescriptor(u8Proto, Symbol.toStringTag).get;
const u8Buf = Object.getOwnPropertyDescriptor(u8Proto, 'buffer').get;
const u8Off = Object.getOwnPropertyDescriptor(u8Proto, 'byteOffset').get;
const u8Len = Object.getOwnPropertyDescriptor(u8Proto, 'byteLength').get;
const asBuffer = v => {
  if (!ArrayBuffer.isView(v) || u8Tag.call(v) !== 'Uint8Array') return undefined;
  try { return Buffer.isBuffer(v) ? v : Buffer.from(u8Buf.call(v), u8Off.call(v), u8Len.call(v)); }
  catch { return undefined; }
};
const asBigIntId = v => {
  if (typeof v === 'bigint') return v;
  if (Number.isSafeInteger(v)) return BigInt(v);
  throw Error('Buildout has invalid object id');
};

const SAFE_BUILDOUT_NAME = /^[a-z0-9_.-]+$/i;
const isSafeBuildoutName = name =>
  typeof name === 'string' && name.length > 0 && name !== '.' && name !== '..' &&
  !name.includes('..') && SAFE_BUILDOUT_NAME.test(name);

// SharedBuildoutAreaManager: scenes from buildout_scenes, areas from
// areas_<scene>, with areaIndex = sceneIndex*100 + row.
export function buildoutAreas(read, scene) {
  if (typeof read !== 'function' || !isSafeBuildoutName(scene)) return [];
  const scenes = asBuffer(read('datatables/buildout/buildout_scenes.iff'));
  if (!scenes) return [];
  const list = new DataTable(scenes);
  const names = list.rows.map((_, r) => list.value('sceneName', r));
  const i = names.indexOf(scene);
  if (i < 0) return [];
  const bytes = asBuffer(read('datatables/buildout/areas_' + scene + '.iff'));
  if (!bytes) return [];
  const t = new DataTable(bytes), optional = (name, r, fallback) => t.column(name) < 0 ? fallback : t.value(name, r);
  return t.rows.map((_, r) => ({
    areaIndex: i * 100 + r,
    areaName: t.value('area', r),
    rect: [t.value('x1', r), t.value('z1', r), t.value('x2', r), t.value('z2', r)],
    requiredEvent: optional('eventRequired', r, ''),
    // BuildoutArea::getSharedBaseId
    sharedBaseId: BigInt(-(i * 100 + r + 1) * 30000),
  }));
}

// WorldSnapshot::load for one area table. Returns nodes in the same shape
// as readSnapshot. Version 2 ids xor the area index into bits 48 and up.
export function buildoutNodes(read, scene, area, templateName, options) {
  if (typeof read !== 'function' || !isSafeBuildoutName(scene) ||
      !area || typeof area !== 'object' || typeof templateName !== 'function') return [];
  const excludeArea = options && typeof options === 'object' ? options.excludeArea : undefined;
  if (!isSafeBuildoutName(area.areaName) || area.areaName === excludeArea) return [];
  if (!Number.isSafeInteger(area.areaIndex) || area.areaIndex < 0 ||
      !Array.isArray(area.rect) || area.rect.length < 2 || !area.rect.slice(0, 2).every(Number.isFinite)) return [];
  const bytes = asBuffer(read('datatables/buildout/' + scene + '/' + area.areaName + '.iff'));
  if (!bytes) return [];
  const t = new DataTable(bytes);
  for (const name of ['shared_template_crc', 'cell_index', 'px', 'py', 'pz', 'qw', 'qx', 'qy', 'qz', 'radius', 'portal_layout_crc'])
    if (t.column(name) < 0) throw Error('Buildout ' + area.areaName + ' lacks ' + name);
  const v2 = t.column('objid') >= 0;
  if (!v2 && t.column('container') >= 0) throw Error('Buildout ' + area.areaName + ' has container without objid');
  const areaBits = BigInt(area.areaIndex + 1) << 48n;
  let building = asBigIntId(area.sharedBaseId), base = building + BigInt(BUILDING_OFFSET), currentBuilding = 0n, currentCell = 0n;
  const baseStart = base;
  const seen = new Set(), out = [];
  for (let r = 0; r < t.rows.length; r++) {
    const rawCell = t.value('cell_index', r);
    if (!Number.isSafeInteger(rawCell) || rawCell < 0 || rawCell > 0xffffffff)
      throw Error('Buildout ' + area.areaName + ' row ' + r + ' has an invalid cell index');
    const cell = rawCell >>> 0;
    const layout = t.value('portal_layout_crc', r) >>> 0;
    const template = templateName(t.value('shared_template_crc', r) >>> 0);
    if (!template) throw Error('Buildout ' + area.areaName + ' row ' + r + ' has an unknown template');
    let id = 0n, container = 0n;
    if (!v2) {
      if (layout) {
        if (building >= baseStart) throw Error('Buildout ' + area.areaName + ' exceeds building id range');
        id = building++;
        currentBuilding = id;
      } else if (template === CELL_TEMPLATE) {
        if (building >= baseStart) throw Error('Buildout ' + area.areaName + ' exceeds building id range');
        id = building++;
        currentCell = id;
        container = currentBuilding;
      } else if (cell > 0) {
        id = base++;
        container = currentCell;
      } else {
        id = base++;
      }
    } else {
      id = asBigIntId(t.value('objid', r));
      container = asBigIntId(t.value('container', r));
      if (id < 0n) id ^= areaBits;
      if (container < 0n) container ^= areaBits;
    }
    if (layout && (cell !== 0 || container !== 0n)) throw Error('Buildout ' + area.areaName + ' puts a building in a container');
    const local = [t.value('px', r), t.value('py', r), t.value('pz', r)];
    const rotation = [t.value('qx', r), t.value('qy', r), t.value('qz', r), t.value('qw', r)];
    const radius = t.value('radius', r);
    if (!local.every(Number.isFinite) || !rotation.every(Number.isFinite) || !Number.isFinite(radius))
      throw Error('Buildout ' + area.areaName + ' row ' + r + ' has a non-finite transform');
    const position = cell === 0 ? [area.rect[0] + local[0], local[1], area.rect[1] + local[2]] : local;
    if (!position.every(Number.isFinite))
      throw Error('Buildout ' + area.areaName + ' row ' + r + ' has a non-finite transform');
    const normPos = position.map(v => v || 0);
    const normRot = rotation.map(v => v || 0);
    if (!container || seen.has(container))
      out.push({ id, parent: container ? container : 0, cell, template, position: normPos,
        rotation: normRot, radius: radius || 0, portalLayoutCrc: layout, requiredEvent: area.requiredEvent || undefined });
    seen.add(id);
  }
  return out;
}
