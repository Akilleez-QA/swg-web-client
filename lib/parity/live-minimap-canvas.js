// Zero-DOM Live PlanetMap & Space Radar minimap runtime with Canvas2D projection math.
// Pure ESM, zero external dependencies, Browser/Node safe.

export const WORLD_HALF_EXTENT = 8192;

export const MINIMAP_MODES = Object.freeze(['planet', 'groundRadar', 'spaceRadar']);

export const MINIMAP_LIMITS = Object.freeze({
  defaultWidth: 256,
  defaultHeight: 256,
  minZoom: 1,
  maxZoom: 64,
  defaultZoom: 1,
  defaultHitRadiusPx: 10,
  defaultMaxMarkers: 512,
  maxAllowedMarkers: 4096,
  defaultSpaceRange: 4096,
  minSpaceRange: 100,
  maxSpaceRange: 32768,
  defaultPlanarTiltRad: Math.PI / 6,
  maxSubscribers: 64,
});

const VALID_MODE_SET = new Set(MINIMAP_MODES);
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const MAX_ID_LENGTH = 96;
const MAX_LABEL_LENGTH = 64;

const CATEGORY_COLORS = Object.freeze({
  player: '#ffffff',
  city: '#f5d061',
  cantina: '#ff9f43',
  cloning: '#54a0ff',
  medical: '#5f27cd',
  poi: '#1dd1a1',
  starport: '#00d2d3',
  shuttleport: '#48dbfb',
  travel: '#48dbfb',
  gcw: '#ee5253',
  waypoint: '#feca57',
  mission: '#ff6b6b',
  entity: '#c8d6e5',
  npc: '#a3cb38',
  hostile: '#ff4757',
  friendly: '#2ed573',
  neutral: '#ced6e0',
  station: '#70a1ff',
  mining: '#ffa502',
  asteroid: '#a4b0be',
  missile: '#ff3838',
  other: '#dfe4ea',
});

const KIND_PRIORITY = Object.freeze({
  player: 100,
  missile: 90,
  hostile: 80,
  waypoint: 75,
  mission: 70,
  station: 65,
  friendly: 60,
  starport: 55,
  shuttleport: 52,
  travel: 50,
  city: 45,
  cloning: 42,
  medical: 40,
  cantina: 38,
  gcw: 35,
  mining: 32,
  neutral: 30,
  npc: 28,
  entity: 25,
  poi: 20,
  asteroid: 15,
  other: 10,
});

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function normalizeZero(n) {
  return n === 0 ? 0 : n;
}

function clamp(value, lo, hi) {
  if (value < lo) return lo;
  if (value > hi) return hi;
  return value;
}

function sanitizeText(value, maxLen) {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  return trimmed.length > maxLen ? trimmed.slice(0, maxLen) : trimmed;
}

function isValidId(id) {
  return (
    typeof id === 'string' &&
    id.length > 0 &&
    id.length <= MAX_ID_LENGTH &&
    !FORBIDDEN_KEYS.has(id)
  );
}

function quatToYaw(q) {
  if (!q || typeof q !== 'object') return 0;
  const x = isFiniteNumber(q.x) ? q.x : 0;
  const y = isFiniteNumber(q.y) ? q.y : 0;
  const z = isFiniteNumber(q.z) ? q.z : 0;
  const w = isFiniteNumber(q.w) ? q.w : 1;
  const siny = 2 * (w * y + x * z);
  const cosy = 1 - 2 * (y * y + z * z);
  const yaw = Math.atan2(siny, cosy);
  return isFiniteNumber(yaw) ? normalizeZero(yaw) : 0;
}

function normalizeView(view) {
  if (view === undefined || view === null) {
    return {
      width: MINIMAP_LIMITS.defaultWidth,
      height: MINIMAP_LIMITS.defaultHeight,
      centerX: 0,
      centerZ: 0,
      zoom: MINIMAP_LIMITS.defaultZoom,
      mode: 'planet',
      headingRad: 0,
      range: WORLD_HALF_EXTENT,
      planarTiltRad: MINIMAP_LIMITS.defaultPlanarTiltRad,
    };
  }
  if (typeof view !== 'object') return null;

  const width = view.width === undefined ? MINIMAP_LIMITS.defaultWidth : view.width;
  const height = view.height === undefined ? MINIMAP_LIMITS.defaultHeight : view.height;
  const centerX = view.centerX === undefined ? 0 : view.centerX;
  const centerZ = view.centerZ === undefined ? 0 : view.centerZ;
  const zoom = view.zoom === undefined ? MINIMAP_LIMITS.defaultZoom : view.zoom;
  const mode = view.mode === undefined ? 'planet' : view.mode;
  const headingRad = view.headingRad === undefined ? 0 : view.headingRad;
  const defaultRange = mode === 'spaceRadar' ? MINIMAP_LIMITS.defaultSpaceRange : WORLD_HALF_EXTENT;
  const range = view.range === undefined ? defaultRange : view.range;
  const planarTiltRad = view.planarTiltRad === undefined ? MINIMAP_LIMITS.defaultPlanarTiltRad : view.planarTiltRad;

  if (
    !isFiniteNumber(width) || width <= 0 ||
    !isFiniteNumber(height) || height <= 0 ||
    !isFiniteNumber(centerX) ||
    !isFiniteNumber(centerZ) ||
    !isFiniteNumber(zoom) || zoom <= 0 ||
    !isFiniteNumber(headingRad) ||
    !isFiniteNumber(range) || range <= 0 ||
    !isFiniteNumber(planarTiltRad) ||
    !VALID_MODE_SET.has(mode)
  ) {
    return null;
  }

  return { width, height, centerX, centerZ, zoom, mode, headingRad, range, planarTiltRad };
}

