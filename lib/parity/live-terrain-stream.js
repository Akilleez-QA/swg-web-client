// Live Tier-0 Terrain Chunk Streamer & Exclusion Manager runtime.
// Wires pure, zero-DOM parity helpers from lib/parity/:
//   - terrain-math.js (DEFAULT_ORIGIN_OFFSET, DEFAULT_UPPER_PAD,
//       DEFAULT_SPHERE_PAD, computeChunkBoundingBox, computeTileVertexNormals,
//       sampleTileFanHeight, selectLodTransitionMorph)
//   - terrain-flora-water.js (swgChunkIndex, evaluateWaterSurfaceAt)
//   - world-tier0.js (LOD_NEIGHBOR_FLAGS, computeChunkLodFromBox,
//       stitchChunkEdges, ExclusionIndex, WorldSpatialIndex)
//
// Zero DOM/window globals, zero Node-only APIs, strict float32/NaN/Infinity guards.
// Strict Historical vs HD separation: LOD & morph profiles default to 'historical'.

import {
  DEFAULT_ORIGIN_OFFSET,
  DEFAULT_SPHERE_PAD,
  DEFAULT_UPPER_PAD,
  computeChunkBoundingBox,
  computeTileVertexNormals,
  sampleTileFanHeight,
  selectLodTransitionMorph,
} from './terrain-math.js';
import {
  evaluateWaterSurfaceAt,
  swgChunkIndex,
} from './terrain-flora-water.js';
import {
  ExclusionIndex,
  LOD_NEIGHBOR_FLAGS,
  WorldSpatialIndex,
  computeChunkLodFromBox,
  stitchChunkEdges,
} from './world-tier0.js';

const f = Math.fround;
const DEFAULT_SWIM_THRESHOLD = f(1.25);

function normalizeZero(v) {
  return v === 0 ? 0 : v;
}

function assertFiniteFloat32(value, name) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new RangeError(`${name} must be a finite number`);
  }
  const fv = f(value);
  if (!Number.isFinite(fv)) {
    throw new RangeError(`${name} must fit within finite float32 range`);
  }
  return normalizeZero(fv);
}

function assertPositiveFiniteFloat32(value, name) {
  const fv = assertFiniteFloat32(value, name);
  if (fv <= 0) {
    throw new RangeError(`${name} must be > 0`);
  }
  return fv;
}

function assertNonNegativeFiniteFloat32(value, name) {
  const fv = assertFiniteFloat32(value, name);
  if (fv < 0) {
    throw new RangeError(`${name} must be >= 0`);
  }
  return fv;
}

function assertPositiveInteger(value, name) {
  if (!Number.isInteger(value) || value <= 0) {
    throw new RangeError(`${name} must be a positive integer`);
  }
  return value;
}

function assertNonNegativeInteger(value, name) {
  if (!Number.isInteger(value) || value < 0) {
    throw new RangeError(`${name} must be a non-negative integer`);
  }
  return value;
}

function assertSafeChunkCoord(value, name) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) {
    throw new RangeError(`${name} must be a safe integer`);
  }
  return normalizeZero(value);
}

function wrapHeading(rad) {
  return normalizeZero(f(Math.atan2(Math.sin(rad), Math.cos(rad))));
}

function chunkKey(cx, cz) {
  return `${cx},${cz}`;
}

function isSafeArrayView(value) {
  if (!ArrayBuffer.isView(value)) return false;
  try {
    const backing = value.buffer;
    return Boolean(backing && !backing.detached);
  } catch {
    return false;
  }
}

function deepFreeze(value, seen = new WeakSet()) {
  if (value === null || typeof value !== 'object') return value;
  if (ArrayBuffer.isView(value)) return value;
  if (seen.has(value)) return value;
  seen.add(value);
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      deepFreeze(value[i], seen);
    }
    return Object.freeze(value);
  }
  const keys = Object.keys(value);
  for (let i = 0; i < keys.length; i += 1) {
    deepFreeze(value[keys[i]], seen);
  }
  return Object.freeze(value);
}

