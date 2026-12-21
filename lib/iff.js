// IFF lengths are big endian. The data carried inside the chunks is little endian.
export function chunks(buffer, visit, parent = [], offset = 0, end) {
  if (!(buffer instanceof Uint8Array)) throw new Error('Invalid IFF buffer');
  if (!Buffer.isBuffer(buffer)) {
    try { buffer = Buffer.from(buffer.buffer, buffer.byteOffset, buffer.byteLength); }
    catch { throw new Error('Invalid IFF buffer'); }
  }
  end ??= buffer.length;
  if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(end) || offset < 0 || end > buffer.length) {
    throw new Error('Invalid IFF bounds');
  }
  if (parent.length > 24) throw new Error('Invalid IFF nesting');
  while (offset + 8 <= end) {
    const next = offset + 8 + buffer.readUInt32BE(offset + 4);
    if (next > end) throw new Error('Truncated IFF');
    const form = buffer.toString('latin1', offset, offset + 4) === 'FORM';
    const at = form ? offset + 8 : offset;
    if (at + 4 > next) throw new Error('Missing IFF type');
    const tag = buffer.toString('latin1', at, at + 4);
    const data = offset + (form ? 12 : 8);
    if (visit(tag, buffer.subarray(data, next), parent, form) !== false && form) {
      chunks(buffer, visit, [...parent, tag], data, next);
    }
    offset = next;
  }
}
