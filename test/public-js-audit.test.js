import test from 'node:test';
import assert from 'node:assert/strict';
import { validHost, validPort } from '../public/endpoint.js';

test('endpoint validation enforces strict numeric IPv4 and UDP port bounds', () => {
  for (const host of ['127.0.0.1', '10.0.0.1', '192.0.2.42', '223.255.255.254']) {
    assert.equal(validHost(host), true, host);
  }
  for (const bad of [
    null, undefined, 123, '', 'localhost', '::1', '127.1', '01.2.3.4',
    '0.0.0.0', '0.1.2.3', '224.0.0.1', '239.1.2.3', '169.254.0.1',
    '192.168.1.255', '255.255.255.255', '1.2.3.256', '1.2.3.4\n', '1.2.3.4:44453',
  ]) {
    assert.equal(validHost(bad), false, String(bad));
  }
  for (const port of [1, 44453, 65535]) assert.equal(validPort(port), true, String(port));
  for (const bad of [0, -1, 65536, 1.5, NaN, Infinity, '44453', null, undefined]) {
    assert.equal(validPort(bad), false, String(bad));
  }
});

