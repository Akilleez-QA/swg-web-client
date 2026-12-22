// PERF-02: the HD page renders at the window's backing size (stage CSS size x devicePixelRatio)
// instead of the installed remaster_gfx.cfg 3840x2160.
import test from 'node:test';
import assert from 'node:assert/strict';
import { renderSize, displayFitCfg } from '../public/native/boot.mjs';

const stage = (width, height) => ({ getBoundingClientRect: () => ({ width, height }) });
const hd = { edition: 'hd' };

test('PERF-02 HD renders at stage CSS size x devicePixelRatio at scale 1, 1.5 and 2', () => {
  for (const [dpr, w, h] of [[1, 1500, 813], [1.5, 2250, 1220], [2, 3000, 1626]]) {
    assert.deepEqual(renderSize(hd, stage(1500, 813), { devicePixelRatio: dpr, search: '?render=window' }),
      { width: w, height: h, source: 'window' }, `dpr ${dpr}`);
    // The backbuffer keeps the stage's aspect ratio, so the fitted #canvas box has no letterbox
    // and a CSS point maps back onto the same client pixel at every scale.
    const size = renderSize(hd, stage(1500, 813), { devicePixelRatio: dpr, search: '?render=window' });
    assert.ok(Math.abs(size.width / size.height - 1500 / 813) < 0.002, `ratio at dpr ${dpr}`);
    for (const [cx, cy] of [[0, 0], [750, 406.5], [1499, 812]]) {
      const px = Math.floor(cx * size.width / 1500), py = Math.floor(cy * size.height / 813);
      assert.ok(px >= 0 && px < size.width && py >= 0 && py < size.height);
      assert.ok(Math.abs(px / size.width * 1500 - cx) <= 1 && Math.abs(py / size.height * 813 - cy) <= 1);
    }
  }
});

test('PERF-02 a 4K full-screen page still renders at 4K', () => {
  assert.deepEqual(renderSize(hd, stage(1600, 900), { devicePixelRatio: 2.4, search: '?render=window' }),
    { width: 3840, height: 2160, source: 'window' });
  assert.deepEqual(renderSize(hd, stage(3840, 2160), { devicePixelRatio: 1, search: '?render=window' }),
    { width: 3840, height: 2160, source: 'window' });
});

test('PERF-02 respects explicit choices and native historical sizing', () => {
  assert.equal(renderSize(hd, stage(1500, 813), { devicePixelRatio: 1, search: '?render=install' }), null);
  assert.deepEqual(renderSize(hd, stage(1500, 813), { devicePixelRatio: 1, search: '?render=1920x1080' }),
    { width: 1920, height: 1080, source: 'choice' });
  // Historical keeps the player's options.cfg size, as native does.
  assert.equal(renderSize({ edition: 'historical' }, stage(1500, 813), { devicePixelRatio: 1, search: '?render=window' }), null);
  assert.equal(renderSize({ edition: 'historical' }, stage(1500, 813), { devicePixelRatio: 1, search: '?render=1920x1080' }), null);
  assert.equal(renderSize({ edition: 'historical' }, stage(1500, 813), { devicePixelRatio: 1, search: '' }), null);
  for (const bad of ['?render=0x0', '?render=1920', '?render=1920x1080x2', '?render=-1x5', '?render=abc'])
    assert.equal(renderSize(hd, stage(800, 600), { devicePixelRatio: 1, search: bad }), null, bad);
});

test('PERF-02 clamps degenerate and oversized boxes and ignores unusable input', () => {
  assert.deepEqual(renderSize(hd, stage(100, 50), { devicePixelRatio: 1, search: '?render=window' }), { width: 640, height: 480, source: 'window' });
  assert.deepEqual(renderSize(hd, stage(9000, 9000), { devicePixelRatio: 2, search: '?render=window' }), { width: 7680, height: 4320, source: 'window' });
  assert.equal(renderSize(hd, stage(0, 0), { devicePixelRatio: 1, search: '?render=window' }), null);
  assert.equal(renderSize(hd, stage(NaN, 10), { devicePixelRatio: 1, search: '?render=window' }), null);
  assert.equal(renderSize(hd, null, { devicePixelRatio: 1, search: '?render=window' }), null);
  assert.deepEqual(renderSize(hd, stage(1000, 500), { devicePixelRatio: 0, search: '?render=window' }), { width: 1000, height: 500, source: 'window' });
});

test('PERF-02 display_fit.cfg sets only the ClientGraphics mode keys', () => {
  assert.equal(new TextDecoder().decode(displayFitCfg({ width: 2250, height: 1220 })),
    '[ClientGraphics]\n\tscreenWidth=2250\n\tscreenHeight=1220\n');
});

// Layout guard. The engine resets every saved window position and size when the screen size
// stored with the layout differs from the current one at all (CuiSettings load_form_0006, exact
// equality), and saves the reset layout over the old one. Saved layouts were made at the
// installed 3840x2160, so by default the page must not change the size.
test('PERF-02 layout guard: by default HD keeps the installed size the saved layouts were made at', async () => {
  const { readFileSync, existsSync } = await import('node:fs');
  const src = new URL('../native/source/engine/client/library/clientUserInterface/src/shared/core/CuiSettings.cpp', import.meta.url);
  if (existsSync(src)) {
    const cpp = readFileSync(src, 'utf8');
    // The engine check this guard exists for; if it ever becomes tolerant, revisit the default.
    assert.match(cpp, /localSizeLocationOk = \(currentResolution\.x == s_screenResolution\.x && currentResolution\.y == s_screenResolution\.y\)/);
  }
  for (const search of ['', '?x=1', '?render=', '?render=WINDOW'])
    for (const dpr of [1, 1.5, 2, 2.4])
      assert.equal(renderSize(hd, stage(1501, 812), { devicePixelRatio: dpr, search }), null, `${search} dpr ${dpr}`);
});