function cloneWaterDescriptor(raw) {
  if (raw === null || raw === undefined) {
    return {
      bakedWaterLot: null,
      useGlobalWater: false,
      globalWaterHeight: 0,
      requireBakedLotForGlobal: false,
      localWaters: [],
      ignoreNonTransparentWater: false,
      swimThreshold: DEFAULT_SWIM_THRESHOLD,
    };
  }
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    throw new TypeError('water state must be an object or null');
  }

  const useGlobalWater = Boolean(raw.useGlobalWater ?? false);
  const globalWaterHeight = assertFiniteFloat32(raw.globalWaterHeight ?? 0, 'water.globalWaterHeight');
  const requireBakedLotForGlobal = Boolean(raw.requireBakedLotForGlobal ?? false);
  const ignoreNonTransparentWater = Boolean(raw.ignoreNonTransparentWater ?? false);
  const swimThreshold = assertNonNegativeFiniteFloat32(
    raw.swimThreshold ?? DEFAULT_SWIM_THRESHOLD,
    'water.swimThreshold',
  );

  let bakedWaterLot = null;
  if (raw.bakedWaterLot !== null && raw.bakedWaterLot !== undefined) {
    if (typeof raw.bakedWaterLot === 'function') {
      bakedWaterLot = raw.bakedWaterLot;
    } else if (typeof raw.bakedWaterLot === 'object') {
      const { bits, stride, rows, half } = raw.bakedWaterLot;
      if (
        !bits ||
        !isSafeArrayView(bits) ||
        !Number.isInteger(stride) ||
        !Number.isInteger(rows) ||
        !Number.isInteger(half) ||
        stride <= 0 ||
        rows <= 0 ||
        half < 0 ||
        bits.length < stride * rows
      ) {
        throw new RangeError('Invalid or truncated water.bakedWaterLot descriptor');
      }
      bakedWaterLot = {
        bits: Uint8Array.from(bits),
        stride,
        rows,
        half,
      };
    } else {
      throw new TypeError('water.bakedWaterLot must be a function, WMAP descriptor, or null');
    }
  }

  const rawLocals = raw.localWaters ?? [];
  if (!Array.isArray(rawLocals)) {
    throw new TypeError('water.localWaters must be an array');
  }
  const localWaters = [];
  for (let i = 0; i < rawLocals.length; i += 1) {
    if (!Object.hasOwn(rawLocals, i) || !rawLocals[i] || typeof rawLocals[i] !== 'object') {
      throw new TypeError(`water.localWaters[${i}] must be an object`);
    }
    const item = rawLocals[i];
    const height = assertFiniteFloat32(item.height, `water.localWaters[${i}].height`);
    const entry = {
      height,
      transparent: item.transparent !== false,
      waterType: typeof item.waterType === 'string' ? item.waterType : 'water',
    };
    if (typeof item.contains === 'function') {
      entry.contains = item.contains;
    } else if (item.rect !== undefined) {
      if (!Array.isArray(item.rect) || item.rect.length < 4) {
        throw new TypeError(`water.localWaters[${i}].rect must be [x0, z0, x1, z1]`);
      }
      entry.rect = [
        assertFiniteFloat32(item.rect[0], `water.localWaters[${i}].rect[0]`),
        assertFiniteFloat32(item.rect[1], `water.localWaters[${i}].rect[1]`),
        assertFiniteFloat32(item.rect[2], `water.localWaters[${i}].rect[2]`),
        assertFiniteFloat32(item.rect[3], `water.localWaters[${i}].rect[3]`),
      ];
    } else if (item.circle !== undefined) {
      if (!item.circle || typeof item.circle !== 'object') {
        throw new TypeError(`water.localWaters[${i}].circle must be an object`);
      }
      entry.circle = {
        x: assertFiniteFloat32(item.circle.x, `water.localWaters[${i}].circle.x`),
        z: assertFiniteFloat32(item.circle.z, `water.localWaters[${i}].circle.z`),
        radius: assertNonNegativeFiniteFloat32(item.circle.radius, `water.localWaters[${i}].circle.radius`),
      };
    }
    localWaters.push(entry);
  }

  return {
    bakedWaterLot,
    useGlobalWater,
    globalWaterHeight,
    requireBakedLotForGlobal,
    localWaters,
    ignoreNonTransparentWater,
    swimThreshold,
  };
}

function summarizeWater(cfg) {
  return {
    useGlobalWater: cfg.useGlobalWater,
    globalWaterHeight: cfg.globalWaterHeight,
    requireBakedLotForGlobal: cfg.requireBakedLotForGlobal,
    ignoreNonTransparentWater: cfg.ignoreNonTransparentWater,
    swimThreshold: cfg.swimThreshold,
    hasBakedWaterLot: cfg.bakedWaterLot !== null,
    localWaterCount: cfg.localWaters.length,
  };
}

