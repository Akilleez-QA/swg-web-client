import test from 'node:test';
import assert from 'node:assert/strict';
import { createTerrainStreamRuntime } from '../lib/parity/live-terrain-stream.js';
import { LOD_NEIGHBOR_FLAGS } from '../lib/parity/world-tier0.js';

test('chunk streaming radius activates exact square neighborhood and handles negative coords', () => {
  const rt = createTerrainStreamRuntime({
    chunkWidth: 64,
    streamRadius: 2,
    maxCachedChunks: 64,
    tilesPerChunk: 4,
  });

  const snap0 = rt.updateViewer(10, 20, 0.5);
  assert.equal(snap0.viewer.initialized, true);
  assert.equal(snap0.viewer.cx, 0);
  assert.equal(snap0.viewer.cz, 0);
  assert.equal(snap0.activeChunkCount, 25);
  assert.equal(snap0.cachedChunkCount, 25);
  assert.equal(rt.getActiveChunks().length, 25);
  assert.equal(snap0.stats.updates, 1);
  assert.equal(snap0.stats.streamedIn, 25);
  assert.equal(snap0.stats.evictionCount, 0);

  // Moving to negative coordinates uses swgChunkIndex convention.
  const snap1 = rt.updateViewer(-10, -10, -Math.PI * 0.5);
  assert.equal(snap1.viewer.cx, -1);
  assert.equal(snap1.viewer.cz, -1);
  assert.equal(snap1.activeChunkCount, 25);
  // Overlap between [0-2..0+2]x[0-2..0+2] and [-1-2..-1+2]x[-1-2..-1+2] is 4x4 = 16.
  // So 9 new chunks should be streamed in (25 + 9 = 34 cached).
  assert.equal(snap1.cachedChunkCount, 34);
  assert.equal(snap1.stats.streamedIn, 34);
  assert.equal(snap1.stats.evictionCount, 0);

  // Snapshot immutability: mutating returned arrays/objects must not corrupt runtime.
  const activeCopy = rt.getActiveChunks();
  activeCopy[0].lodLevel = 999;
  activeCopy[0].larger[0] = true;
  activeCopy.length = 0;
  assert.equal(rt.getActiveChunks().length, 25);
  assert.notEqual(rt.getActiveChunks()[0].lodLevel, 999);
});

test('LOD transitions increase monotonically with distance and set neighbor edge-stitch flags', () => {
  const rt = createTerrainStreamRuntime({
    chunkWidth: 64,
    streamRadius: 4,
    maxCachedChunks: 128,
    tilesPerChunk: 4,
    lodThreshold: 0.4,
    forceHighThreshold: 0,
    lodMaxSize: 64,
    lodProfile: 'historical',
    morphProfile: 'historical',
  });

  rt.updateViewer(32, 32, 0);

  const c0 = rt.getChunkLod(0, 0);
  const c1 = rt.getChunkLod(1, 0);
  const c2 = rt.getChunkLod(2, 0);
  const c4 = rt.getChunkLod(4, 0);

  assert.ok(c0 && c1 && c2 && c4);
  assert.equal(c0.chunkSize, 1);
  assert.equal(c0.lodLevel, 0);
  assert.equal(c0.morph, 0); // Historical profile strictly snaps (morph=0).

  assert.equal(c1.chunkSize, 2);
  assert.ok(c2.chunkSize >= c1.chunkSize);
  assert.ok(c4.chunkSize > c1.chunkSize);
  assert.ok(c4.lodLevel > c0.lodLevel);

  // Center chunk (0,0) is surrounded by coarser neighbors on all 4 sides.
  assert.equal(c0.neighborFlags, LOD_NEIGHBOR_FLAGS.NORTH | LOD_NEIGHBOR_FLAGS.WEST | LOD_NEIGHBOR_FLAGS.SOUTH | LOD_NEIGHBOR_FLAGS.EAST);
  assert.deepEqual(c0.larger, [true, true, true, true]);
  assert.equal(c0.stitch.validationOk, true);
  assert.equal(c0.stitch.collapsedMidpointFanIndices.length, 4);

  // Outermost chunk (4,0) is coarser than its west neighbor (3,0), so WEST flag must be false.
  assert.equal(Boolean(c4.neighborFlags & LOD_NEIGHBOR_FLAGS.WEST), false);
  assert.equal(c4.larger[3], false);
  assert.equal(c4.stitch.validationOk, true);

  // Opt-in HD morph produces non-zero morph factor at mid-distance.
  const rtHd = createTerrainStreamRuntime({
    chunkWidth: 64,
    streamRadius: 3,
    maxCachedChunks: 64,
    tilesPerChunk: 4,
    lodThreshold: 1,
    forceHighThreshold: 0,
    lodProfile: 'hd',
    morphProfile: 'hd',
    morphSpan: 256,
  });
  rtHd.updateViewer(32, 32);
  const hdFar = rtHd.getChunkLod(3, 0);
  assert.ok(hdFar && hdFar.morph > 0 && hdFar.morph <= 1);
});

