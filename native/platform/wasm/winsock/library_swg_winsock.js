// ======================================================================
//
// library_swg_winsock.js  (Emscripten --js-library; owner: shared-libs worker)
//
// WebSocket side of the wasm Winsock datagram sockets (WasmWinsock.cpp).
// One WebSocket per socket to the gateway's UDP relay
// (swg-web-client-live lib/udp-relay.js, path /udp). Binary frames, both
// directions: IPv4 (4 bytes) + port (uint16 big-endian) + payload; outgoing
// frames name the destination, incoming frames the source.
//
// Runs on the browser main thread. socket()/closesocket() reach it through async
// proxied calls (order preserved). sendto() does not proxy: it appends the frame to
// one shared outgoing ring (WasmWinsock.cpp OutQueue) and notifies `wake`; this side
// waits with Atomics.waitAsync and drains it, so no datagram makes the main thread
// enter malloc/free or the proxy queue. Received datagrams are written straight into
// the socket's lock-free ring in shared memory (swg_winsock_web_reserve / _commit).
//
// Page configuration (Module or global):
//   SWG_UDP_RELAY_URL   relay URL (default ws[s]://<page host>/udp; the
//                       relay accepts only the page origin http://127.0.0.1:<port>)
//   SWG_UDP_WEBSOCKET   optional factory function(url) -> WebSocket (tests)
//
// Memory64 (wasm64, -sMEMORY64=1): every function called from C has a __sig, so
// 'p' (pointer) arguments arrive as Numbers in both builds. Calls from JS into C
// exports convert with to64/from64Expr (BigInt pointer/int64 values on wasm64;
// no-ops on wasm32).
//
// ======================================================================

