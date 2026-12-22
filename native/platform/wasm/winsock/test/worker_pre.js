// worker_pre.js (Claude SYS2 lane, NET-07/08/09): an in-process echo relay for worker_test, defined in every thread
// (a --pre-js runs on the browser main thread and in every pthread Worker), so the sockets work wherever the shim
// puts them. Port 7 echoes the payload plus one byte naming the thread that owns the WebSocket ('W' a Worker,
// 'M' the main thread); port 8 is a sink; a frame "stall" to port 9 makes every socket report 8 MiB buffered for
// 400 ms (a WebSocket that cannot drain: NET-09).
var swgIsMain = (typeof require == 'function') ? require('worker_threads').isMainThread : true;
globalThis.swgStallUntil = 0;
class SwgEchoSocket {
  constructor(url) {
    if (!/^ws:\/\/127\.0\.0\.1:\d+\/udp$/.test(url)) throw new Error('bad relay url ' + url);
    this.readyState = 0; this.binaryType = 'blob';
    setTimeout(() => { this.readyState = 1; if (this.onopen) this.onopen(); }, 5);
  }
  get bufferedAmount() { return Date.now() < globalThis.swgStallUntil ? 8 * 1024 * 1024 : 0; }
  send(frame) {
    if (this.readyState !== 1) throw new Error('send before open');
    const d = new Uint8Array(frame), port = (d[4] << 8) | d[5];
    if (port === 9 && String.fromCharCode.apply(null, d.subarray(6, 11)) === 'stall') { globalThis.swgStallUntil = Date.now() + 400; return; }
    if (port !== 7) return;
    const reply = new Uint8Array(d.length + 1);
    reply.set(d); reply[d.length] = swgIsMain ? 77 : 87;
    setTimeout(() => { if (this.readyState === 1 && this.onmessage) this.onmessage({ data: reply.buffer }); }, 1);
  }
  close() { this.readyState = 3; }
}
Module.SWG_UDP_RELAY_URL = 'ws://127.0.0.1:8787/udp';
Module.SWG_UDP_WORKER = true;
Module.SWG_UDP_WEBSOCKET = url => new SwgEchoSocket(url);