test('exclusion index queries support circle, rect, polygon, feather, and atomic rejection', () => {
  const rt = createTerrainStreamRuntime({
    chunkWidth: 64,
    streamRadius: 1,
    tilesPerChunk: 4,
  });
  rt.updateViewer(0, 0);

  const stats = rt.setExclusions([
    { id: 'c1', type: 'circle', kind: 'exclude', x: 10, z: 10, radius: 15, featherDistance: 0.5 },
    { id: 'r1', type: 'rect', kind: 'blocked', x0: -50, z0: -20, x1: -20, z1: 10 },
    {
      id: 'p1',
      type: 'polygon',
      kind: 'exclude',
      points: [[40, -10], [80, -10], [60, 30]],
      featherDistance: 2,
    },
  ]);

  assert.equal(stats.shapeCount, 3);
  const qCircle = rt.queryExclusions(0, 0, 20, 20);
  assert.deepEqual(qCircle.map((s) => s.id), ['c1']);

  const qAll = rt.queryExclusions(-100, -100, 100, 100);
  assert.deepEqual(qAll.map((s) => s.id), ['c1', 'r1', 'p1']);

  // Reversed rect bounds normalize identically.
  assert.deepEqual(rt.queryExclusions(20, 20, 0, 0), qCircle);

  // Height query exposes exclusion and blocked flags.
  const insideCircle = rt.getHeightAt(10, 10);
  assert.equal(insideCircle.excluded, true);
  assert.equal(insideCircle.exclusionAmount, 1);

  const insideRect = rt.getHeightAt(-35, -5);
  assert.equal(insideRect.blocked, true);

  const outsideAll = rt.getHeightAt(200, 200);
  assert.equal(outsideAll.excluded, false);
  assert.equal(outsideAll.blocked, false);

  // Atomic rejection: invalid shape leaves prior exclusions untouched.
  assert.throws(
    () => rt.setExclusions([{ id: 'bad', type: 'circle', x: NaN, z: 0, radius: 10 }]),
    RangeError,
  );
  assert.throws(
    () => rt.setExclusions([{ id: 'bad2', type: 'circle', x: 0, z: 0, radius: 10, featherDistance: Infinity }]),
    RangeError,
  );
  assert.equal(rt.getSnapshot().exclusions.shapeCount, 3);
  assert.deepEqual(rt.queryExclusions(0, 0, 20, 20).map((s) => s.id), ['c1']);
});