var LibrarySwgWinsock = {
  $SWGWS: {
    socks: {},
    opened: {},      // slot -> last generation whose open ran here (generations only grow)
    out: 0,          // OutQueue block address (0 until the first socket exists)
    pumping: false,
    // Frames sent before the WebSocket opens are held (UDP sendto succeeds at once
    // on Windows); after it opens, frames are dropped while the WebSocket already
    // buffers more than this (a full socket buffer drops datagrams).
    maxBuffered: 4 * 1024 * 1024,

    config: function(name, dflt) {
      if (typeof Module != 'undefined' && Module[name] !== undefined) return Module[name];
      if (typeof globalThis != 'undefined' && globalThis[name] !== undefined) return globalThis[name];
      return dflt;
    },

    // Outgoing ring consumer (see WasmWinsock.cpp OutQueue). Returns when the ring is empty or its oldest
    // record belongs to a socket whose open has not run here yet (the open drains again).
    drain: function() {
      var b = SWGWS.out;
      if (!b) return;
      var u32 = HEAPU32, i32 = HEAP32, h = b / 4;
      var cap = u32[h + 3], ring = b + 16;
      var head = Atomics.load(u32, h), tail = Atomics.load(u32, h + 1), from = tail;
      while (tail !== head) {
        var pos = tail & (cap - 1), r = (ring + pos) / 4;
        var len = u32[r];
        if (len === 0xffffffff) { tail = (tail + (cap - pos)) >>> 0; Atomics.store(u32, h + 1, tail); continue; }
        var slot = i32[r + 1], gen = i32[r + 2];
        var s = SWGWS.socks[slot];
        if (!(SWGWS.opened[slot] >= gen)) break; // its open (and any earlier close) is still queued
        var start = ring + pos + 16;
        if (s && s.gen === gen && !s.dead) SWGWS.send(s, HEAPU8.slice(start, start + len)); // copy out of shared memory
        tail = (tail + ((16 + len + 15) & ~15)) >>> 0;
        Atomics.store(u32, h + 1, tail);
        if (tail !== from && Atomics.load(u32, h) === tail) head = Atomics.load(u32, h); // pick up new frames
      }
      if (tail !== from) Atomics.notify(i32, h + 1); // a blocking sendto may wait for room
    },

    pump: function() {
      if (SWGWS.pumping || !SWGWS.out) return;
      SWGWS.pumping = true;
      var step = function() {
        var idx = SWGWS.out / 4 + 2;
        var seen = Atomics.load(HEAP32, idx);   // read before draining: a later push changes it
        SWGWS.drain();
        if (typeof Atomics.waitAsync == 'function') {
          var w = Atomics.waitAsync(HEAP32, idx, seen);
          if (w.async) w.value.then(step); else setTimeout(step, 0);
        } else {
          setTimeout(step, 4);                  // no waitAsync: poll
        }
      };
      step();
    },

    send: function(s, frame) {
      if (s.open) {
        if (s.ws.bufferedAmount <= SWGWS.maxBuffered) s.ws.send(frame);
      } else if (s.pendingBytes + frame.length <= SWGWS.maxBuffered) {
        s.pending.push(frame);
        s.pendingBytes += frame.length;
      }
    },

    url: function() {
      var u = SWGWS.config('SWG_UDP_RELAY_URL', null);
      if (u) return u;
      var loc = globalThis.location;
      return (loc.protocol === 'https:' ? 'wss:' : 'ws:') + '//' + loc.host + '/udp';
    },

    create: function(url) {
      var f = SWGWS.config('SWG_UDP_WEBSOCKET', null);
      return f ? f(url) : new WebSocket(url);
    }
  },

  swg_winsock_js_open__proxy: 'async',
  swg_winsock_js_open__sig: 'vii',
  swg_winsock_js_open__deps: ['$SWGWS', 'swg_winsock_web_reserve', 'swg_winsock_web_commit', 'swg_winsock_web_state',
                               'swg_winsock_web_outq'],
  swg_winsock_js_open: function(slot, gen) {
    var s = { gen: gen, ws: null, open: false, dead: false, pending: [], pendingBytes: 0 };
    SWGWS.socks[slot] = s;
    SWGWS.opened[slot] = gen;
    if (!SWGWS.out) SWGWS.out = {{{ from64Expr('_swg_winsock_web_outq()') }}};
    SWGWS.pump();
    var mine = function() { return SWGWS.socks[slot] === s; };
    var down = function() {
      if (!mine() || s.dead) return;
      s.dead = true; s.open = false; s.pending = []; s.pendingBytes = 0;
      _swg_winsock_web_state(slot, gen, 2);
    };
    var ws;
    try { ws = SWGWS.create(SWGWS.url()); } catch (e) { down(); SWGWS.drain(); return; }
    s.ws = ws;
    ws.binaryType = 'arraybuffer';
    ws.onopen = function() {
      if (!mine()) return;
      s.open = true;
      for (var i = 0; i < s.pending.length; i++) ws.send(s.pending[i]);
      s.pending = []; s.pendingBytes = 0;
      _swg_winsock_web_state(slot, gen, 1);
    };
    ws.onmessage = function(e) {
      if (!mine() || !(e.data instanceof ArrayBuffer)) return;
      var d = new Uint8Array(e.data);
      if (d.length < 6) return;
      var ip = (d[0] | (d[1] << 8) | (d[2] << 16) | (d[3] << 24)) >>> 0; // sin_addr.s_addr bytes
      var port = (d[4] << 8) | d[5];
      var p = {{{ from64Expr('_swg_winsock_web_reserve(slot, gen, d.length - 6, ip, port)') }}};
      if (!p) return; // queue full / socket closing: datagram dropped
      HEAPU8.set(d.subarray(6), p);
      _swg_winsock_web_commit(slot);
    };
    ws.onclose = down;
    ws.onerror = down;
    SWGWS.drain(); // frames sent before this open ran
  },

  swg_winsock_js_close__proxy: 'async',
  swg_winsock_js_close__sig: 'vii',
  swg_winsock_js_close__deps: ['$SWGWS'],
  swg_winsock_js_close: function(slot, gen) {
    SWGWS.drain(); // datagrams sent before closesocket() leave first, as on Windows
    var s = SWGWS.socks[slot];
    if (!s || s.gen !== gen) return;
    delete SWGWS.socks[slot];
    s.dead = true;
    if (s.ws) { try { s.ws.close(); } catch (e) {} }
  }
};

addToLibrary(LibrarySwgWinsock);