function validateExclusionShape(raw, index) {
  if (!raw || typeof raw !== 'object') {
    throw new TypeError(`shapes[${index}] must be an object`);
  }
  if (raw.featherDistance !== undefined) {
    assertNonNegativeFiniteFloat32(raw.featherDistance, `shapes[${index}].featherDistance`);
  }
  if (raw.threshold !== undefined) {
    assertFiniteFloat32(raw.threshold, `shapes[${index}].threshold`);
  }
  if (raw.type === 'circle') {
    assertFiniteFloat32(raw.x, `shapes[${index}].x`);
    assertFiniteFloat32(raw.z, `shapes[${index}].z`);
    assertNonNegativeFiniteFloat32(raw.radius, `shapes[${index}].radius`);
  } else if (raw.type === 'rect') {
    assertFiniteFloat32(raw.x0, `shapes[${index}].x0`);
    assertFiniteFloat32(raw.z0, `shapes[${index}].z0`);
    assertFiniteFloat32(raw.x1, `shapes[${index}].x1`);
    assertFiniteFloat32(raw.z1, `shapes[${index}].z1`);
    if (raw.rotation !== undefined) {
      assertFiniteFloat32(raw.rotation, `shapes[${index}].rotation`);
    }
    if (raw.centerX !== undefined) {
      assertFiniteFloat32(raw.centerX, `shapes[${index}].centerX`);
    }
    if (raw.centerZ !== undefined) {
      assertFiniteFloat32(raw.centerZ, `shapes[${index}].centerZ`);
    }
  } else if (raw.type === 'polygon') {
    if (!Array.isArray(raw.points) || raw.points.length < 3) {
      throw new RangeError(`shapes[${index}].points must have at least 3 [x, z] points`);
    }
    for (let p = 0; p < raw.points.length; p += 1) {
      if (!Object.hasOwn(raw.points, p)) {
        throw new TypeError(`shapes[${index}].points[${p}] must be [x, z]`);
      }
      const pt = raw.points[p];
      if (!Array.isArray(pt) || pt.length < 2) {
        throw new TypeError(`shapes[${index}].points[${p}] must be [x, z]`);
      }
      assertFiniteFloat32(pt[0], `shapes[${index}].points[${p}][0]`);
      assertFiniteFloat32(pt[1], `shapes[${index}].points[${p}][1]`);
    }
  } else {
    throw new RangeError(`Unsupported exclusion shape type: ${raw.type}`);
  }
}

function boxDistance2D(px, pz, box) {
  if (px >= box.minX && px <= box.maxX && pz >= box.minZ && pz <= box.maxZ) return 0;
  const cx = px < box.minX ? box.minX : px > box.maxX ? box.maxX : px;
  const cz = pz < box.minZ ? box.minZ : pz > box.maxZ ? box.maxZ : pz;
  const dx = f(px - cx);
  const dz = f(pz - cz);
  return f(Math.hypot(dx, dz));
}

function cloneStitchMeta(meta) {
  return {
    flags: meta.flags,
    gridWidth: meta.gridWidth,
    vertexCount: meta.vertexCount,
    coreTriangleCount: meta.coreTriangleCount,
    triangleCount: meta.triangleCount,
    collapsedMidpointFanIndices: [...meta.collapsedMidpointFanIndices],
    validationOk: meta.validationOk,
  };
}

function cloneChunkDescriptor(entry) {
  return {
    cx: entry.cx,
    cz: entry.cz,
    key: entry.key,
    bounds: {
      minX: entry.bounds.minX,
      minY: entry.bounds.minY,
      minZ: entry.bounds.minZ,
      maxX: entry.bounds.maxX,
      maxY: entry.bounds.maxY,
      maxZ: entry.bounds.maxZ,
      center: [...entry.bounds.center],
      radius: entry.bounds.radius,
    },
    lodLevel: entry.lodLevel,
    chunkSize: entry.chunkSize,
    desiredSize: entry.desiredSize,
    inBuildRange: entry.inBuildRange,
    morph: entry.morph,
    neighborFlags: entry.neighborFlags,
    larger: [...entry.larger],
    stitch: cloneStitchMeta(entry.stitch),
    hasWater: entry.hasWater,
    exclusionCount: entry.exclusionCount,
    hasNormals: entry.normals !== null,
    lastTouchedSeq: entry.lastTouchedSeq,
  };
}

function compareChunks(a, b) {
  if (a.cz !== b.cz) return a.cz - b.cz;
  return a.cx - b.cx;
}

