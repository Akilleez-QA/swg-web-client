import test from 'node:test';
import assert from 'node:assert/strict';
import { attachUserProfile } from '../public/native/boot.mjs';

for (const edition of ['historical', 'hd']) {
  test(edition + ' supplies its reserved root names before restoring the user profile', async () => {
    const profileNamespace = 'swg-v1-' + edition + '-0123456789ab';
    const inputs = { 'options.cfg': Uint8Array.of(7), 'user.cfg': Uint8Array.of(3) };
    const reserved = edition === 'historical'
      ? ['historical.cfg', 'custom.cfg', 'remaster_gfx.cfg', 'nextgen.cfg']
      : ['historical.cfg'];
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
