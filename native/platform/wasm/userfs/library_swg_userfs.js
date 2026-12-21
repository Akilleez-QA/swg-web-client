// library_swg_userfs.js (P12 worker): the writable game folder of the browser client.
//
// Native SwgClient runs with the game folder as its current directory and writes into it with
// CreateFile/fopen (Os::writeFile, Iff::write, StdioFile, ChatLogManager, ScreenShotHelper, ...):
// local_machine_options.iff, profiles/<login>/<galaxy>/..., screenshots/, logs. It reads those files
// back through TreeFile -> OsFile (CreateFile again), and they are still there after a restart.
//
// SWGUSERFS is an Emscripten (legacy JS) file system type for that folder, mounted at the client's
// current directory (/swg). It is MEMFS plus three native file-system properties:
//  1. Durable: every create, write+close, truncate, unlink, rmdir and rename is written through to
//     IndexedDB (one database per game folder: 'swg-userfs:<namespace>'), and attach() restores it
//     before the client starts, so writes round-trip across a page reload as they do across restarts.
//     Inputs the page stages (the loose cfgs) are not persisted unless the client itself rewrites them.
//  2. Case-insensitive, case-preserving names, as NTFS: "Profiles/X" and "profiles/x" are one entry.
//  3. Visible to OsFile: every change of the set of names bumps a generation counter in wasm memory
//     (swg_userfs_generation, sharedFile OsFile.cpp). OsFile rescans the folder only when it changed,
//     so TreeFile's SearchAbsolute sees client-written files without a proxied stat per lookup.
// The JS file system lives on the browser main thread (syscalls from the PROXY_TO_PTHREAD worker are
// proxied there synchronously), so all of this runs on one thread; no locking is needed here.
//
// Page use (main thread, after the module resolves, before callMain):
//   const ufs = Module.SWGUSERFS;
//   await ufs.attach({ mountpoint: '/swg', namespace: 'swg-v1-<edition>-<hex>',
//                      inputs: { 'custom.cfg': bytes, ... } });   // or [[name, bytes], ...] or a Map
//   ufs.onFileWritten = path => { /* e.g. offer screenshots/ files: ufs.download(path) */ };
//   pagehide: FS.syncfs(false, ...) also flushes this mount (or await ufs.flush()).
// Link: --js-library <this file> -sDEFAULT_LIBRARY_FUNCS_TO_INCLUDE='$SWGUSERFS'
// The page must not FS.mkdir/FS.writeFile into the mountpoint before attach (a mount hides them).

