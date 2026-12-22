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
//   SWG_UDP_RESOLVE     optional function(hostName) -> Promise<string | string[] | null>: resolves a host name
//                       the client looks up (gethostbyname, NET-02) to dotted IPv4, normally through the
//                       gateway (a page has no DNS); the relay's destination allow-list still applies to
//                       the answer. Absent, or answering null/garbage/throwing: WSAHOST_NOT_FOUND.
//   SWG_UDP_ALLOW       optional array (or comma list) of dotted IPv4 addresses / CIDR blocks the page's relay
//                       also relays (NET-01: the deployment's own login and game servers). Read once at the
//                       first WSAStartup; sendto to them no longer fails WSAENETUNREACH. Loopback and RFC 1918
//                       are always allowed. The relay keeps its own allow-list; this only mirrors it.
//   SWG_UDP_RESUME      true: on every (re)open, first send a control frame to 0.0.0.0:0 with payload
//                       "SWG-RESUME/1 <32 hex>" naming this socket (same id on every reopen), so a relay that
//                       keeps the UDP port for a grace period can reattach it (NET-03 relay contract,
//                       COLLABORATION.md). Today's relay drops port-0 frames, so this is off by default.
//
// Reconnect (NET-03): a native UDP socket has no transport that can drop. When the relay WebSocket closes or
// fails (gateway restart, proxy hiccup) the socket stays usable: the shim reports N_CONNECTING, holds outgoing
// datagrams as before the first open (up to maxBuffered), and reopens with exponential backoff (100 ms doubling
// to 8 s, reset on open) until closesocket(). Only a relay URL that cannot be created at all fails the socket.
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
  swg_winsock_js_open__deps: ['$SWGWS', 'swg_winsock_web_reserve', 'swg_winsock_web_commit', 'swg_winsock_web_state', 'swg_winsock_web_unreachable',
                               'swg_winsock_web_outq'],
  swg_winsock_js_open: function(slot, gen) {
    var s = { gen: gen, ws: null, open: false, dead: false, pending: [], pendingBytes: 0, backoff: 100, everOpen: false, sid: null };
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
    var resumeFrame = function() {
      if (!SWGWS.config('SWG_UDP_RESUME', false)) return null;
      if (!s.sid) {
        var b = new Uint8Array(16), hex = '';
        try { crypto.getRandomValues(b); } catch (e) { for (var j = 0; j < 16; j++) b[j] = (Math.random() * 256) | 0; }
        for (var k = 0; k < 16; k++) hex += (b[k] < 16 ? '0' : '') + b[k].toString(16);
        s.sid = hex;
      }
      var text = 'SWG-RESUME/1 ' + s.sid, f = new Uint8Array(6 + text.length);
      for (var c = 0; c < text.length; c++) f[6 + c] = text.charCodeAt(c);
      return f;   // destination 0.0.0.0:0 (the relay never routes port 0)
    };
    // NET-03: the WebSocket dropped (or a reopen failed): keep the socket, hold datagrams, reopen with backoff
    var lost = function(ws) {
      if (!mine() || s.dead || s.ws !== ws) return;
      s.ws = null; s.open = false;
      _swg_winsock_web_state(slot, gen, 0);
      var delay = s.backoff;
      s.backoff = Math.min(s.backoff * 2, 8000);
      setTimeout(function() { if (mine() && !s.dead && !s.ws) connect(); }, delay);
    };
    var connect = function() {
      var ws;
      try { ws = SWGWS.create(SWGWS.url()); }
      catch (e) { if (s.everOpen) { s.ws = {}; lost(s.ws); } else down(); return; }
      s.ws = ws;
      ws.binaryType = 'arraybuffer';
      ws.onopen = function() {
        if (!mine() || s.ws !== ws) return;
        s.open = true; s.everOpen = true; s.backoff = 100;
        var hello = resumeFrame();
        if (hello) ws.send(hello);
        for (var i = 0; i < s.pending.length; i++) ws.send(s.pending[i]);
        s.pending = []; s.pendingBytes = 0;
        _swg_winsock_web_state(slot, gen, 1);
      };
      ws.onmessage = function(e) { receive(ws, e); };
      ws.onclose = function() { lost(ws); };
      ws.onerror = function() { lost(ws); };
    };
    var receive = function(ws, e) {
      if (!mine() || s.ws !== ws || !(e.data instanceof ArrayBuffer)) return;
      var d = new Uint8Array(e.data);
      if (d.length < 6) return;
      var ip = (d[0] | (d[1] << 8) | (d[2] << 16) | (d[3] << 24)) >>> 0; // sin_addr.s_addr bytes
      var port = (d[4] << 8) | d[5];
      if (ip === 0 && port === 0) {
        // relay control frame (no datagram comes from 0.0.0.0:0). NET-05: "SWG-ICMP/1 unreach a.b.c.d port"
        var t = String.fromCharCode.apply(null, d.subarray(6, Math.min(d.length, 64)));
        var m = /^SWG-ICMP\/1 unreach (\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3}) (\d{1,5})$/.exec(t);
        if (m && +m[1] < 256 && +m[2] < 256 && +m[3] < 256 && +m[4] < 256 && +m[5] > 0 && +m[5] < 65536)
          _swg_winsock_web_unreachable(slot, gen, (+m[1] | (+m[2] << 8) | (+m[3] << 16) | (+m[4] << 24)) >>> 0, +m[5]);
        return;
      }
      var p = {{{ from64Expr('_swg_winsock_web_reserve(slot, gen, d.length - 6, ip, port)') }}};
      if (!p) return; // queue full / socket closing: datagram dropped
      HEAPU8.set(d.subarray(6), p);
      _swg_winsock_web_commit(slot);
    };
    connect();
    SWGWS.drain(); // frames sent before this open ran
  },

  swg_winsock_js_resolve__proxy: 'async',
  swg_winsock_js_resolve__sig: 'vp',
  swg_winsock_js_resolve__deps: ['$SWGWS', '$UTF8ToString'],
  swg_winsock_js_resolve: function(req) {
    var idx = req / 4;   // ResolveRequest: int state, unsigned addr, char name[256]
    var name = UTF8ToString(req + 8);
    var done = function(ip) {
      var m = typeof ip == 'string' ? /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip.trim()) : null;
      var ok = !!m && +m[1] < 256 && +m[2] < 256 && +m[3] < 256 && +m[4] < 256;
      if (ok) HEAPU32[idx + 1] = (+m[1] | (+m[2] << 8) | (+m[3] << 16) | (+m[4] << 24)) >>> 0;
      Atomics.store(HEAP32, idx, ok ? 1 : 2);
      Atomics.notify(HEAP32, idx);
    };
    var f = SWGWS.config('SWG_UDP_RESOLVE', null);
    if (typeof f != 'function') { done(null); return; }
    try {
      Promise.resolve(f(name)).then(function(r) { done(Array.isArray(r) ? r[0] : r); }, function() { done(null); });
    } catch (e) { done(null); }
  },

  swg_winsock_js_allow__proxy: 'sync',
  swg_winsock_js_allow__sig: 'ipi',
  swg_winsock_js_allow__deps: ['$SWGWS'],
  swg_winsock_js_allow: function(rules, max) {
    var list = SWGWS.config('SWG_UDP_ALLOW', null), n = 0;
    if (typeof list == 'string') list = list.split(',');
    if (!Array.isArray(list)) return 0;
    for (var i = 0; i < list.length && n < max; i++) {
      var m = /^\s*(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?:\/(\d{1,2}))?\s*$/.exec(String(list[i]));
      if (!m || +m[1] > 255 || +m[2] > 255 || +m[3] > 255 || +m[4] > 255) continue;
      var bits = m[5] === undefined ? 32 : +m[5];
      if (bits < 16 || bits > 32) continue;   // a server allow-list, never a wide "open proxy" block
      var mask = bits === 32 ? 0xffffffff : (~(0xffffffff >>> bits)) >>> 0;
      var net = (((+m[1] << 24) | (+m[2] << 16) | (+m[3] << 8) | +m[4]) & mask) >>> 0;
      HEAPU32[rules / 4 + 2 * n] = net;
      HEAPU32[rules / 4 + 2 * n + 1] = mask;
      n++;
    }
    return n;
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