function getScale(v) {
  const minDim = Math.min(v.width, v.height);
  const halfExtent = v.range / v.zoom;
  return (minDim * 0.5) / halfExtent;
}

/**
 * Project world coordinates (x, z) onto map pixel coordinates (px, py).
 * Convention: +X is East (right), +Z is North (up / smaller py).
 * In 'groundRadar' mode coordinates are rotated relative to view.headingRad
 * (headingRad = 0 faces +Z North; +PI/2 faces +X East).
 */
export function projectWorldToMap(x, z, view) {
  if (!isFiniteNumber(x) || !isFiniteNumber(z)) return null;
  const v = normalizeView(view);
  if (!v) return null;

  const scale = getScale(v);
  if (!isFiniteNumber(scale) || scale <= 0) return null;

  const dx = x - v.centerX;
  const dz = z - v.centerZ;
  if (!isFiniteNumber(dx) || !isFiniteNumber(dz)) return null;

  let rx = dx;
  let rz = dz;
  if (v.mode === 'groundRadar' && v.headingRad !== 0) {
    const cosH = Math.cos(v.headingRad);
    const sinH = Math.sin(v.headingRad);
    rx = dx * cosH - dz * sinH;
    rz = dx * sinH + dz * cosH;
  }

  const px = normalizeZero(v.width * 0.5 + rx * scale);
  const py = normalizeZero(v.height * 0.5 - rz * scale);
  if (!isFiniteNumber(px) || !isFiniteNumber(py)) return null;

  const inBounds = px >= 0 && px <= v.width && py >= 0 && py <= v.height;
  return Object.freeze({ px, py, inBounds });
}

/**
 * Inverse projection from map pixel coordinates (px, py) back to world (x, z).
 */
export function unprojectMapToWorld(px, py, view) {
  if (!isFiniteNumber(px) || !isFiniteNumber(py)) return null;
  const v = normalizeView(view);
  if (!v) return null;

  const scale = getScale(v);
  if (!isFiniteNumber(scale) || scale <= 0) return null;

  const rx = (px - v.width * 0.5) / scale;
  const rz = (v.height * 0.5 - py) / scale;
  if (!isFiniteNumber(rx) || !isFiniteNumber(rz)) return null;

  let dx = rx;
  let dz = rz;
  if (v.mode === 'groundRadar' && v.headingRad !== 0) {
    const cosH = Math.cos(v.headingRad);
    const sinH = Math.sin(v.headingRad);
    dx = rx * cosH + rz * sinH;
    dz = -rx * sinH + rz * cosH;
  }

  const x = normalizeZero(v.centerX + dx);
  const z = normalizeZero(v.centerZ + dz);
  if (!isFiniteNumber(x) || !isFiniteNumber(z)) return null;

  const inBounds =
    x >= -WORLD_HALF_EXTENT && x <= WORLD_HALF_EXTENT &&
    z >= -WORLD_HALF_EXTENT && z <= WORLD_HALF_EXTENT;
  return Object.freeze({ x, z, inBounds });
}

function getMarkerPriority(marker) {
  const key = marker.blipClass || marker.category || marker.kind || 'other';
  return KIND_PRIORITY[key] ?? KIND_PRIORITY.other;
}

function compareHitCandidates(a, b) {
  if (a.distancePx !== b.distancePx) return a.distancePx - b.distancePx;
  const pa = getMarkerPriority(a);
  const pb = getMarkerPriority(b);
  if (pa !== pb) return pb - pa;
  const ia = String(a.id ?? '');
  const ib = String(b.id ?? '');
  if (ia < ib) return -1;
  if (ia > ib) return 1;
  return 0;
}

/**
 * Find the nearest marker within radiusPx of pixel coordinate (px, py).
 */
