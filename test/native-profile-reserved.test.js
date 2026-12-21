import test from 'node:test';
import assert from 'node:assert/strict';
import { attachUserProfile } from '../public/native/boot.mjs';

for (const edition of ['historical', 'hd']) {
  test(edition + ' supplies its reserved root names before restoring the user profile', async () => {
    const profileNamespace = 'swg-v1-' + edition + '-0123456789ab';
    const inputs = { 'options.cfg': Uint8Array.of(7), 'user.cfg': Uint8Array.of(3) };
    const reserved = edition === 'historical'
      ? ['historical.cfg', 'custom.cfg', 'remaster_gfx.cfg', 'nextgen.cfg', 'hd_environment.cfg']
      : ['historical.cfg', 'hd_environment.cfg'];
    const calls = [];
    const SWGUSERFS = {
      async attach(options) {
        calls.push('attach');
        assert.equal(options.mountpoint, '/swg');
        assert.equal(options.namespace, profileNamespace);
        assert.equal(options.inputs, inputs);
        assert.deepEqual(options.ignoredRootNames, reserved);
        // No mutation of the launch packet or of the next attachment.
        options.ignoredRootNames.pop();
      },
    };
    const screenshots = { attachToUserFs(fs) { assert.equal(fs, SWGUSERFS); calls.push('screenshots'); } };
    for (let i = 0; i < 2; i++)
      await attachUserProfile({ SWGUSERFS }, { edition, profileNamespace }, inputs, { screenshots });
    assert.deepEqual(calls, ['attach', 'screenshots', 'attach', 'screenshots']);
    assert.deepEqual(Object.keys(inputs), ['options.cfg', 'user.cfg']);
  });
}

test('Historical filters mixed root preferences before restore without modifying the saved row', async () => {
  const { historicalFiles } = await import('../lib/native-historical.js');
  const clean = Buffer.from('[ClientAudio]\r\nmusic=0\r\n[ClientGame]\r\nlabel="saved&#;value\x80\x9f"\r\n', 'latin1');
  const mixed = Buffer.concat([clean, Buffer.from('[SharedFile]\nsearchTOC_00_0=sku2_client.toc\n' +
    'searchAbsolute=0\nsearchCache=0\n[NextGen/PostProcessing] // comment\nwaterMirror=1\n' +
    'waterMirrorSeparateVisibility=1\n.include "nextgen.cfg"\n')]);
  const saved = Uint8Array.from(mixed);
  let restore;
  const SWGUSERFS = { async attach(options) { restore = options.mapRestoredFile; } };
  const attach = edition => attachUserProfile({ SWGUSERFS },
    { edition, profileNamespace: 'swg-v1-' + edition + '-0123456789ab' }, {});
  await attach('historical');
  for (const name of ['client.cfg', 'login.cfg', 'live.cfg', 'preload.cfg', 'options.cfg', 'user.cfg']) {
    const output = restore(name.toUpperCase(), saved);
    assert.ok(output instanceof Uint8Array);
    assert.deepEqual(Buffer.from(output), historicalFiles(new Map([[name, mixed]])).get(name));
    assert.equal(Buffer.from(output).toString('latin1'),
      '[ClientAudio]\nmusic=0\n[ClientGame]\nlabel="saved&#;value\x80\x9f"\n[SharedFile]\n');
    assert.equal(restore(name, clean), clean);
    assert.equal(restore('characters/' + name, saved), saved);
  }
  const large = Buffer.from('label="' + 'c'.repeat(150000) + '"\r\n');
  assert.equal(restore('options.cfg', large), large);
  assert.equal(restore('profile.iff', saved), saved);
  assert.deepEqual(saved, Uint8Array.from(mixed));
  await attach('hd');
  assert.equal(restore, undefined);
});