export function createTerrainStreamRuntime(opts = {}) {
  if (opts !== undefined && opts !== null && (typeof opts !== 'object' || Array.isArray(opts))) {
    throw new TypeError('opts must be an object');
  }
  const options = opts ?? {};

  const chunkWidth = assertPositiveFiniteFloat32(options.chunkWidth ?? 64, 'chunkWidth');
  const streamRadius = assertNonNegativeInteger(options.streamRadius ?? 2, 'streamRadius');
  const maxCachedChunks = assertPositiveInteger(options.maxCachedChunks ?? 64, 'maxCachedChunks');
  const tilesPerChunk = assertPositiveInteger(options.tilesPerChunk ?? 8, 'tilesPerChunk');
  const originOffset = assertNonNegativeInteger(options.originOffset ?? DEFAULT_ORIGIN_OFFSET, 'originOffset');
  const upperPad = assertNonNegativeInteger(options.upperPad ?? DEFAULT_UPPER_PAD, 'upperPad');
  const spherePad = assertNonNegativeFiniteFloat32(options.spherePad ?? DEFAULT_SPHERE_PAD, 'spherePad');
  const defaultHeight = assertFiniteFloat32(options.defaultHeight ?? 0, 'defaultHeight');
  const computeNormals = Boolean(options.computeNormals ?? false);

  const lodProfile = options.lodProfile ?? 'historical';
  if (lodProfile !== 'historical' && lodProfile !== 'hd') {
    throw new RangeError(`Unsupported lodProfile: ${lodProfile}`);
  }
  const morphProfile = options.morphProfile ?? 'historical';
  if (morphProfile !== 'historical' && morphProfile !== 'hd') {
    throw new RangeError(`Unsupported morphProfile: ${morphProfile}`);
  }
  const morphCurve = options.morphCurve ?? 'smoothstep';
  if (morphCurve !== 'linear' && morphCurve !== 'smoothstep') {
    throw new RangeError(`Unsupported morphCurve: ${morphCurve}`);
  }

  const lodThreshold = assertPositiveFiniteFloat32(options.lodThreshold ?? 4, 'lodThreshold');
  const forceHighThreshold = assertNonNegativeFiniteFloat32(
    options.forceHighThreshold ?? 4.5,
    'forceHighThreshold',
  );
  const lodMaxSize = assertPositiveInteger(options.lodMaxSize ?? 64, 'lodMaxSize');
  const useHeightBias = Boolean(options.useHeightBias ?? false);
  const heightBiasFactor = assertNonNegativeFiniteFloat32(options.heightBiasFactor ?? 8, 'heightBiasFactor');
  const heightBiasMax = assertNonNegativeFiniteFloat32(options.heightBiasMax ?? 50, 'heightBiasMax');
  const farTerrainDetailPercent = assertNonNegativeFiniteFloat32(
    options.farTerrainDetailPercent ?? 0,
    'farTerrainDetailPercent',
  );
  const farTerrainRadius = assertNonNegativeFiniteFloat32(options.farTerrainRadius ?? 0, 'farTerrainRadius');
  const farPlane = assertNonNegativeFiniteFloat32(options.farPlane ?? 8192, 'farPlane');
  const distance2d = options.distance2d ?? true;

  const exclusionCellSize = assertPositiveFiniteFloat32(options.exclusionCellSize ?? 128, 'exclusionCellSize');
  const exclusionMaxSpanCells = assertPositiveInteger(options.exclusionMaxSpanCells ?? 8, 'exclusionMaxSpanCells');
  const spatialCellSize = assertPositiveFiniteFloat32(options.spatialCellSize ?? 128, 'spatialCellSize');
  const spatialMaxNodes = assertPositiveInteger(options.spatialMaxNodes ?? 4096, 'spatialMaxNodes');
  const spatialMaxAreas = assertPositiveInteger(options.spatialMaxAreas ?? 1024, 'spatialMaxAreas');
  const spatialEviction = options.spatialEviction ?? 'lru';
  if (spatialEviction !== 'throw' && spatialEviction !== 'lru') {
    throw new RangeError(`Unsupported spatialEviction: ${spatialEviction}`);
  }

  const heightSampler = options.heightSampler ?? null;
  if (heightSampler !== null && typeof heightSampler !== 'function') {
    throw new TypeError('heightSampler must be a function or null');
  }

  const initialWaterConfig = cloneWaterDescriptor(options.water ?? null);
  const poles = 2 * tilesPerChunk + originOffset + upperPad;
  const tileWidth = f(chunkWidth / tilesPerChunk);
  const poleStep = f(tileWidth * f(0.5));
  const morphSpan = assertPositiveFiniteFloat32(options.morphSpan ?? chunkWidth, 'morphSpan');

  // Cache of stitch metadata per neighbor flag bitmask (0..15).
  const stitchCache = new Map();
  function getStitchMeta(flags) {
    const cached = stitchCache.get(flags);
    if (cached) return cached;
    const stitched = stitchChunkEdges({ tilesPerChunk, flags });
    const meta = Object.freeze({
      flags: stitched.flags,
      gridWidth: stitched.gridWidth,
      vertexCount: stitched.vertexCount,
      coreTriangleCount: stitched.coreTriangleCount,
      triangleCount: stitched.triangleCount,
      collapsedMidpointFanIndices: Object.freeze([...stitched.collapsedMidpointFanIndices]),
      validationOk: stitched.validation.ok,
    });
    stitchCache.set(flags, meta);
    return meta;
  }

  // Runtime mutable state.
  const cache = new Map(); // insertion-ordered LRU: oldest first, MRU last
  const activeKeys = new Set();
  const listeners = new Set();
  let exclusionIndex = new ExclusionIndex({
    cellSize: exclusionCellSize,
    maxSpanCells: exclusionMaxSpanCells,
  });
  const spatialIndex = new WorldSpatialIndex({
    cellSize: spatialCellSize,
    maxNodes: spatialMaxNodes,
    maxAreas: spatialMaxAreas,
    eviction: spatialEviction,
  });
  let waterConfig = cloneWaterDescriptor(initialWaterConfig);
  let viewer = {
    initialized: false,
    x: 0,
    y: defaultHeight,
    z: 0,
    heading: 0,
    cx: 0,
    cz: 0,
  };
  let touchSeq = 0;
  let areaSeq = 0;
  let stats = {
    updates: 0,
    streamedIn: 0,
    evictionCount: 0,
    lastEvicted: [],
  };

  function sampleRawHeight(wx, wz) {
    const fx = assertFiniteFloat32(wx, 'x');
    const fz = assertFiniteFloat32(wz, 'z');
    const raw = heightSampler ? heightSampler(fx, fz) : defaultHeight;
    return assertFiniteFloat32(raw, 'sampled height');
  }

  function evalWater(x, z, groundY) {
    return evaluateWaterSurfaceAt(x, z, groundY, {
      chunkWidth,
      bakedWaterLot: waterConfig.bakedWaterLot,
      useGlobalWater: waterConfig.useGlobalWater,
      globalWaterHeight: waterConfig.globalWaterHeight,
      requireBakedLotForGlobal: waterConfig.requireBakedLotForGlobal,
      localWaters: waterConfig.localWaters,
      ignoreNonTransparentWater: waterConfig.ignoreNonTransparentWater,
      swimThreshold: waterConfig.swimThreshold,
    });
  }

  function refreshChunkDynamicFlags(entry) {
    const centerX = entry.bounds.center[0];
    const centerZ = entry.bounds.center[2];
    const centerY = entry.bounds.center[1];
    entry.hasWater = evalWater(centerX, centerZ, centerY).hasWater;
    entry.exclusionCount = exclusionIndex.queryRect(
      entry.bounds.minX,
      entry.bounds.minZ,
      entry.bounds.maxX,
      entry.bounds.maxZ,
    ).length;
  }

  function buildChunkEntry(cx, cz) {
    const originX = assertFiniteFloat32(f(cx * chunkWidth), 'chunk.originX');
    const originZ = assertFiniteFloat32(f(cz * chunkWidth), 'chunk.originZ');
    const heights = new Float32Array(poles * poles);
    for (let j = 0; j < poles; j += 1) {
      const wz = assertFiniteFloat32(f(originZ + f((j - originOffset) * poleStep)), 'pole.z');
      const row = j * poles;
      for (let i = 0; i < poles; i += 1) {
        const wx = assertFiniteFloat32(f(originX + f((i - originOffset) * poleStep)), 'pole.x');
        heights[row + i] = sampleRawHeight(wx, wz);
      }
    }

    const bbox = computeChunkBoundingBox(heights, {
      tilesPerChunk,
      chunkWidth,
      originX,
      originZ,
      originOffset,
      upperPad,
      poles,
      spherePad,
    });

    const normals = computeNormals
      ? computeTileVertexNormals(heights, {
        poles,
        distanceBetweenPoles: poleStep,
        originOffset,
        tilesPerChunk,
        stripPad: true,
      })
      : null;

    const key = chunkKey(cx, cz);
    const areaKey = ++areaSeq;
    const bounds = {
      minX: bbox.min[0],
      minY: bbox.min[1],
      minZ: bbox.min[2],
      maxX: bbox.max[0],
      maxY: bbox.max[1],
      maxZ: bbox.max[2],
      center: bbox.center,
      radius: bbox.radius,
    };

    const entry = {
      cx,
      cz,
      key,
      areaKey,
      heights,
      normals,
      bounds,
      lodLevel: null,
      chunkSize: null,
      desiredSize: null,
      inBuildRange: false,
      morph: 0,
      neighborFlags: 0,
      larger: [false, false, false, false],
      stitch: getStitchMeta(0),
      hasWater: false,
      exclusionCount: 0,
      lastTouchedSeq: 0,
    };
    refreshChunkDynamicFlags(entry);
    return entry;
  }

  function updateEntryLod(entry, vx, vy, vz) {
    const lod = computeChunkLodFromBox(
      [vx, vy, vz],
      {
        minX: entry.bounds.minX,
        minY: entry.bounds.minY,
        minZ: entry.bounds.minZ,
        maxX: entry.bounds.maxX,
        maxY: entry.bounds.maxY,
        maxZ: entry.bounds.maxZ,
      },
      {
        chunkWidth,
        profile: lodProfile,
        threshold: lodThreshold,
        forceHighThreshold,
        maxSize: lodMaxSize,
        useHeightBias,
        heightBiasFactor,
        heightBiasMax,
        farTerrainDetailPercent,
        farTerrainRadius,
        farPlane,
        distance2d,
      },
    );

    if (lod) {
      entry.lodLevel = lod.lodLevel;
      entry.chunkSize = lod.chunkSize;
      entry.desiredSize = lod.desiredSize;
      entry.inBuildRange = lod.inBuildRange;
      const dist = boxDistance2D(vx, vz, entry.bounds);
      const lodStart = f(Math.max(0, f(forceHighThreshold * chunkWidth)));
      const lodEnd = f(lodStart + morphSpan);
      const m = selectLodTransitionMorph(dist, lodStart, lodEnd, {
        profile: morphProfile,
        curve: morphCurve,
      });
      entry.morph = m.morph;
    } else {
      entry.lodLevel = null;
      entry.chunkSize = null;
      entry.desiredSize = null;
      entry.inBuildRange = false;
      entry.morph = 0;
    }
  }

  function recomputeNeighborFlags() {
    for (const key of activeKeys) {
      const entry = cache.get(key);
      if (!entry) continue;
      if (entry.chunkSize === null) {
        entry.larger = [false, false, false, false];
        entry.neighborFlags = 0;
        entry.stitch = getStitchMeta(0);
        continue;
      }
      const checkDir = (ncx, ncz) => {
        const nk = chunkKey(ncx, ncz);
        if (!activeKeys.has(nk)) return false;
        const neighbor = cache.get(nk);
        return Boolean(neighbor && neighbor.chunkSize !== null && neighbor.chunkSize > entry.chunkSize);
      };
      const north = checkDir(entry.cx, entry.cz + 1);
      const east = checkDir(entry.cx + 1, entry.cz);
      const south = checkDir(entry.cx, entry.cz - 1);
      const west = checkDir(entry.cx - 1, entry.cz);
      const flags =
        (north ? LOD_NEIGHBOR_FLAGS.NORTH : 0) |
        (east ? LOD_NEIGHBOR_FLAGS.EAST : 0) |
        (south ? LOD_NEIGHBOR_FLAGS.SOUTH : 0) |
        (west ? LOD_NEIGHBOR_FLAGS.WEST : 0);
      entry.larger = [north, east, south, west];
      entry.neighborFlags = flags;
      entry.stitch = getStitchMeta(flags);
    }
  }

  function getActiveChunks() {
    const out = [];
    for (const key of activeKeys) {
      const entry = cache.get(key);
      if (entry) out.push(entry);
    }
    out.sort(compareChunks);
    return out.map(cloneChunkDescriptor);
  }

  function getSnapshot() {
    return deepFreeze({
      config: {
        chunkWidth,
        streamRadius,
        maxCachedChunks,
        tilesPerChunk,
        lodProfile,
        morphProfile,
        lodThreshold,
        forceHighThreshold,
        lodMaxSize,
      },
      viewer: {
        initialized: viewer.initialized,
        x: viewer.x,
        y: viewer.y,
        z: viewer.z,
        heading: viewer.heading,
        cx: viewer.cx,
        cz: viewer.cz,
      },
      activeChunks: getActiveChunks(),
      cachedChunkCount: cache.size,
      activeChunkCount: activeKeys.size,
      water: summarizeWater(waterConfig),
      exclusions: exclusionIndex.stats(),
      spatial: spatialIndex.stats(),
      stats: {
        updates: stats.updates,
        streamedIn: stats.streamedIn,
        evictionCount: stats.evictionCount,
        lastEvicted: stats.lastEvicted.map((e) => ({ ...e })),
      },
    });
  }

  function emit() {
    if (listeners.size === 0) return;
    for (const fn of [...listeners]) {
      fn(getSnapshot());
    }
  }

  function evictExcess(evictedList) {
    while (cache.size > maxCachedChunks) {
      const oldestKey = cache.keys().next().value;
      const oldest = cache.get(oldestKey);
      cache.delete(oldestKey);
      activeKeys.delete(oldestKey);
      if (oldest) {
        spatialIndex.removeArea(oldest.areaKey);
        stats.evictionCount += 1;
        evictedList.push({ cx: oldest.cx, cz: oldest.cz, key: oldest.key });
      }
    }
  }

  function updateViewer(x, z, heading) {
    const fx = assertFiniteFloat32(x, 'x');
    const fz = assertFiniteFloat32(z, 'z');
    const nextHeading = heading === undefined
      ? viewer.heading
      : wrapHeading(assertFiniteFloat32(heading, 'heading'));
    const viewerY = sampleRawHeight(fx, fz);
    const vcx = swgChunkIndex(fx, chunkWidth);
    const vcz = swgChunkIndex(fz, chunkWidth);

    // Collect candidate chunks within streamRadius around (vcx, vcz).
    // Order farthest-first so nearest chunks are touched last (MRU) and survive
    // bounded LRU eviction whenever maxCachedChunks < (2*streamRadius+1)^2.
    const candidates = [];
    for (let dz = -streamRadius; dz <= streamRadius; dz += 1) {
      for (let dx = -streamRadius; dx <= streamRadius; dx += 1) {
        candidates.push({
          cx: vcx + dx,
          cz: vcz + dz,
          dist2: dx * dx + dz * dz,
        });
      }
    }
    candidates.sort((a, b) => {
      if (b.dist2 !== a.dist2) return b.dist2 - a.dist2;
      if (b.cz !== a.cz) return b.cz - a.cz;
      return b.cx - a.cx;
    });

    const evicted = [];
    const candidateKeys = new Set();
    for (const cand of candidates) {
      const key = chunkKey(cand.cx, cand.cz);
      candidateKeys.add(key);
      let entry = cache.get(key);
      if (entry) {
        // Refresh MRU position in Map.
        cache.delete(key);
        cache.set(key, entry);
      } else {
        entry = buildChunkEntry(cand.cx, cand.cz);
        cache.set(key, entry);
        spatialIndex.addArea({
          areaIndex: entry.areaKey,
          areaName: entry.key,
          rect: [entry.bounds.minX, entry.bounds.minZ, entry.bounds.maxX, entry.bounds.maxZ],
          cx: entry.cx,
          cz: entry.cz,
        });
        stats.streamedIn += 1;
      }
      entry.lastTouchedSeq = ++touchSeq;
      updateEntryLod(entry, fx, viewerY, fz);
      evictExcess(evicted);
    }

    activeKeys.clear();
    for (const key of candidateKeys) {
      if (cache.has(key)) activeKeys.add(key);
    }
    recomputeNeighborFlags();

    viewer = {
      initialized: true,
      x: fx,
      y: viewerY,
      z: fz,
      heading: nextHeading,
      cx: vcx,
      cz: vcz,
    };
    stats.updates += 1;
    stats.lastEvicted = evicted;

    emit();
    return getSnapshot();
  }

  function setExclusions(shapes) {
    if (!Array.isArray(shapes)) {
      throw new TypeError('shapes must be an array');
    }
    const nextIndex = new ExclusionIndex({
      cellSize: exclusionCellSize,
      maxSpanCells: exclusionMaxSpanCells,
    });
    for (let i = 0; i < shapes.length; i += 1) {
      if (!Object.hasOwn(shapes, i)) {
        throw new TypeError(`shapes[${i}] must be an object`);
      }
      const raw = shapes[i];
      validateExclusionShape(raw, i);
      nextIndex.add(raw);
    }
    exclusionIndex = nextIndex;
    for (const entry of cache.values()) {
      entry.exclusionCount = exclusionIndex.queryRect(
        entry.bounds.minX,
        entry.bounds.minZ,
        entry.bounds.maxX,
        entry.bounds.maxZ,
      ).length;
    }
    emit();
    return exclusionIndex.stats();
  }

  function setWaterState(water) {
    const nextWater = cloneWaterDescriptor(water);
    waterConfig = nextWater;
    for (const entry of cache.values()) {
      entry.hasWater = evalWater(
        entry.bounds.center[0],
        entry.bounds.center[2],
        entry.bounds.center[1],
      ).hasWater;
    }
    emit();
    return summarizeWater(waterConfig);
  }

  function getChunkLod(cx, cz) {
    const scx = assertSafeChunkCoord(cx, 'cx');
    const scz = assertSafeChunkCoord(cz, 'cz');
    const key = chunkKey(scx, scz);
    const entry = cache.get(key);
    if (!entry) return null;
    return {
      cx: entry.cx,
      cz: entry.cz,
      key: entry.key,
      active: activeKeys.has(key),
      cached: true,
      lodLevel: entry.lodLevel,
      chunkSize: entry.chunkSize,
      desiredSize: entry.desiredSize,
      inBuildRange: entry.inBuildRange,
      morph: entry.morph,
      neighborFlags: entry.neighborFlags,
      larger: [...entry.larger],
      stitch: cloneStitchMeta(entry.stitch),
    };
  }

  function queryExclusions(minX, minZ, maxX, maxZ) {
    const fx0 = assertFiniteFloat32(minX, 'minX');
    const fz0 = assertFiniteFloat32(minZ, 'minZ');
    const fx1 = assertFiniteFloat32(maxX, 'maxX');
    const fz1 = assertFiniteFloat32(maxZ, 'maxZ');
    return exclusionIndex.queryRect(fx0, fz0, fx1, fz1);
  }

  function getHeightAt(x, z) {
    const fx = assertFiniteFloat32(x, 'x');
    const fz = assertFiniteFloat32(z, 'z');
    const cx = swgChunkIndex(fx, chunkWidth);
    const cz = swgChunkIndex(fz, chunkWidth);
    const entry = cache.get(chunkKey(cx, cz));

    let groundY;
    if (entry) {
      const localX = Math.max(0, Math.min(chunkWidth, f(fx - entry.bounds.minX)));
      const localZ = Math.max(0, Math.min(chunkWidth, f(fz - entry.bounds.minZ)));
      const tileX = Math.min(tilesPerChunk - 1, Math.max(0, Math.floor(localX / tileWidth)));
      const tileZ = Math.min(tilesPerChunk - 1, Math.max(0, Math.floor(localZ / tileWidth)));
      const u = Math.max(-1, Math.min(1, ((localX - tileX * tileWidth) / tileWidth) * 2 - 1));
      const v = Math.max(-1, Math.min(1, ((localZ - tileZ * tileWidth) / tileWidth) * 2 - 1));
      groundY = assertFiniteFloat32(
        sampleTileFanHeight(entry.heights, poles, tileX, tileZ, u, v, originOffset),
        'groundY',
      );
    } else {
      groundY = sampleRawHeight(fx, fz);
    }

    const water = evalWater(fx, fz, groundY);
    const ex = exclusionIndex.query(fx, fz);
    const surfaceY = water.hasWater && water.waterHeight > groundY ? water.waterHeight : groundY;

    return {
      x: fx,
      z: fz,
      cx,
      cz,
      groundY,
      height: groundY,
      surfaceY,
      water,
      submerged: water.submerged,
      swimming: water.swimming,
      excluded: ex.excluded,
      blocked: ex.blocked,
      exclusionAmount: ex.amount,
      chunkLoaded: Boolean(entry),
      lodLevel: entry ? entry.lodLevel : null,
    };
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') {
      throw new TypeError('subscribe listener must be a function');
    }
    listeners.add(fn);
    return () => {
      listeners.delete(fn);
    };
  }

  function reset() {
    cache.clear();
    activeKeys.clear();
    spatialIndex.clear();
    exclusionIndex = new ExclusionIndex({
      cellSize: exclusionCellSize,
      maxSpanCells: exclusionMaxSpanCells,
    });
    waterConfig = cloneWaterDescriptor(initialWaterConfig);
    viewer = {
      initialized: false,
      x: 0,
      y: defaultHeight,
      z: 0,
      heading: 0,
      cx: 0,
      cz: 0,
    };
    touchSeq = 0;
    areaSeq = 0;
    stats = {
      updates: 0,
      streamedIn: 0,
      evictionCount: 0,
      lastEvicted: [],
    };
    emit();
    return getSnapshot();
  }

  return {
    updateViewer,
    setExclusions,
    setWaterState,
    getActiveChunks,
    getChunkLod,
    queryExclusions,
    getHeightAt,
    getSnapshot,
    subscribe,
    reset,
  };
}