addToLibrary({
  $SWGUSERFS__deps: ['$FS', '$MEMFS', '$PATH', 'swg_userfs_generation'],
  $SWGUSERFS__postset: "Module['SWGUSERFS'] = SWGUSERFS;",
  $SWGUSERFS: {
    STORE: 'files',
    mounts: [],
    onFileWritten: null,

    // ---- file system type interface ----------------------------------------------------------
    mount(mount) {
      var root = MEMFS.mount(mount);
      var state = mount.swg = {
        mountpoint: mount.mountpoint, namespace: mount.opts?.namespace || '', tracking: false,
        db: null, ops: [], timer: 0, flushing: null, waiters: [], keys: new Set(), inputs: new Map(),
        stats: { puts: 0, deletes: 0, flushes: 0, skipped: 0 },
      };
      var memDir = root.node_ops;
      var dirOps = { ...memDir };
      var wrapFile = node => {
        var memStream = node.stream_ops, memNode = node.node_ops;
        node.stream_ops = { ...memStream };
        node.stream_ops.write = (stream, buffer, offset, length, position, canOwn) => {
          stream.node.swgDirty = true;
          return memStream.write(stream, buffer, offset, length, position, canOwn);
        };
        node.stream_ops.close = stream => {
          var n = stream.node;
          if (n.swgDirty) { n.swgDirty = false; SWGUSERFS.queue(state, 'write', n); }
          if (memStream.close) return memStream.close(stream);
        };
        node.node_ops = { ...memNode };
        node.node_ops.setattr = (n, attr) => {
          memNode.setattr(n, attr);
          if (attr.size !== undefined) SWGUSERFS.queue(state, 'write', n);
        };
      };
      // NTFS: names compare case-insensitively. FS.lookupNode tries the exact name in its hash first
      // and calls this only on a miss.
      dirOps.lookup = (parent, name) => {
        var lower = name.toLowerCase();
        for (var key in parent.contents) if (key.toLowerCase() === lower) return parent.contents[key];
        return memDir.lookup(parent, name);
      };
      dirOps.mknod = (parent, name, mode, dev) => {
        var node = memDir.mknod(parent, name, mode, dev);
        if (FS.isDir(node.mode)) node.node_ops = dirOps;
        else if (FS.isFile(node.mode)) wrapFile(node);
        SWGUSERFS.queue(state, 'put', node);
        SWGUSERFS.bump();
        return node;
      };
      // FS found the node case-insensitively; MEMFS removes parent.contents[name], so pass the stored name.
      var stored = (parent, name) => {
        if (name in parent.contents) return name;
        var lower = name.toLowerCase();
        for (var key in parent.contents) if (key.toLowerCase() === lower) return key;
        return name;
      };
      dirOps.unlink = (parent, name) => {
        name = stored(parent, name);
        var path = SWGUSERFS.relative(state, FS.getPath(parent), name);
        memDir.unlink(parent, name);
        SWGUSERFS.queue(state, 'del', path);
        SWGUSERFS.bump();
      };
      dirOps.rmdir = (parent, name) => {
        name = stored(parent, name);
        var path = SWGUSERFS.relative(state, FS.getPath(parent), name);
        memDir.rmdir(parent, name);
        SWGUSERFS.queue(state, 'del', path);
        SWGUSERFS.bump();
      };
      dirOps.rename = (oldNode, newDir, newName) => {
        var oldPath = SWGUSERFS.relative(state, FS.getPath(oldNode.parent), oldNode.name);
        // MoveFileEx onto a name that differs only in case replaces that entry.
        var lower = newName.toLowerCase();
        for (var key in newDir.contents) {
          var other = newDir.contents[key];
          if (key !== newName && key.toLowerCase() === lower && other !== oldNode) {
            if (FS.isDir(other.mode)) for (var _ in other.contents) throw new FS.ErrnoError({{{ cDefs.ENOTEMPTY }}});
            FS.hashRemoveNode(other);
            delete newDir.contents[key];
            SWGUSERFS.queue(state, 'del', SWGUSERFS.relative(state, FS.getPath(newDir), key));
          }
        }
        memDir.rename(oldNode, newDir, newName);
        SWGUSERFS.queue(state, 'del', oldPath);
        SWGUSERFS.queue(state, 'tree', oldNode);
        SWGUSERFS.bump();
      };
      dirOps.symlink = () => { throw new FS.ErrnoError({{{ cDefs.EPERM }}}); };
      root.node_ops = dirOps;
      SWGUSERFS.mounts.push(state);
      return root;
    },

    syncfs(mount, populate, callback) {
      if (populate || !mount.swg) return callback(null);
      SWGUSERFS.flushState(mount.swg).then(() => callback(null), e => callback(e));
    },

    // ---- page API --------------------------------------------------------------------------------
    // Mounts the folder, stages the page's input files (not persisted), restores the persisted
    // writes over them, then starts tracking. Resolves to { restored, persistent }.
    async attach({ mountpoint = '/swg', namespace, inputs = [], ignoredRootNames = [], mapRestoredFile } = {}) {
      if (mapRestoredFile !== undefined && typeof mapRestoredFile !== 'function')
        throw Error('SWGUSERFS: invalid restore mapper');
      // Reserved startup names can come from the current launch only. Skip
      // restoration without invalidating saves or changing later native writes.
      if (!Array.isArray(ignoredRootNames) || !ignoredRootNames.every(name =>
          typeof name === 'string' && /^[a-z0-9_-]+\.cfg$/i.test(name)))
        throw Error('SWGUSERFS: invalid reserved config name');
      const ignored = new Set(ignoredRootNames.map(name => name.toLowerCase()));
      if (typeof namespace !== 'string' || !/^[A-Za-z0-9_.:-]{1,128}$/.test(namespace))
        throw Error('SWGUSERFS: a game-folder namespace is required');
      FS.mkdirTree(mountpoint);
      FS.mount(SWGUSERFS, { namespace }, mountpoint);
      var state = SWGUSERFS.mounts[SWGUSERFS.mounts.length - 1];
      // inputs: [[name, bytes], ...], a Map, or a plain { name: bytes } object (the gateway's boot.mjs form).
      if (!Array.isArray(inputs) && !(inputs instanceof Map)) inputs = Object.entries(inputs || {});
      for (var [name, bytes] of inputs) {
        var rel = SWGUSERFS.clean(name);
        if (!rel) throw Error('SWGUSERFS: input outside the game folder: ' + name);
        var path = PATH.join2(mountpoint, rel);
        FS.mkdirTree(PATH.dirname(path));
        FS.writeFile(path, bytes);
        state.inputs.set(rel.toLowerCase(), SWGUSERFS.digest(bytes));
      }
      var restored = 0, persistent = false, stale = [];
      if (typeof indexedDB !== 'undefined') {
        state.db = await SWGUSERFS.openDb(namespace);
        var rows = await SWGUSERFS.readAll(state.db);
        rows.sort((a, b) => a.path.split('/').length - b.path.split('/').length || (a.path < b.path ? -1 : 1));
        for (var row of rows) {
          // Rows only ever name paths inside the folder; anything else is not ours to restore.
          var rel = SWGUSERFS.clean(row?.path);
          if (!rel || rel !== row.path || (row.kind !== 'dir' && !(row.contents instanceof Uint8Array))) { stale.push(row?.path); continue; }
          // A file the page also stages (e.g. nextgen.cfg, which the native options page rewrites) is the
          // client's copy only while the folder's copy is still the one it replaced (row.base). If the
          // folder's file changed since (launcher, user, other edition tools), the folder is newer: as on
          // one native disk, the latest writer wins, so the stored row is dropped.
          if (ignored.size && ignored.has(rel.split('/', 1)[0].toLowerCase())) continue;
          var input = state.inputs.get(rel.toLowerCase());
          if (input !== undefined && row.base !== input) { stale.push(row.path); state.stats.skipped++; continue; }
          var full = PATH.join2(mountpoint, row.path);
          if (row.kind === 'dir') FS.mkdirTree(full);
          else {
            FS.mkdirTree(PATH.dirname(full));
            // Map a private copy for this mount only, before write tracking starts.
            // Later saves still use the digest of the staged input as their base.
            const contents = mapRestoredFile ? mapRestoredFile(rel, new Uint8Array(row.contents)) : row.contents;
            if (!(contents instanceof Uint8Array)) throw Error('SWGUSERFS: invalid mapped file');
            FS.writeFile(full, contents);
            restored++;
          }
          if (row.mtime) FS.utime(full, row.mtime, row.mtime);
          state.keys.add(row.path.toLowerCase());
        }
        if (stale.length) await SWGUSERFS.dropRows(state.db, stale.filter(p => typeof p === 'string').map(p => p.toLowerCase()));
        try { persistent = await navigator.storage?.persist?.() ?? false; } catch (_) {}
      }
      state.tracking = true;
      SWGUSERFS.bump();
      return { restored, persistent, rows: state.keys.size, skipped: stale.length };
    },

    // Waits until every change so far is in IndexedDB.
    flush() { return Promise.all(SWGUSERFS.mounts.map(SWGUSERFS.flushState)); },

    // Files of the folder: [{ path, size, mtime }], optionally below a prefix ('screenshots/').
    list(prefix = '', state = SWGUSERFS.mounts[0]) {
      var out = [], lower = prefix.toLowerCase();
      var walk = (dir, rel) => {
        for (var name of FS.readdir(dir)) {
          if (name === '.' || name === '..') continue;
          var full = dir + '/' + name, path = rel ? rel + '/' + name : name, st = FS.stat(full);
          if (FS.isDir(st.mode)) walk(full, path);
          else if (FS.isFile(st.mode) && path.toLowerCase().startsWith(lower))
            out.push({ path, size: st.size, mtime: +st.mtime });
        }
      };
      if (state) walk(state.mountpoint, '');
      return out;
    },

    readFile(path, state = SWGUSERFS.mounts[0]) { return FS.readFile(PATH.join2(state.mountpoint, path)); },

    // Hands a written file to the user (native: it is in the game folder), e.g. a screenshot.
    download(path, state = SWGUSERFS.mounts[0]) {
      var blob = new Blob([SWGUSERFS.readFile(path, state)], { type: 'application/octet-stream' });
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = PATH.basename(path);
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    },

    // Deletes a game folder's persisted writes (a fresh install, e.g. for parity runs). Not while mounted.
    erase(namespace) {
      return new Promise((ok, bad) => {
        var req = indexedDB.deleteDatabase('swg-userfs:' + namespace);
        req.onsuccess = () => ok(); req.onerror = () => bad(req.error); req.onblocked = () => bad(Error('database in use'));
      });
    },

    // ---- internals -------------------------------------------------------------------------------
    bump() {
      // A fresh view each time: the shared memory may have grown since the last bump.
      var p = Number(_swg_userfs_generation());
      Atomics.add(new Int32Array(wasmMemory.buffer), p / 4, 1);
    },

    // A relative folder path in canonical '/' form, or '' if it is empty, absolute or leaves the folder.
    // Separators follow the native client's Windows rules (OsFile.cpp userfs key, Win32Kernel path translation):
    // '\\' and '/' both separate, so '.\\user.cfg' is 'user.cfg' and '..\\x' leaves the folder. A stored row whose
    // name is not already canonical (rel !== row.path in attach) is not one this layer wrote, and is dropped
    // (SYS sweep, F5-444: such a row would otherwise dodge ignoredRootNames and still be read as user.cfg).
    clean(path) {
      if (typeof path !== 'string' || !path || path[0] === '/' || path[0] === '\\' || /^[A-Za-z]:/.test(path) || path.includes('\0')) return '';
      var parts = path.split(/[\\/]/).filter(p => p && p !== '.');
      if (!parts.length || parts.includes('..')) return '';
      return parts.join('/');
    },

    // FNV-1a 64 of an input's bytes: identifies the folder copy a client write replaced.
    digest(bytes) {
      var h = 0xcbf29ce484222325n, p = 0x100000001b3n, m = 0xffffffffffffffffn;
      for (var i = 0; i < bytes.length; i++) h = ((h ^ BigInt(bytes[i])) * p) & m;
      return h.toString(16) + ':' + bytes.length;
    },

    dropRows(db, keys) {
      return new Promise((ok, bad) => {
        var tx = db.transaction(SWGUSERFS.STORE, 'readwrite'), store = tx.objectStore(SWGUSERFS.STORE);
        for (var k of keys) store.delete(k);
        tx.oncomplete = () => ok(); tx.onerror = tx.onabort = () => bad(tx.error);
      });
    },

    relative(state, dirPath, name) {
      var full = PATH.join2(dirPath, name);
      return full.slice(state.mountpoint.length + 1);
    },

    queue(state, op, what) {
      if (!state.tracking) return;
      state.ops.push([op, what]);
      // One transaction per main-loop turn, like IDBFS autoPersist: a burst of writes is one flush.
      if (!state.flushing) SWGUSERFS.schedule(state);
    },

    // A timer-started flush has no caller to report to; its failure is already logged by flushState.
    schedule(state) {
      if (state.db && !state.timer && state.ops.length) state.timer = setTimeout(() => SWGUSERFS.flushState(state).catch(() => {}), 0);
    },

    flushState(state) {
      if (!state.db) { state.ops.length = 0; return Promise.resolve(); }
      if (state.flushing) return state.flushing.then(() => SWGUSERFS.flushState(state));
      clearTimeout(state.timer); state.timer = 0;
      if (!state.ops.length) return Promise.resolve();
      var ops = state.ops.splice(0), written = [];
      state.flushing = new Promise((ok, bad) => {
        var tx = state.db.transaction(SWGUSERFS.STORE, 'readwrite'), store = tx.objectStore(SWGUSERFS.STORE);
        var del = path => {
          var lower = path.toLowerCase(), below = lower + '/';
          for (var key of [...state.keys]) if (key === lower || key.startsWith(below)) { store.delete(key); state.keys.delete(key); state.stats.deletes++; }
        };
        var put = (node, notify) => {
          var full = FS.getPath(node);
          var path = full.slice(state.mountpoint.length + 1);
          // Skip nodes that are gone (unlinked or replaced) by the time this turn flushes.
          var current; try { current = FS.lookupPath(full).node; } catch (_) {}
          if (!path || current !== node) return;
          var row = { path, kind: FS.isDir(node.mode) ? 'dir' : 'file', mtime: node.mtime };
          if (row.kind === 'file') { row.contents = MEMFS.getFileDataAsTypedArray(node).slice(); if (notify) written.push(path); }
          var input = state.inputs.get(path.toLowerCase());
          if (input !== undefined) row.base = input;
          store.put(row, path.toLowerCase()); state.keys.add(path.toLowerCase()); state.stats.puts++;
        };
        var tree = node => { put(node); if (FS.isDir(node.mode)) for (var k in node.contents) tree(node.contents[k]); };
        for (var [op, what] of ops) {
          if (op === 'del') del(what);
          else if (op === 'tree') tree(what);
          else put(what, op === 'write');   // onFileWritten: after a write+close or truncate, not a bare create
        }
        tx.oncomplete = () => ok();
        tx.onerror = tx.onabort = () => bad(tx.error || Error('SWGUSERFS: IndexedDB write failed'));
      }).then(() => {
        state.flushing = null; state.stats.flushes++;
        for (var path of new Set(written)) try { SWGUSERFS.onFileWritten?.(path); } catch (e) { err('SWGUSERFS.onFileWritten: ' + e); }
        if (state.ops.length) return SWGUSERFS.flushState(state);
      }, e => {
        state.flushing = null;
        // Ops queued while this transaction ran were left for its completion (queue() starts no timer during a
        // flush): start their own flush, or they wait for an unrelated later write. The failed batch is not
        // retried (a persistent IndexedDB failure would loop).
        SWGUSERFS.schedule(state);
        err('[userfs] ' + state.namespace + ': ' + e);
        throw e;
      });
      return state.flushing;
    },

    openDb(namespace) {
      return new Promise((ok, bad) => {
        var req = indexedDB.open('swg-userfs:' + namespace, 1);
        req.onupgradeneeded = () => req.result.createObjectStore(SWGUSERFS.STORE);
        req.onsuccess = () => ok(req.result);
        req.onerror = () => bad(req.error);
      });
    },

    readAll(db) {
      return new Promise((ok, bad) => {
        var req = db.transaction(SWGUSERFS.STORE, 'readonly').objectStore(SWGUSERFS.STORE).getAll();
        req.onsuccess = () => ok(req.result);
        req.onerror = () => bad(req.error);
      });
    },
  },
});
