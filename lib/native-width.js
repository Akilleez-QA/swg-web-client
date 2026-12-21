// Telemetry hint for the Emscripten pthread build. Its JS wrappers may
// convert 64-bit pointers to Numbers even when the guest imports i64 memory.
// Inspect the import table without loading the code or compiling a second
// instance. Unknown layouts leave width detection to the running module.
export const WIDTH_PREFIX = 128 * 1024;

export function importsSharedMemory64(bytes, length = bytes?.length) {
  if (!(bytes instanceof Uint8Array) || !Number.isSafeInteger(length) || length < bytes.length ||
      ![0, 97, 115, 109, 1, 0, 0, 0].every((v, i) => bytes[i] === v)) return false;
  let pos = 8, limit = Math.min(bytes.length, WIDTH_PREFIX), last = 0, found = false;
  function byte() {
    if (pos >= limit) throw RangeError();
    return bytes[pos++];
  }
  function unsigned(width = 32) {
    let value = 0;
    for (let shift = 0; shift < width; shift += 7) {
      const b = byte();
      value += (b & 127) * 2 ** shift;
      if (b < 128 && value < 2 ** width && Number.isSafeInteger(value)) return value;
    }
    throw RangeError();
  }
  function nameIs(text) {
    const size = unsigned(), start = pos;
    pos += size;
    if (pos > limit) throw RangeError();
    if (size !== text.length) return false;
    for (let j = 0; j < size; j++) if (bytes[start + j] !== text.charCodeAt(j)) return false;
    return true;
  }
  try {
    while (pos < limit) {
      const id = byte(), size = unsigned(), end = pos + size;
      if (end > length || id > 13 || (id && id <= last)) return false;
      // A second, defined memory would be ambiguous. Later sections need
      // not fit inside the prefix, only their header must be present.
      if (id === 5) return false;
      if (id > 5) return found;
      if (id) last = id;
      if (end > limit) return false;
      if (id !== 2) {
        if (id === 0) {
          // Custom sections (Wasm 5.5.3) must begin with a valid name length.
          const outer = limit;
          limit = end;
          const nameLen = unsigned();
          if (pos + nameLen > end) return false;
          limit = outer;
        }
        pos = end;
        continue;
      }

      const outer = limit;
      limit = end;
      for (let n = unsigned(); n > 0; n--) {
        const env = nameIs('env'), memory = nameIs('memory');
        switch (byte()) {
          case 0: unsigned(); break; // function type index
          case 2: {
            // Limit flags 1 (maximum), 2 (shared), 4 (i64).
            if (found || !env || !memory || byte() !== 7) return false;
            const minimum = unsigned(64), maximum = unsigned(64);
            if (minimum > maximum || maximum > 2 ** 48) return false;
            found = true;
            break;
          }
          case 3: // global
            if (![0x7f, 0x7e, 0x7d, 0x7c, 0x7b, 0x70, 0x6f].includes(byte()) || byte() > 1) return false;
            break;
          case 4: // exception tag
            if (byte() !== 0) return false;
            unsigned();
            break;
          default: return false;
        }
      }
      if (pos !== end) return false;
      limit = outer;
    }
    return found && pos === length;
  } catch {
    return false;
  }
}
