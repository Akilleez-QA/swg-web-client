// Browser screenshot export hook for P12 Module.SWGUSERFS, served at
// /native/native-screenshots.mjs. Watches onFileWritten for images written
// under /swg/screenshots/<safe>.{tga,bmp,jpg,jpeg}, keeps a bounded metadata
// ring, and triggers a detached download without adding any overlay over #canvas.

export const SCREENSHOT_MIME_TYPES = Object.freeze({
  tga: 'image/x-tga',
  bmp: 'image/bmp',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
});

const SCREENSHOT_PREFIX = '/swg/screenshots/';
const SCREENSHOT_PATH_RE = /^\/swg\/screenshots\/([A-Za-z0-9][A-Za-z0-9._-]{0,127})\.(tga|bmp|jpe?g)$/i;
const SAFE_BASENAME_RE = /^([A-Za-z0-9][A-Za-z0-9._-]{0,127})\.(tga|bmp|jpe?g)$/i;

function matchScreenshotPath(path) {
  if (typeof path !== 'string' || path.length < 22 ||
      path.slice(0, SCREENSHOT_PREFIX.length).toLowerCase() !== SCREENSHOT_PREFIX ||
      path.includes('\0') || path.includes('..') || path.includes('\\')) {
    return null;
  }
  return SCREENSHOT_PATH_RE.exec(path);
}

export function isScreenshotPath(path) {
  return matchScreenshotPath(path) !== null;
}

export function screenshotMimeType(path) {
  const match = matchScreenshotPath(path);
  return match ? (SCREENSHOT_MIME_TYPES[match[2].toLowerCase()] ?? null) : null;
}

export function sanitizeDownloadName(path) {
  if (typeof path !== 'string' || path.includes('\0')) return null;
  const sep = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
  const base = sep >= 0 ? path.slice(sep + 1) : path;
  if (SAFE_BASENAME_RE.test(base) && !base.includes('..')) {
    return base;
  }
  const dot = base.lastIndexOf('.');
  if (dot <= 0) return null;
  const ext = base.slice(dot + 1).toLowerCase();
  if (!Object.hasOwn(SCREENSHOT_MIME_TYPES, ext)) return null;
  const stem = base
    .slice(0, dot)
    .replace(/\.{2,}/g, '_')
    .replace(/[^A-Za-z0-9._-]/g, '_')
    .replace(/^[._-]+/, '')
    .replace(/[._-]+$/, '')
    .slice(0, 128);
  if (!stem) return null;
  return `${stem}.${ext}`;
}

function toBytes(data) {
  try {
    if (data instanceof Uint8Array) {
      return data.buffer?.detached ? null : data;
    }
    if (ArrayBuffer.isView(data)) {
      if (data.buffer?.detached) return null;
      return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    }
    if (data instanceof ArrayBuffer) {
      if (data.detached) return null;
      return new Uint8Array(data);
    }
    if (typeof SharedArrayBuffer === 'function' && data instanceof SharedArrayBuffer) {
      return new Uint8Array(data);
    }
  } catch {
    return null;
  }
  return null;
}

function sanitizeRevokeDelayMs(value) {
  let n;
  try {
    n = Number(value);
  } catch {
    return 0;
  }
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.min(n, 0x7fffffff);
}

function triggerDownload(bytes, filename, mimeType, { doc, urlApi, BlobCtor, revokeDelayMs }) {
  if (!doc?.createElement || !urlApi?.createObjectURL || !BlobCtor) return false;
  // Copy out of Emscripten HEAP / SharedArrayBuffer views before constructing Blob.
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new BlobCtor([copy], { type: mimeType });
  let url;
  try {
    url = urlApi.createObjectURL(blob);
    const anchor = doc.createElement('a');
    if (!anchor || typeof anchor.click !== 'function') return false;
    anchor.href = url;
    anchor.download = filename;
    anchor.rel = 'noopener noreferrer';
    anchor.hidden = true;
    if (anchor.style) anchor.style.display = 'none';
    // Detached anchor click avoids inserting any DOM overlay over #canvas.
    anchor.click();
    return true;
  } finally {
    if (url && typeof urlApi.revokeObjectURL === 'function') {
      const safeDelay = sanitizeRevokeDelayMs(revokeDelayMs);
      const timer = setTimeout(() => {
        try { urlApi.revokeObjectURL(url); } catch {}
      }, safeDelay);
      timer?.unref?.();
    }
  }
}