test('height and water sampling combine tile-fan terrain heights with global and local water tables', () => {
  // Linear ramp h(x, z) = 0.1 * x - 0.05 * z (exact on 8-triangle tile fan).
  const rt = createTerrainStreamRuntime({
    chunkWidth: 64,
    streamRadius: 1,
    tilesPerChunk: 4,
    computeNormals: true,
    heightSampler: (x, z) => 0.1 * x - 0.05 * z,
    water: {
      useGlobalWater: true,
      globalWaterHeight: 0,
      swimThreshold: 1.5,
      localWaters: [
        { height: 5, rect: [10, 10, 30, 30], waterType: 'river' },
      ],
    },
  });

  rt.updateViewer(0, 0);

  // Cached chunk point with local water override (groundY = 2 - 1 = 1, water = 5, depth = 4 => swimming).
  const wetLocal = rt.getHeightAt(20, 20);
  assert.equal(wetLocal.chunkLoaded, true);
  assert.ok(Math.abs(wetLocal.groundY - 1) < 1e-4);
  assert.equal(wetLocal.water.source, 'local');
  assert.equal(wetLocal.water.waterType, 'river');
  assert.equal(wetLocal.water.waterHeight, 5);
  assert.ok(Math.abs(wetLocal.water.depth - 4) < 1e-4);
  assert.equal(wetLocal.submerged, true);
  assert.equal(wetLocal.swimming, true);
  assert.equal(wetLocal.surfaceY, 5);

  // Uncached dry point above global water (x = 500, z = 0 => groundY = 50 > 0).
  const dryFar = rt.getHeightAt(500, 0);
  assert.equal(dryFar.chunkLoaded, false);
  assert.ok(Math.abs(dryFar.groundY - 50) < 1e-4);
  assert.equal(dryFar.submerged, false);
  assert.equal(dryFar.swimming, false);
  assert.equal(dryFar.surfaceY, dryFar.groundY);

  // setWaterState updates water dynamically and validates inputs atomically.
  const summary = rt.setWaterState({
    useGlobalWater: true,
    globalWaterHeight: 60,
    swimThreshold: 2,
    localWaters: [],
  });
  assert.equal(summary.globalWaterHeight, 60);
  assert.equal(summary.localWaterCount, 0);

  const nowWet = rt.getHeightAt(500, 0);
  assert.equal(nowWet.submerged, true);
  assert.equal(nowWet.swimming, true);

  assert.throws(
    () => rt.setWaterState({ useGlobalWater: true, globalWaterHeight: NaN }),
    RangeError,
  );
  assert.equal(rt.getSnapshot().water.globalWaterHeight, 60);
});

test('bounded LRU chunk eviction strictly caps cache size and evicts deterministically', () => {
  const rt = createTerrainStreamRuntime({
    chunkWidth: 64,
    streamRadius: 1, // 3x3 = 9 candidate chunks per update
    maxCachedChunks: 4, // strictly smaller than visible ring
    tilesPerChunk: 4,
  });

  const s1 = rt.updateViewer(32, 32);
  assert.equal(s1.cachedChunkCount, 4);
  assert.equal(s1.activeChunkCount, 4);
  assert.equal(s1.stats.evictionCount, 5);
  assert.equal(s1.stats.lastEvicted.length, 5);
  // Center chunk (0,0) is nearest and must always survive LRU cap.
  assert.ok(rt.getChunkLod(0, 0) !== null);

  // Repeat identical update -> exact same survivors, deterministic order.
  const activeBefore = rt.getActiveChunks().map((c) => c.key);

  // Move far away -> old chunks evicted, cache remains bounded at 4.
  const s2 = rt.updateViewer(64 * 10 + 32, 32);
  assert.equal(s2.cachedChunkCount, 4);
  assert.equal(s2.activeChunkCount, 4);
  assert.equal(rt.getChunkLod(0, 0), null);
  assert.ok(rt.getChunkLod(10, 0) !== null);
  assert.equal(s2.spatial.areaCount, 4);

  // Fresh runtime yields bit-identical active chunk keys.
  const rt2 = createTerrainStreamRuntime({
    chunkWidth: 64,
    streamRadius: 1,
    maxCachedChunks: 4,
    tilesPerChunk: 4,
  });
  rt2.updateViewer(32, 32);
  assert.deepEqual(rt2.getActiveChunks().map((c) => c.key), activeBefore);
});

