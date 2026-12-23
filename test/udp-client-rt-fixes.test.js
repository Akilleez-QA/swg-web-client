import test from 'node:test';
import assert from 'node:assert/strict';
import { LoginChannel, OP } from '../lib/udp.js';

function orderedPacket(op, stamp, payload = Buffer.alloc(0)) {
  const hdr = Buffer.of(0, op, 0, 0);
  hdr.writeUInt16BE(stamp & 0xffff, 2);
  return Buffer.concat([hdr, payload]);
}

function terminatePacket(code, reason = 6) {
  const pkt = Buffer.alloc(8);
  pkt[1] = OP.terminate;
  pkt.writeUInt32BE(code >>> 0, 2);
  pkt.writeUInt16BE(reason, 6);
  return pkt;
}

test('RT-09-07: LoginChannel filters duplicate/stale/out-of-order packets on ops 26 and 27 independently', () => {
  const received = [];
  const ch = new LoginChannel(() => {}, msg => received.push(Buffer.from(msg)));

  // Truncated and empty-payload ordered packets are dropped cleanly without advancing state.
  ch.process(Buffer.of(0, 26));
  ch.process(Buffer.of(0, 26, 0));
  ch.process(orderedPacket(26, 10));
  ch.process(orderedPacket(27, 5));
  assert.deepEqual(received, []);

  // Channel 26 accepts first packet (stamp 0), then drops duplicate (0) and stale (65535), accepts newer (1).
  ch.process(orderedPacket(26, 0, Buffer.from('a0')));
  ch.process(orderedPacket(26, 0, Buffer.from('dup0')));
  ch.process(orderedPacket(26, 0xffff, Buffer.from('stale')));
  ch.process(orderedPacket(26, 1, Buffer.from('a1')));

  // Channel 27 maintains independent sequence state.
  ch.process(orderedPacket(27, 0xfffe, Buffer.from('b0')));
  ch.process(orderedPacket(27, 0xfffd, Buffer.from('b-stale')));
  ch.process(orderedPacket(27, 0x0002, Buffer.from('b1'))); // wraparound: diff = 4
  ch.process(orderedPacket(27, 0xfffe, Buffer.from('b-old'))); // diff = 0xfffc >= 30000
  ch.process(orderedPacket(27, 0x0002, Buffer.from('b-dup')));
  ch.process(orderedPacket(27, 0x0003, Buffer.from('b2')));

  // Boundary check: diff === 30000 rejected; diff === 29999 accepted.
  ch.process(orderedPacket(26, (1 + 30000) & 0xffff, Buffer.from('too-far')));
  ch.process(orderedPacket(26, (1 + 29999) & 0xffff, Buffer.from('edge-ok')));

  assert.deepEqual(
    received.map(b => b.toString()),
    ['a0', 'a1', 'b0', 'b1', 'b2', 'edge-ok'],
  );
});

test('RT-09-08: LoginChannel validates connectCode on OP.terminate when option is supplied', () => {
  const chDefault = new LoginChannel(() => {}, () => {});
  assert.throws(() => chDefault.process(terminatePacket(0x12345678)), { code: 'closed' });
  assert.throws(() => chDefault.process(Buffer.of(0, OP.terminate)), { code: 'closed' });

  const chChecked = new LoginChannel(() => {}, () => {}, () => {}, () => {}, { connectCode: 0xdeadbeef });
  // Truncated and wrong-code terminates must be ignored cleanly.
  chChecked.process(Buffer.of(0, OP.terminate));
  chChecked.process(Buffer.of(0, OP.terminate, 0xde, 0xad, 0xbe));
  chChecked.process(terminatePacket(0x12345678));
  chChecked.process(terminatePacket(0xdeadbeee));
  // Matching connectCode terminates cleanly.
  assert.throws(() => chChecked.process(terminatePacket(0xdeadbeef)), { code: 'closed' });
});

