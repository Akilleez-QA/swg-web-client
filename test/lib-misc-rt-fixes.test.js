import assert from 'node:assert/strict';
import test from 'node:test';
import { parseUniqueJson } from '../lib/native-artwork.js';

test('RT-27-12: parseUniqueJson rejects non-finite numbers such as 1e309 and -1e309', () => {
  for (const bad of ['{"a":1e309}', '{"a":-1e309}', '[1e309]', '1e309', '{"x":{"y":1e309}}']) {
    assert.throws(() => parseUniqueJson(bad), /Invalid native artwork update/, bad);
  }
  assert.deepEqual(parseUniqueJson('{"a":1,"b":1e308,"c":-0.5}'), { a: 1, b: 1e308, c: -0.5 });
});