export function hitTestMarker(px, py, markers, view, radiusPx = MINIMAP_LIMITS.defaultHitRadiusPx) {
  if (!isFiniteNumber(px) || !isFiniteNumber(py)) return null;
  if (!isFiniteNumber(radiusPx) || radiusPx < 0) return null;
  if (!Array.isArray(markers) || markers.length === 0) return null;

  const v = normalizeView(view);
  if (!v) return null;

  let best = null;
  for (let i = 0; i < markers.length; i += 1) {
    const marker = markers[i];
    if (!marker || typeof marker !== 'object') continue;
    if (marker.active === false) continue;
    if (!isFiniteNumber(marker.x) || !isFiniteNumber(marker.z)) continue;

    const pt = projectWorldToMap(marker.x, marker.z, v);
    if (!pt) continue;

    const distancePx = Math.hypot(pt.px - px, pt.py - py);
    if (!isFiniteNumber(distancePx) || distancePx > radiusPx) continue;

    const candidate = {
      ...marker,
      px: pt.px,
      py: pt.py,
      inBounds: pt.inBounds,
      distancePx: normalizeZero(distancePx),
    };
    if (!best || compareHitCandidates(candidate, best) < 0) {
      best = candidate;
    }
  }

  return best ? Object.freeze(best) : null;
}

function normalizeLayer(rawLayer, kind) {
  if (rawLayer === 'planet' || rawLayer === 'groundRadar' || rawLayer === 'spaceRadar' || rawLayer === 'all') {
    return rawLayer;
  }
  if (kind === 'missile' || kind === 'station' || kind === 'mining' || kind === 'asteroid') {
    return 'spaceRadar';
  }
  return 'all';
}

function normalizeCategory(rawCategory) {
  const key = sanitizeText(rawCategory, 32).toLowerCase();
  if (key && Object.hasOwn(CATEGORY_COLORS, key)) return key;
  return 'other';
}

function buildMarkerRecord(input, source = 'manual') {
  if (!input || typeof input !== 'object') return null;
  const id = input.id;
  if (!isValidId(id)) return null;
  if (!isFiniteNumber(input.x) || !isFiniteNumber(input.z)) return null;

  const y = input.y === undefined ? 0 : input.y;
  if (!isFiniteNumber(y)) return null;

  const category = normalizeCategory(input.category ?? input.kind ?? input.blipClass ?? 'other');
  const kind = sanitizeText(input.kind ?? category, 32).toLowerCase() || category;
  const blipClass = input.blipClass !== undefined
    ? normalizeCategory(input.blipClass)
    : (['hostile', 'friendly', 'neutral', 'missile', 'station', 'mining', 'asteroid', 'waypoint'].includes(category)
      ? category
      : undefined);

  const label = sanitizeText(input.label ?? input.name ?? id, MAX_LABEL_LENGTH) || id;
  const headingRad = isFiniteNumber(input.headingRad) ? normalizeZero(input.headingRad) : 0;
  const radius = isFiniteNumber(input.radius) && input.radius >= 0 ? input.radius : 0;
  const layer = normalizeLayer(input.layer, kind);
  const color = typeof input.color === 'string' && /^#[0-9a-f]{3,8}$/i.test(input.color)
    ? input.color
    : (CATEGORY_COLORS[blipClass ?? category] ?? CATEGORY_COLORS.other);

  const rec = {
    id,
    label,
    kind,
    category,
    layer,
    color,
    x: normalizeZero(input.x),
    y: normalizeZero(y),
    z: normalizeZero(input.z),
    headingRad,
    radius,
    active: input.active !== false,
    source: source === 'parity' ? 'parity' : 'manual',
  };
  if (blipClass) rec.blipClass = blipClass;
  if (isFiniteNumber(input.distance) && input.distance >= 0) rec.distance = input.distance;
  if (typeof input.outOfRange === 'boolean') rec.outOfRange = input.outOfRange;
  if (input.status !== undefined) rec.status = sanitizeText(String(input.status), 32);
  if (isFiniteNumber(input.vx) && isFiniteNumber(input.vy) && isFiniteNumber(input.vz)) {
    rec.vx = normalizeZero(input.vx);
    rec.vy = normalizeZero(input.vy);
    rec.vz = normalizeZero(input.vz);
  }
  return Object.freeze(rec);
}

function markerVisibleInMode(marker, mode) {
  if (!marker || marker.active === false) return false;
  if (marker.layer === 'all') {
    if (mode === 'spaceRadar') {
      return marker.kind === 'player' || marker.kind === 'waypoint' || marker.kind === 'missile' ||
        marker.category === 'hostile' || marker.category === 'friendly' || marker.category === 'neutral' ||
        marker.category === 'station' || marker.category === 'mining' || marker.category === 'asteroid';
    }
    return true;
  }
  if (mode === 'planet') return marker.layer === 'planet';
  if (mode === 'groundRadar') return marker.layer === 'groundRadar' || marker.layer === 'planet';
  if (mode === 'spaceRadar') return marker.layer === 'spaceRadar';
  return false;
}