test('NaN, Infinity, and float32-overflow inputs are rejected without mutating state', () => {
  const rt = createTerrainStreamRuntime({
    chunkWidth: 64,
    streamRadius: 1,
    tilesPerChunk: 4,
  });
  const events = [];
  const unsub = rt.subscribe((snap) => events.push(snap));

  rt.updateViewer(16, 16, 0.25);
  const baseline = rt.getSnapshot();
  assert.equal(events.length, 1);

  for (const bad of [NaN, Infinity, -Infinity, 1e40, -1e40, '0', null]) {
    assert.throws(() => rt.updateViewer(bad, 0), RangeError);
    assert.throws(() => rt.updateViewer(0, bad), RangeError);
    assert.throws(() => rt.getHeightAt(bad, 0), RangeError);
    assert.throws(() => rt.getHeightAt(0, bad), RangeError);
    assert.throws(() => rt.queryExclusions(bad, 0, 1, 1), RangeError);
    assert.throws(() => rt.queryExclusions(0, 0, 1, bad), RangeError);
  }
  assert.throws(() => rt.updateViewer(0, 0, NaN), RangeError);
  assert.throws(() => rt.updateViewer(0, 0, Infinity), RangeError);
  assert.throws(() => rt.getChunkLod(1.5, 0), RangeError);
  assert.throws(() => rt.getChunkLod(0, NaN), RangeError);
  assert.throws(() => rt.subscribe('not-a-fn'), TypeError);

  // Zero spurious emissions and unchanged state.
  assert.equal(events.length, 1);
  assert.deepEqual(rt.getSnapshot(), baseline);

  // Unsubscribe stops notifications.
  unsub();
  rt.updateViewer(128, 0);
  assert.equal(events.length, 1);

  // Sampler returning NaN/Infinity is also rejected cleanly.
  const rtBadSampler = createTerrainStreamRuntime({
    chunkWidth: 64,
    streamRadius: 0,
    tilesPerChunk: 4,
    heightSampler: (x) => (x > 100 ? Infinity : NaN),
  });
  assert.throws(() => rtBadSampler.getHeightAt(10, 0), RangeError);
  assert.throws(() => rtBadSampler.getHeightAt(200, 0), RangeError);
  assert.throws(() => rtBadSampler.updateViewer(10, 0), RangeError);
});

test('reset clears cached chunks, exclusions, stats, and restores initial water state', () => {
  const rt = createTerrainStreamRuntime({
    chunkWidth: 64,
    streamRadius: 1,
    maxCachedChunks: 4,
    tilesPerChunk: 4,
    water: { useGlobalWater: true, globalWaterHeight: 3 },
  });

  const seen = [];
  rt.subscribe((snap) => seen.push(snap.stats.updates));

  rt.updateViewer(32, 32, 1.2);
  rt.setExclusions([{ id: 'e1', type: 'circle', x: 10, z: 10, radius: 20 }]);
  rt.setWaterState({ useGlobalWater: false, globalWaterHeight: 99 });

  const afterReset = rt.reset();
  assert.equal(afterReset.viewer.initialized, false);
  assert.equal(afterReset.viewer.x, 0);
  assert.equal(afterReset.viewer.z, 0);
  assert.equal(afterReset.viewer.heading, 0);
  assert.equal(afterReset.cachedChunkCount, 0);
  assert.equal(afterReset.activeChunkCount, 0);
  assert.equal(afterReset.exclusions.shapeCount, 0);
  assert.equal(afterReset.spatial.areaCount, 0);
  assert.equal(afterReset.water.useGlobalWater, true);
  assert.equal(afterReset.water.globalWaterHeight, 3);
  assert.equal(afterReset.stats.updates, 0);
  assert.equal(afterReset.stats.streamedIn, 0);
  assert.equal(afterReset.stats.evictionCount, 0);
  assert.deepEqual(rt.getActiveChunks(), []);
  assert.equal(rt.getChunkLod(0, 0), null);
  assert.deepEqual(rt.queryExclusions(-100, -100, 100, 100), []);
  // reset() notified subscriber.
  assert.equal(seen[seen.length - 1], 0);
});