const DEFAULT_MAX_BYTES = 64 * 1024 * 1024;

export function createScreenshotExporter(options = {}) {
  const {
    maxHistory = 32,
    maxBytes = DEFAULT_MAX_BYTES,
    onCapture,
    autoDownload = true,
    document: doc = globalThis.document,
    url: urlApi = globalThis.URL,
    Blob: BlobCtor = globalThis.Blob,
    now = Date.now,
    revokeDelayMs = 0,
  } = options ?? {};
  if (!Number.isInteger(maxHistory) || maxHistory < 0) {
    throw new RangeError('maxHistory must be a non-negative integer');
  }
  if (!Number.isInteger(maxBytes) || maxBytes <= 0) {
    throw new RangeError('maxBytes must be a positive integer');
  }
  if (onCapture !== undefined && typeof onCapture !== 'function') {
    throw new TypeError('onCapture must be a function');
  }

  const history = [];
  const attached = new WeakMap();

  function capture(path, data) {
    const match = matchScreenshotPath(path);
    if (!match) return null;
    const view = toBytes(data);
    if (!view || view.byteLength === 0 || view.byteLength > maxBytes) return null;
    const filename = `${match[1]}.${match[2]}`;
    const mimeType = SCREENSHOT_MIME_TYPES[match[2].toLowerCase()] ?? null;
    if (!mimeType) return null;

    let downloaded = false;
    if (autoDownload) {
      downloaded = triggerDownload(view, filename, mimeType, { doc, urlApi, BlobCtor, revokeDelayMs });
    }

    const entry = Object.freeze({
      path,
      filename,
      mimeType,
      bytes: view.byteLength,
      timestamp: now(),
      downloaded,
    });

    if (maxHistory > 0) {
      if (history.length >= maxHistory) history.shift();
      history.push(entry);
    }

    onCapture?.(entry);
    return entry;
  }

  function attachToUserFs(userFs) {
    if (!userFs || typeof userFs !== 'object') return () => {};
    if (attached.has(userFs)) return attached.get(userFs);
    const desc = Object.getOwnPropertyDescriptor(userFs, 'onFileWritten');
    if (desc && !desc.set && (desc.writable === false || Boolean(desc.get))) return () => {};
    if (!desc) {
      if (!Object.isExtensible(userFs)) return () => {};
      let proto = Object.getPrototypeOf(userFs);
      while (proto) {
        const pDesc = Object.getOwnPropertyDescriptor(proto, 'onFileWritten');
        if (pDesc) {
          if (!pDesc.set && (pDesc.writable === false || Boolean(pDesc.get))) return () => {};
          break;
        }
        proto = Object.getPrototypeOf(proto);
      }
    }

    const hadOwn = Object.hasOwn(userFs, 'onFileWritten');
    let prevRaw;
    try {
      prevRaw = userFs.onFileWritten;
    } catch {
      return () => {};
    }
    const previous = typeof prevRaw === 'function' ? prevRaw : null;

    let detached = false;
    const wrapped = function onFileWritten(path, data) {
      try {
        if (previous) return previous.apply(this, arguments);
      } finally {
        if (!detached) {
          try {
            if (arguments.length < 2 && data === undefined && typeof path === 'string' &&
                typeof userFs.readFile === 'function') {
              const isRel = !path.startsWith('/');
              const fullPath = isRel ? `/swg/${path}` : path;
              if (matchScreenshotPath(fullPath)) {
                capture(fullPath, userFs.readFile(isRel ? path : path.slice(5)));
              }
            } else {
              capture(path, data);
            }
          } catch {
            // Never interrupt userfs persistence if screenshot export fails.
          }
        }
      }
      return undefined;
    };

    const detach = () => {
      detached = true;
      try {
        if (userFs.onFileWritten === wrapped) {
          if (hadOwn) userFs.onFileWritten = prevRaw;
          else delete userFs.onFileWritten;
        }
      } catch {
        // Best-effort detach if descriptor became locked or accessor threw.
      }
      attached.delete(userFs);
    };

    try {
      userFs.onFileWritten = wrapped;
    } catch {
      return () => {};
    }
    attached.set(userFs, detach);
    return detach;
  }

  function getHistory() {
    return history.slice();
  }

  function clearHistory() {
    history.length = 0;
  }

  return { capture, attachToUserFs, getHistory, clearHistory };
}