export function getMarkerColor(category) {
  const key = typeof category === 'string' ? category.toLowerCase() : 'other';
  return Object.hasOwn(CATEGORY_COLORS, key) ? CATEGORY_COLORS[key] : CATEGORY_COLORS.other;
}

/**
 * Create a reactive minimap & radar runtime instance.
 */
export function createMinimapRuntime(opts = {}) {
  const options = opts && typeof opts === 'object' ? opts : {};
  const initialMode = VALID_MODE_SET.has(options.mode) ? options.mode : 'planet';
  const width = isFiniteNumber(options.width) && options.width > 0
    ? options.width
    : MINIMAP_LIMITS.defaultWidth;
  const height = isFiniteNumber(options.height) && options.height > 0
    ? options.height
    : MINIMAP_LIMITS.defaultHeight;
  const minZoom = isFiniteNumber(options.minZoom) && options.minZoom > 0
    ? options.minZoom
    : MINIMAP_LIMITS.minZoom;
  const maxZoom = isFiniteNumber(options.maxZoom) && options.maxZoom >= minZoom
    ? options.maxZoom
    : Math.max(minZoom, MINIMAP_LIMITS.maxZoom);
  const initialZoom = isFiniteNumber(options.zoom)
    ? clamp(options.zoom, minZoom, maxZoom)
    : clamp(MINIMAP_LIMITS.defaultZoom, minZoom, maxZoom);
  const initialCenterX = isFiniteNumber(options.centerX)
    ? clamp(options.centerX, -WORLD_HALF_EXTENT, WORLD_HALF_EXTENT)
    : 0;
  const initialCenterZ = isFiniteNumber(options.centerZ)
    ? clamp(options.centerZ, -WORLD_HALF_EXTENT, WORLD_HALF_EXTENT)
    : 0;
  const initialHeadingRad = isFiniteNumber(options.headingRad) ? normalizeZero(options.headingRad) : 0;
  const initialSpaceRange = isFiniteNumber(options.spaceRange) && options.spaceRange > 0
    ? clamp(options.spaceRange, MINIMAP_LIMITS.minSpaceRange, MINIMAP_LIMITS.maxSpaceRange)
    : MINIMAP_LIMITS.defaultSpaceRange;
  const initialGroundRange = isFiniteNumber(options.groundRange) && options.groundRange > 0
    ? options.groundRange
    : WORLD_HALF_EXTENT;
  const planarTiltRad = isFiniteNumber(options.planarTiltRad)
    ? options.planarTiltRad
    : MINIMAP_LIMITS.defaultPlanarTiltRad;
  const maxMarkers = Number.isInteger(options.maxMarkers) && options.maxMarkers >= 1
    ? Math.min(options.maxMarkers, MINIMAP_LIMITS.maxAllowedMarkers)
    : MINIMAP_LIMITS.defaultMaxMarkers;

  const listeners = new Set();
  const markers = new Map();

  let mode = initialMode;
  let centerX = normalizeZero(initialCenterX);
  let centerZ = normalizeZero(initialCenterZ);
  let zoom = initialZoom;
  let headingRad = initialHeadingRad;
  let spaceRange = initialSpaceRange;
  let groundRange = initialGroundRange;
  let planet = sanitizeText(options.planet ?? 'tatooine', 32).toLowerCase() || 'tatooine';
  let scene = sanitizeText(options.scene ?? planet, 64) || planet;
  let player = Object.freeze({ x: centerX, y: 0, z: centerZ, headingRad });
  let selectedId = null;

  function activeRange() {
    if (mode === 'spaceRadar') return spaceRange;
    if (mode === 'groundRadar') return groundRange;
    return WORLD_HALF_EXTENT;
  }

  function currentView() {
    return Object.freeze({
      width,
      height,
      centerX,
      centerZ,
      zoom,
      mode,
      headingRad,
      range: activeRange(),
      planarTiltRad,
    });
  }

  function getRenderList() {
    const view = currentView();
    const scale = getScale(view);
    const cosT = Math.cos(view.planarTiltRad);
    const items = [];

    for (const marker of markers.values()) {
      if (!markerVisibleInMode(marker, mode)) continue;
      const pt = projectWorldToMap(marker.x, marker.z, view);
      if (!pt) continue;

      const dx = marker.x - player.x;
      const dy = marker.y - player.y;
      const dz = marker.z - player.z;
      const distance = mode === 'spaceRadar'
        ? (isFiniteNumber(marker.distance) ? marker.distance : Math.hypot(dx, dy, dz))
        : Math.hypot(marker.x - view.centerX, marker.z - view.centerZ);
      const outOfRange = mode === 'spaceRadar'
        ? (typeof marker.outOfRange === 'boolean' ? marker.outOfRange : distance > spaceRange)
        : false;

      let stemPy = pt.py;
      if (mode === 'spaceRadar') {
        stemPy = normalizeZero(pt.py - dy * scale * cosT);
      }

      items.push(Object.freeze({
        ...marker,
        px: pt.px,
        py: pt.py,
        inBounds: pt.inBounds,
        distance: normalizeZero(distance),
        outOfRange,
        stemPy,
        radiusPx: marker.radius > 0 ? normalizeZero(marker.radius * scale) : 0,
      }));
    }

    items.sort((a, b) => {
      const pa = getMarkerPriority(a);
      const pb = getMarkerPriority(b);
      if (pa !== pb) return pa - pb; // lower priority drawn first; player on top
      if (a.id < b.id) return -1;
      if (a.id > b.id) return 1;
      return 0;
    });

    return Object.freeze(items);
  }

  function getSnapshot() {
    const view = currentView();
    const allMarkers = [...markers.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    const renderList = getRenderList();
    let planetCount = 0;
    let groundRadarCount = 0;
    let spaceRadarCount = 0;
    let missileCount = 0;

    for (let i = 0; i < allMarkers.length; i += 1) {
      const m = allMarkers[i];
      if (markerVisibleInMode(m, 'planet')) planetCount += 1;
      if (markerVisibleInMode(m, 'groundRadar')) groundRadarCount += 1;
      if (markerVisibleInMode(m, 'spaceRadar')) spaceRadarCount += 1;
      if (m.kind === 'missile') missileCount += 1;
    }

    return Object.freeze({
      mode,
      planet,
      scene,
      view,
      player,
      selectedId,
      markerCount: allMarkers.length,
      maxMarkers,
      counts: Object.freeze({
        planet: planetCount,
        groundRadar: groundRadarCount,
        spaceRadar: spaceRadarCount,
        missiles: missileCount,
        total: allMarkers.length,
      }),
      renderList,
      markers: Object.freeze(allMarkers),
    });
  }

  function notify() {
    if (listeners.size === 0) return;
    const snap = getSnapshot();
    for (const fn of [...listeners]) {
      try {
        fn(snap);
      } catch {
        // Isolate subscriber errors so runtime invariants remain intact.
      }
    }
  }

  function setMode(nextMode) {
    if (!VALID_MODE_SET.has(nextMode)) return false;
    if (mode === nextMode) return true;
    mode = nextMode;
    notify();
    return true;
  }

  function setCenter(x, z) {
    if (!isFiniteNumber(x) || !isFiniteNumber(z)) return false;
    centerX = normalizeZero(clamp(x, -WORLD_HALF_EXTENT, WORLD_HALF_EXTENT));
    centerZ = normalizeZero(clamp(z, -WORLD_HALF_EXTENT, WORLD_HALF_EXTENT));
    notify();
    return true;
  }

  function setZoom(nextZoom) {
    if (!isFiniteNumber(nextZoom)) return false;
    zoom = normalizeZero(clamp(nextZoom, minZoom, maxZoom));
    notify();
    return true;
  }

  function panBy(dx, dz) {
    if (!isFiniteNumber(dx) || !isFiniteNumber(dz)) return false;
    centerX = normalizeZero(clamp(centerX + dx, -WORLD_HALF_EXTENT, WORLD_HALF_EXTENT));
    centerZ = normalizeZero(clamp(centerZ + dz, -WORLD_HALF_EXTENT, WORLD_HALF_EXTENT));
    notify();
    return true;
  }

  function upsertMarker(marker) {
    const rec = buildMarkerRecord(marker, 'manual');
    if (!rec) return null;
    if (!markers.has(rec.id) && markers.size >= maxMarkers) return null;
    markers.set(rec.id, rec);
    notify();
    return rec;
  }

  function removeMarker(id) {
    if (!isValidId(id)) return false;
    const removed = markers.delete(id);
    if (removed) {
      if (selectedId === id) selectedId = null;
      notify();
    }
    return removed;
  }

  function hitTest(px, py, radiusPx = MINIMAP_LIMITS.defaultHitRadiusPx) {
    const hit = hitTestMarker(px, py, [...getRenderList()], currentView(), radiusPx);
    selectedId = hit ? hit.id : null;
    notify();
    return hit;
  }

  function putParityMarker(input, addedCount) {
    const rec = buildMarkerRecord(input, 'parity');
    if (!rec) return addedCount;
    if (!markers.has(rec.id) && markers.size >= maxMarkers) return addedCount;
    markers.set(rec.id, rec);
    return addedCount + 1;
  }

  function syncFromParity(snapshot) {
    if (!snapshot || typeof snapshot !== 'object') {
      return { ok: false, updated: 0, markerCount: markers.size };
    }

    // Drop previous parity-sourced markers while preserving manual markers.
    for (const [id, rec] of markers.entries()) {
      if (rec.source === 'parity') markers.delete(id);
    }

    let updated = 0;

    // Resolve shapes from ParityWorldSession.getSnapshot(), createGalaxyRuntime(),
    // createSpaceRuntime(), or a composite object { galaxy, space, world, entities, player }.
    const stores = snapshot.stores && typeof snapshot.stores === 'object' ? snapshot.stores : null;
    const galaxy = snapshot.galaxy && typeof snapshot.galaxy === 'object'
      ? snapshot.galaxy
      : (Array.isArray(snapshot.planetMapLocations) || Array.isArray(snapshot.mapLocations)
        ? snapshot
        : (stores?.galaxy ?? null));
    const space = snapshot.space && typeof snapshot.space === 'object'
      ? snapshot.space
      : (snapshot.flight && snapshot.radar
        ? snapshot
        : (stores?.space ?? null));

    if (typeof snapshot.planet === 'string' && snapshot.planet.trim()) {
      planet = sanitizeText(snapshot.planet, 32).toLowerCase() || planet;
    } else if (typeof galaxy?.planet === 'string' && galaxy.planet.trim()) {
      planet = sanitizeText(galaxy.planet, 32).toLowerCase() || planet;
    }

    if (typeof space?.scene?.name === 'string' && space.scene.name.trim()) {
      scene = sanitizeText(space.scene.name, 64) || scene;
    } else if (typeof snapshot.scene === 'string' && snapshot.scene.trim()) {
      scene = sanitizeText(snapshot.scene, 64) || scene;
    }

    // Player ground position/heading if supplied.
    const rawPlayer = snapshot.player ?? snapshot.world?.player ?? null;
    if (rawPlayer && typeof rawPlayer === 'object') {
      const px = rawPlayer.position?.x ?? rawPlayer.x;
      const py = rawPlayer.position?.y ?? rawPlayer.y ?? 0;
      const pz = rawPlayer.position?.z ?? rawPlayer.z;
      const yaw = isFiniteNumber(rawPlayer.headingRad)
        ? rawPlayer.headingRad
        : (isFiniteNumber(rawPlayer.yaw) ? rawPlayer.yaw : quatToYaw(rawPlayer.rotation ?? rawPlayer.orientation));
      if (isFiniteNumber(px) && isFiniteNumber(pz)) {
        player = Object.freeze({
          x: normalizeZero(px),
          y: isFiniteNumber(py) ? normalizeZero(py) : 0,
          z: normalizeZero(pz),
          headingRad: normalizeZero(yaw),
        });
        headingRad = player.headingRad;
        updated = putParityMarker({
          id: 'player_self',
          label: sanitizeText(rawPlayer.name ?? 'Player', MAX_LABEL_LENGTH) || 'Player',
          kind: 'player',
          category: 'player',
          layer: 'all',
          x: player.x,
          y: player.y,
          z: player.z,
          headingRad: player.headingRad,
        }, updated);
      }
    }

    // Galaxy / PlanetMap locations.
    if (galaxy && typeof galaxy === 'object') {
      const planetLocs = Array.isArray(galaxy.planetMapLocations) ? galaxy.planetMapLocations : [];
      for (let i = 0; i < planetLocs.length; i += 1) {
        const loc = planetLocs[i];
        if (!loc || typeof loc !== 'object') continue;
        const id = isValidId(loc.key) ? `pmap_${loc.key}` : `pmap_${i}`;
        updated = putParityMarker({
          id: id.slice(0, MAX_ID_LENGTH),
          label: loc.name ?? loc.key ?? id,
          kind: loc.category ?? 'poi',
          category: loc.category ?? 'poi',
          layer: 'planet',
          x: loc.x,
          z: loc.z,
          active: loc.active !== false,
        }, updated);
      }

      const rawLocs = Array.isArray(galaxy.mapLocations) ? galaxy.mapLocations : [];
      for (let i = 0; i < rawLocs.length; i += 1) {
        const loc = rawLocs[i];
        if (!loc || typeof loc !== 'object') continue;
        const z = isFiniteNumber(loc.z) ? loc.z : loc.y;
        const keyPart = loc.locationId ?? i;
        const id = `maploc_${String(keyPart).replace(/[^a-z0-9_-]/gi, '_')}`.slice(0, MAX_ID_LENGTH);
        if (markers.has(`pmap_loc_${keyPart}`)) continue;
        updated = putParityMarker({
          id,
          label: loc.locationName ?? loc.name ?? id,
          kind: typeof loc.category === 'string' ? loc.category : 'poi',
          category: typeof loc.category === 'string' ? loc.category : 'poi',
          layer: 'planet',
          x: loc.x,
          z,
          active: loc.inactive ? false : (loc.active !== false),
        }, updated);
      }

      const travelPts = Array.isArray(galaxy.travelPoints) ? galaxy.travelPoints : [];
      for (let i = 0; i < travelPts.length; i += 1) {
        const tp = travelPts[i];
        if (!tp || typeof tp !== 'object') continue;
        const z = isFiniteNumber(tp.z) ? tp.z : tp.y;
        const id = `travel_${String(tp.name ?? tp.locationName ?? i).replace(/[^a-z0-9_-]/gi, '_')}`.slice(0, MAX_ID_LENGTH);
        updated = putParityMarker({
          id,
          label: tp.name ?? tp.locationName ?? id,
          kind: 'starport',
          category: 'starport',
          layer: 'planet',
          x: tp.x,
          y: isFiniteNumber(tp.z) && isFiniteNumber(tp.y) ? tp.y : 0,
          z,
        }, updated);
      }

      const gcwRegions = Array.isArray(galaxy.gcw?.regions) ? galaxy.gcw.regions : [];
      for (let i = 0; i < gcwRegions.length; i += 1) {
        const reg = gcwRegions[i];
        if (!reg || typeof reg !== 'object') continue;
        const id = `gcw_${String(reg.name ?? i).replace(/[^a-z0-9_-]/gi, '_')}`.slice(0, MAX_ID_LENGTH);
        updated = putParityMarker({
          id,
          label: reg.name ?? id,
          kind: 'gcw',
          category: 'gcw',
          layer: 'planet',
          x: reg.x,
          z: reg.z,
          radius: isFiniteNumber(reg.size) && reg.size > 0 ? reg.size : 0,
        }, updated);
      }
    }

    // Ground entities array (if provided directly or under world.entities).
    const entities = Array.isArray(snapshot.entities)
      ? snapshot.entities
      : (Array.isArray(snapshot.world?.entities) ? snapshot.world.entities : []);
    for (let i = 0; i < entities.length; i += 1) {
      const ent = entities[i];
      if (!ent || typeof ent !== 'object' || ent.destroyed) continue;
      const ex = ent.position?.x ?? ent.x;
      const ey = ent.position?.y ?? ent.y ?? 0;
      const ez = ent.position?.z ?? ent.z;
      const id = `ent_${String(ent.id ?? i).replace(/[^a-z0-9_-]/gi, '_')}`.slice(0, MAX_ID_LENGTH);
      updated = putParityMarker({
        id,
        label: ent.name ?? ent.template ?? id,
        kind: ent.kind ?? 'entity',
        category: ent.category ?? ent.kind ?? 'entity',
        layer: 'groundRadar',
        x: ex,
        y: ey,
        z: ez,
        headingRad: isFiniteNumber(ent.yaw) ? ent.yaw : quatToYaw(ent.rotation),
      }, updated);
    }

    // Space runtime (flight, radar contacts, active missiles, ships).
    if (space && typeof space === 'object') {
      if (isFiniteNumber(space.radar?.range) && space.radar.range > 0) {
        spaceRange = clamp(space.radar.range, MINIMAP_LIMITS.minSpaceRange, MINIMAP_LIMITS.maxSpaceRange);
      }

      const viewerPos = space.flight?.position ?? null;
      if (viewerPos && isFiniteNumber(viewerPos.x) && isFiniteNumber(viewerPos.z)) {
        const vy = isFiniteNumber(viewerPos.y) ? viewerPos.y : 0;
        const yaw = quatToYaw(space.flight?.orientation);
        player = Object.freeze({
          x: normalizeZero(viewerPos.x),
          y: normalizeZero(vy),
          z: normalizeZero(viewerPos.z),
          headingRad: yaw,
        });
        headingRad = yaw;
        updated = putParityMarker({
          id: 'player_ship',
          label: space.ship?.name ?? 'Player Ship',
          kind: 'player',
          category: 'player',
          layer: 'spaceRadar',
          x: viewerPos.x,
          y: vy,
          z: viewerPos.z,
          headingRad: yaw,
          vx: space.flight?.velocity?.x,
          vy: space.flight?.velocity?.y,
          vz: space.flight?.velocity?.z,
        }, updated);
      }

      const contacts = Array.isArray(space.radar?.contacts) ? space.radar.contacts : [];
      for (let i = 0; i < contacts.length; i += 1) {
        const c = contacts[i];
        if (!c || typeof c !== 'object') continue;
        let cx = c.x;
        let cy = c.y ?? 0;
        let cz = c.z;
        if ((!isFiniteNumber(cx) || !isFiniteNumber(cz)) && c.spherical && isFiniteNumber(c.distance)) {
          const sx = isFiniteNumber(c.spherical.x) ? c.spherical.x : 0;
          const sy = isFiniteNumber(c.spherical.y) ? c.spherical.y : 0;
          const sz = isFiniteNumber(c.spherical.z) ? c.spherical.z : 0;
          cx = player.x + sx * c.distance;
          cy = player.y + sy * c.distance;
          cz = player.z + sz * c.distance;
        }
        const blipClass = c.blipClass ?? (c.missileId !== undefined ? 'missile' : 'neutral');
        const id = `scontact_${String(c.key ?? c.networkId ?? c.missileId ?? i).replace(/[^a-z0-9_-]/gi, '_')}`.slice(0, MAX_ID_LENGTH);
        updated = putParityMarker({
          id,
          label: c.name ?? c.key ?? id,
          kind: blipClass === 'missile' ? 'missile' : 'ship',
          category: blipClass,
          blipClass,
          layer: 'spaceRadar',
          x: cx,
          y: cy,
          z: cz,
          distance: c.distance,
          outOfRange: c.outOfRange,
        }, updated);
      }

      const activeMissiles = Array.isArray(space.missiles?.active)
        ? space.missiles.active
        : (Array.isArray(space.activeMissiles) ? space.activeMissiles : []);
      for (let i = 0; i < activeMissiles.length; i += 1) {
        const m = activeMissiles[i];
        if (!m || typeof m !== 'object') continue;
        const loc = m.sourceLocation ?? m.targetLocation ?? m.position;
        if (!loc || !isFiniteNumber(loc.x) || !isFiniteNumber(loc.z)) continue;
        const id = `smissile_${String(m.missileId ?? i).replace(/[^a-z0-9_-]/gi, '_')}`.slice(0, MAX_ID_LENGTH);
        updated = putParityMarker({
          id,
          label: `Missile #${m.missileId ?? i}`,
          kind: 'missile',
          category: 'missile',
          blipClass: 'missile',
          layer: 'spaceRadar',
          x: loc.x,
          y: isFiniteNumber(loc.y) ? loc.y : 0,
          z: loc.z,
          status: m.status ?? 'active',
        }, updated);
      }

      // Raw SpaceFlightTracker transforms from world-bridge.js snapshots.
      const shipTransforms = Array.isArray(space.shipTransforms) ? space.shipTransforms : [];
      for (let i = 0; i < shipTransforms.length; i += 1) {
        const st = shipTransforms[i];
        const pos = st?.transform?.position;
        if (!pos || !isFiniteNumber(pos.x) || !isFiniteNumber(pos.z)) continue;
        const id = `sship_${String(st.shipId ?? i).replace(/[^a-z0-9_-]/gi, '_')}`.slice(0, MAX_ID_LENGTH);
        if (markers.has(`scontact_ship_${st.shipId}`)) continue;
        updated = putParityMarker({
          id,
          label: `Ship ${st.shipId ?? i}`,
          kind: 'ship',
          category: 'neutral',
          blipClass: 'neutral',
          layer: 'spaceRadar',
          x: pos.x,
          y: isFiniteNumber(pos.y) ? pos.y : 0,
          z: pos.z,
          vx: st.velocity?.x,
          vy: st.velocity?.y,
          vz: st.velocity?.z,
        }, updated);
      }

      const collisionTransforms = Array.isArray(space.collisionTransforms) ? space.collisionTransforms : [];
      for (let i = 0; i < collisionTransforms.length; i += 1) {
        const ct = collisionTransforms[i];
        const pos = ct?.transform?.position;
        if (!pos || !isFiniteNumber(pos.x) || !isFiniteNumber(pos.z)) continue;
        const id = `scol_${String(ct.networkId ?? i).replace(/[^a-z0-9_-]/gi, '_')}`.slice(0, MAX_ID_LENGTH);
        updated = putParityMarker({
          id,
          label: `Ship ${ct.networkId ?? i}`,
          kind: 'ship',
          category: 'neutral',
          blipClass: 'neutral',
          layer: 'spaceRadar',
          x: pos.x,
          y: isFiniteNumber(pos.y) ? pos.y : 0,
          z: pos.z,
          vx: ct.velocity?.x,
          vy: ct.velocity?.y,
          vz: ct.velocity?.z,
        }, updated);
      }
    }

    if (selectedId && !markers.has(selectedId)) {
      selectedId = null;
    }

    notify();
    return { ok: true, updated, markerCount: markers.size };
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') return () => {};
    if (!listeners.has(fn) && listeners.size >= MINIMAP_LIMITS.maxSubscribers) {
      return () => {};
    }
    listeners.add(fn);
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      listeners.delete(fn);
    };
  }

  function reset() {
    markers.clear();
    mode = initialMode;
    centerX = normalizeZero(initialCenterX);
    centerZ = normalizeZero(initialCenterZ);
    zoom = initialZoom;
    headingRad = initialHeadingRad;
    spaceRange = initialSpaceRange;
    groundRange = initialGroundRange;
    planet = sanitizeText(options.planet ?? 'tatooine', 32).toLowerCase() || 'tatooine';
    scene = sanitizeText(options.scene ?? planet, 64) || planet;
    player = Object.freeze({ x: centerX, y: 0, z: centerZ, headingRad });
    selectedId = null;
    notify();
  }

  return Object.freeze({
    setMode,
    setCenter,
    setZoom,
    panBy,
    upsertMarker,
    removeMarker,
    syncFromParity,
    hitTest,
    getRenderList,
    getSnapshot,
    subscribe,
    reset,
  });
}
