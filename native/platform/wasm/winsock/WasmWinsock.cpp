// ======================================================================
//
// WasmWinsock.cpp  (Emscripten platform layer; owner: shared-libs worker)
//
// Windows Sockets 1.1 datagram subset over the gateway's /udp WebSocket relay
// (swg-web-client-live lib/udp-relay.js): one WebSocket = one UDP socket; each
// binary frame is one datagram with a 6-byte header (IPv4 4 bytes, port uint16
// big-endian) naming the destination (outgoing) or the source (incoming).
// Declarations: platform/wasm/include/winsock.h. JS side: library_swg_winsock.js.
//
// Win32 semantics kept (Winsock documentation; values in winsock.h are the SDK's):
//   - WSAStartup reference count; every call before it (or after the last
//     WSACleanup) fails with WSANOTINITIALISED; the last WSACleanup closes all
//     sockets. Last error is the thread's Win32 last error (WSAGetLastError is
//     GetLastError on Windows), via the win32 layer's SetLastError/GetLastError.
//   - sockets are blocking until FIONBIO; a blocking recvfrom waits, a
//     non-blocking one fails with WSAEWOULDBLOCK; select() waits up to its
//     timeout and rewrites the fd_sets to the ready sockets.
//   - recvfrom: one datagram per call; a datagram larger than the buffer is
//     truncated, discarded and reported as WSAEMSGSIZE; MSG_PEEK leaves it
//     queued; recvfrom on an unbound socket fails with WSAEINVAL.
//   - sendto on an unbound socket binds it implicitly to an ephemeral port;
//     bind port 0 picks an ephemeral port (49152-65535, Windows Vista+ range);
//     a bound port in use fails with WSAEADDRINUSE unless SO_REUSEADDR is set.
//   - the receive queue holds at most SO_RCVBUF payload bytes (a datagram is
//     always accepted into an empty queue); arrivals beyond it are dropped,
//     as the Windows stack drops them.
//   - FIONREAD returns all queued payload bytes (Windows reports pending data,
//     not the first datagram's size).
//
// Platform limits (recorded in NOTES.md):
//   - the local address/port is the emulated binding; the relay's real UDP
//     port is not visible to the page. getsockname returns the emulated pair.
//   - destinations the relay refuses (not loopback/RFC 1918, port 0) fail
//     here with WSAENETUNREACH / WSAEADDRNOTAVAIL instead of disappearing.
//   - IP_TTL is recorded and returned, but the relay sends with its own TTL.
//   - ICMP errors are not relayed: no WSAECONNRESET from recvfrom.
//   - while the WebSocket connects, sends are queued in JS (up to 4 MiB);
//     after it closed or failed, sendto fails with WSAENETDOWN and an empty
//     recvfrom with WSAENETDOWN.
//   - no TCP: SOCK_STREAM sockets fail with WSAESOCKTNOSUPPORT (Windows' answer
//     when AF_INET has no stream provider); the Winsock 2 stream/overlapped
//     entry points and I/O completion ports (winsock2.h, mswsock.h) have their
//     SDK signatures and fail with the error Windows gives for the arguments
//     they then receive (invalid socket, no port). See NOTES.md (TCP).
//   - name resolution: dotted IPv4, "localhost" and the local host name only
//     (a browser page has no resolver); gethostname returns "localhost".
//   - a blocking wait cannot run on the browser main thread (the WebSocket
//     producer runs there): there a blocking recvfrom reports WSAEWOULDBLOCK
//     and select() returns what is ready without waiting.
//
// Threading: producer = browser main thread (WebSocket onmessage calls
// swg_winsock_web_reserve/commit, lock-free, never blocks); consumers = any
// thread calling the Winsock API (one mutex). A socket's ring is only freed or
// resized after the producer is known to be out of it (busy counter, seq_cst).
// GCC __atomic builtins, no <atomic> (STLport 4.5.3 has none; see NOTES.md).
//
// ======================================================================

#include <winsock.h>
#include <winsock2.h>
#include <mswsock.h>

#include <emscripten/emscripten.h>
#include <emscripten/threading.h>

#include <ctype.h>
#include <limits.h>
#include <math.h>
#include <pthread.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <strings.h>

extern "C"
{
	// library_swg_winsock.js
	void swg_winsock_js_open(int slot, int gen);                       // proxied async
	void swg_winsock_js_close(int slot, int gen);                      // proxied async

	// producer entry points (called by the JS library on the main thread)
	EMSCRIPTEN_KEEPALIVE unsigned char *swg_winsock_web_reserve(int slot, int gen, int len, unsigned ip, int port);
	EMSCRIPTEN_KEEPALIVE void swg_winsock_web_commit(int slot);
	EMSCRIPTEN_KEEPALIVE void swg_winsock_web_state(int slot, int gen, int state);
	EMSCRIPTEN_KEEPALIVE unsigned char *swg_winsock_web_outq();  // outgoing queue block (see OutQueue)

	// diagnostics (tests)
	EMSCRIPTEN_KEEPALIVE int swg_winsock_debug_dropped(SOCKET s);
	EMSCRIPTEN_KEEPALIVE int swg_winsock_debug_net_state(SOCKET s);
	EMSCRIPTEN_KEEPALIVE int swg_winsock_debug_out_full();
}

namespace
{
	int const cs_maxSockets      = 64;
	int const cs_handleBase      = 0x100;   // SOCKET = base + 4 * slot (never 0 or INVALID_SOCKET)
	int const cs_maxDatagram     = 65507;   // IPv4 UDP payload limit (relay: MAX_DATAGRAM)
	int const cs_defaultBuffer   = 65536;   // SO_RCVBUF / SO_SNDBUF before setsockopt
	int const cs_defaultTtl      = 128;     // Windows default IP TTL
	int const cs_ephemeralFirst  = 49152;
	int const cs_ephemeralLast   = 65535;
	unsigned const cs_wrap       = 0xffffffffu;

	enum NetState { N_CONNECTING = 0, N_OPEN = 1, N_CLOSED = 2 };

	struct RecordHeader
	{
		unsigned len;    // payload bytes, or cs_wrap
		unsigned ip;     // sin_addr.s_addr (network order)
		unsigned short port; // sin_port (network order)
		unsigned short pad;
	};
	int const cs_headerSize = static_cast<int>(sizeof(RecordHeader)); // 12

	struct Socket
	{
		int      inUse;        // atomic
		int      gen;          // atomic
		int      busy;         // atomic: producer inside the ring
		int      resizing;     // atomic: producer must drop
		int      net;          // atomic: NetState
		int      dropped;      // atomic: datagrams dropped (full queue / resize)

		// ring (producer writes head, consumer writes tail; byte counters)
		unsigned char *ring;
		unsigned  capacity;    // multiple of 4
		unsigned long long head;  // atomic
		unsigned long long tail;  // atomic
		unsigned  queuedBytes; // atomic: payload bytes queued
		unsigned  queuedCount; // atomic: datagrams queued
		int       rcvbuf;      // atomic copy for the producer

		// pending producer record (between reserve and commit, main thread only)
		unsigned long long pendingHead;
		unsigned  pendingLen;

		// consumer state (s_lock)
		int       nonBlocking;
		int       bound;
		unsigned  localIp;     // network order
		unsigned short localPort; // host order
		int       reuseAddr;
		int       broadcast;
		int       sndbuf;
		int       ttl;
	};

	Socket          s_sockets[cs_maxSockets];
	int             s_startupCount;    // s_lock
	int             s_nextEphemeral = cs_ephemeralFirst; // s_lock
	int             s_wake;            // atomic futex word: bumped on every arrival / state change
	pthread_mutex_t s_lock = PTHREAD_MUTEX_INITIALIZER;

	template <typename T> inline T aload(T const *p) { return __atomic_load_n(p, __ATOMIC_SEQ_CST); }
	template <typename T> inline void astore(T *p, T v) { __atomic_store_n(p, v, __ATOMIC_SEQ_CST); }

	struct Lock
	{
		Lock() { pthread_mutex_lock(&s_lock); }
		~Lock() { pthread_mutex_unlock(&s_lock); }
	};

	// Outgoing datagrams. sendto (any thread, s_lock held: one producer at a time) appends a record to one
	// shared ring; the WebSocket side on the browser main thread is the only consumer. It sleeps in
	// Atomics.waitAsync on `wake` and copies each frame out of shared memory. No proxied call and no
	// allocation happens per datagram, so the browser main thread never enters malloc/free (whose mutex it
	// could only busy-wait on, emscripten_futex_wait) and never runs the proxy queue for network sends.
	// Block layout, shared with library_swg_winsock.js (byte offsets, little-endian u32/i32):
	//   0 head (producer, release)  4 tail (consumer, release)  8 wake (futex word)  12 capacity
	//   16.. ring. Record at head % capacity, 16-byte aligned:
	//   [0] frame bytes (6 + payload), or cs_wrap: skip to the ring start  [4] slot  [8] gen  [12] 0
	//   [16..] frame: IPv4 (4 bytes) + port (uint16 big-endian) + payload, as the relay expects.
	struct OutQueue
	{
		unsigned head;
		unsigned tail;
		int      wake;
		unsigned capacity;
	};
	// A full ring is a full socket send buffer: a blocking sendto waits for room, a non-blocking one fails with
	// WSAEWOULDBLOCK (Windows UDP behaviour; UdpLibrary's non-blocking socket then loses that datagram).
	unsigned const cs_outCapacity = 4u << 20; // power of two; as much as the WebSocket side buffers (maxBuffered)
	unsigned char *s_outBlock;                // s_lock; allocated once, never freed (the consumer may hold it)
	int            s_outFull;                 // atomic: sendto calls that found the ring full (diagnostics)

	inline OutQueue &outQueue() { return *reinterpret_cast<OutQueue *>(s_outBlock); }
	inline unsigned char *outRing() { return s_outBlock + sizeof(OutQueue); }

	// s_lock held
	bool ensureOutQueue()
	{
		if (s_outBlock)
			return true;
		unsigned char *const b = static_cast<unsigned char *>(malloc(sizeof(OutQueue) + cs_outCapacity));
		if (!b)
			return false;
		memset(b, 0, sizeof(OutQueue));
		reinterpret_cast<OutQueue *>(b)->capacity = cs_outCapacity;
		__atomic_store_n(&s_outBlock, b, __ATOMIC_RELEASE);
		return true;
	}

	// s_lock held. Appends one frame; false when the ring has no room.
	bool pushOut(int slot, int gen, unsigned ipNet, unsigned short portNet, char const *buf, int len)
	{
		OutQueue &q = outQueue();
		unsigned const frame = 6u + static_cast<unsigned>(len);
		unsigned const size = (16u + frame + 15u) & ~15u;
		unsigned head = q.head;
		unsigned const tail = __atomic_load_n(&q.tail, __ATOMIC_ACQUIRE);
		unsigned const pos = head & (cs_outCapacity - 1);
		unsigned const toEnd = cs_outCapacity - pos;
		unsigned need = size;
		if (toEnd < size)
			need += toEnd;
		if ((head - tail) + need > cs_outCapacity)
			return false;
		unsigned char *ring = outRing();
		if (toEnd < size)
		{
			unsigned const w = cs_wrap;
			memcpy(ring + pos, &w, 4);
			head += toEnd;
		}
		unsigned char *r = ring + (head & (cs_outCapacity - 1));
		int const meta[4] = { static_cast<int>(frame), slot, gen, 0 };
		memcpy(r, meta, 16);
		memcpy(r + 16, &ipNet, 4);
		memcpy(r + 20, &portNet, 2);
		if (len)
			memcpy(r + 22, buf, static_cast<size_t>(len));
		__atomic_store_n(&q.head, head + size, __ATOMIC_RELEASE);
		__atomic_fetch_add(&q.wake, 1, __ATOMIC_SEQ_CST);
		emscripten_futex_wake(&q.wake, INT_MAX);
		return true;
	}

	void wakeAll()
	{
		__atomic_fetch_add(&s_wake, 1, __ATOMIC_SEQ_CST);
		emscripten_futex_wake(&s_wake, INT_MAX);
	}

	int fail(int error)
	{
		SetLastError(static_cast<DWORD>(error));
		return SOCKET_ERROR;
	}

	bool started()
	{
		return s_startupCount > 0;
	}

	Socket *lookup(SOCKET s, int &slotOut)
	{
		if (s < static_cast<SOCKET>(cs_handleBase) || ((s - cs_handleBase) & 3) != 0)
			return 0;
		SOCKET const slot = (s - cs_handleBase) >> 2;
		if (slot >= static_cast<SOCKET>(cs_maxSockets))
			return 0;
		Socket &k = s_sockets[slot];
		if (!aload(&k.inUse))
			return 0;
		slotOut = static_cast<int>(slot);
		return &k;
	}

	SOCKET handleOf(int slot)
	{
		return static_cast<SOCKET>(cs_handleBase + 4 * slot);
	}

	unsigned capacityFor(int rcvbuf)
	{
		unsigned long long const b = rcvbuf > 0 ? static_cast<unsigned long long>(rcvbuf) : 0ull;
		unsigned long long c = b + b / 4 + cs_maxDatagram + 4 * cs_headerSize;
		c = (c + 3) & ~3ull;
		if (c > 0x40000000ull)
			c = 0x40000000ull;
		return static_cast<unsigned>(c);
	}

	unsigned recordSize(unsigned len)
	{
		return (static_cast<unsigned>(cs_headerSize) + len + 3u) & ~3u;
	}

	void waitProducerOut(Socket &k)
	{
		// The producer never blocks inside a ring; on the producer thread busy is already 0.
		while (aload(&k.busy) != 0)
			;
	}

	// Consumer: the next record (skipping a wrap). Returns false if empty.
	bool peekRecord(Socket &k, unsigned long long &tail, RecordHeader &h, unsigned char *&payload)
	{
		tail = __atomic_load_n(&k.tail, __ATOMIC_RELAXED);
		unsigned long long const head = __atomic_load_n(&k.head, __ATOMIC_ACQUIRE);
		for (;;)
		{
			if (tail == head)
				return false;
			unsigned const pos = static_cast<unsigned>(tail % k.capacity);
			unsigned const toEnd = k.capacity - pos;
			if (toEnd < static_cast<unsigned>(cs_headerSize))
			{
				tail += toEnd;
				continue;
			}
			memcpy(&h, k.ring + pos, sizeof(h));
			if (h.len == cs_wrap)
			{
				tail += toEnd;
				continue;
			}
			payload = k.ring + pos + cs_headerSize;
			return true;
		}
	}

	void popRecord(Socket &k, unsigned long long tail, RecordHeader const &h)
	{
		__atomic_fetch_sub(&k.queuedBytes, h.len, __ATOMIC_SEQ_CST);
		__atomic_fetch_sub(&k.queuedCount, 1u, __ATOMIC_SEQ_CST);
		__atomic_store_n(&k.tail, tail + recordSize(h.len), __ATOMIC_RELEASE);
	}

	void freeRing(Socket &k)
	{
		free(k.ring);
		k.ring = 0;
		k.capacity = 0;
		k.head = k.tail = 0;
		k.queuedBytes = k.queuedCount = 0;
	}

	// Consumer, s_lock held: replace the ring with one sized for rcvbuf, keeping queued datagrams.
	bool resizeRing(Socket &k, int rcvbuf)
	{
		unsigned const capacity = capacityFor(rcvbuf);
		unsigned char *ring = static_cast<unsigned char *>(malloc(capacity));
		if (!ring)
			return false;
		astore(&k.resizing, 1);
		waitProducerOut(k);
		unsigned long long out = 0;
		if (k.ring)
		{
			unsigned long long tail;
			RecordHeader h;
			unsigned char *payload;
			while (peekRecord(k, tail, h, payload))
			{
				unsigned const size = recordSize(h.len);
				if (out + size > capacity)
				{
					__atomic_fetch_add(&k.dropped, 1, __ATOMIC_SEQ_CST);
					popRecord(k, tail, h);
					continue;
				}
				memcpy(ring + out, &h, sizeof(h));
				memcpy(ring + out + cs_headerSize, payload, h.len);
				out += size;
				__atomic_store_n(&k.tail, tail + size, __ATOMIC_RELAXED);
			}
		}
		unsigned const bytes = aload(&k.queuedBytes);
		unsigned const count = aload(&k.queuedCount);
		free(k.ring);
		k.ring = ring;
		k.capacity = capacity;
		k.tail = 0;
		k.head = out;
		k.queuedBytes = bytes;
		k.queuedCount = count;
		astore(&k.rcvbuf, rcvbuf);
		astore(&k.resizing, 0);
		return true;
	}

	bool portInUse(unsigned short port, Socket const *except)
	{
		for (int i = 0; i < cs_maxSockets; ++i)
		{
			Socket const &o = s_sockets[i];
			if (&o != except && aload(&o.inUse) && o.bound && o.localPort == port)
				return true;
		}
		return false;
	}

	// s_lock held
	int bindLocked(Socket &k, unsigned ip, unsigned short port)
	{
		if (port == 0)
		{
			int const range = cs_ephemeralLast - cs_ephemeralFirst + 1;
			int i = 0;
			for (; i < range; ++i)
			{
				int const p = s_nextEphemeral;
				s_nextEphemeral = (p == cs_ephemeralLast) ? cs_ephemeralFirst : p + 1;
				if (!portInUse(static_cast<unsigned short>(p), &k))
				{
					port = static_cast<unsigned short>(p);
					break;
				}
			}
			if (i == range)
				return WSAENOBUFS;
		}
		else if (!k.reuseAddr && portInUse(port, &k))
			return WSAEADDRINUSE;
		k.bound = 1;
		k.localIp = ip;
		k.localPort = port;
		return 0;
	}

	void closeLocked(int slot)
	{
		Socket &k = s_sockets[slot];
		int const gen = aload(&k.gen);
		astore(&k.inUse, 0);
		__atomic_fetch_add(&k.gen, 1, __ATOMIC_SEQ_CST);
		waitProducerOut(k);
		freeRing(k);
		k.bound = 0;
		swg_winsock_js_close(slot, gen);
		wakeAll();
	}

	bool relayAllowed(unsigned ipNet)
	{
		unsigned char const *b = reinterpret_cast<unsigned char const *>(&ipNet);
		return b[0] == 127 || b[0] == 10 || (b[0] == 172 && b[1] >= 16 && b[1] <= 31) || (b[0] == 192 && b[1] == 168);
	}

	// Time left for a wait; -1 = infinite.
	double remainingMs(double deadline)
	{
		if (deadline < 0)
			return -1;
		double const left = deadline - emscripten_get_now();
		return left > 0 ? left : 0;
	}

	// Wait for any arrival/state change after observing `seen`, s_lock released meanwhile.
	void waitChange(int seen, double deadline)
	{
		double const left = remainingMs(deadline);
		pthread_mutex_unlock(&s_lock);
		emscripten_futex_wait(&s_wake, static_cast<uint32_t>(seen), left < 0 ? INFINITY : left);
		pthread_mutex_lock(&s_lock);
	}

	bool canWait()
	{
		return !emscripten_is_main_browser_thread();
	}

	// BSD inet_addr parse (Windows inet_addr: a.b.c.d, a.b.c, a.b, a; decimal, 0octal, 0xhex;
	// ends at NUL or white space).
	bool parseIpv4(const char *cp, unsigned &out)
	{
		if (!cp || !*cp)
			return false;
		unsigned long parts[4];
		int n = 0;
		const char *c = cp;
		for (;;)
		{
			if (!isdigit(static_cast<unsigned char>(*c)))
				return false;
			unsigned long long v = 0;
			int base = 10;
			if (*c == '0')
			{
				++c;
				base = 8;
				if (*c == 'x' || *c == 'X')
				{
					++c;
					base = 16;
				}
			}
			for (;;)
			{
				int d;
				unsigned char const ch = static_cast<unsigned char>(*c);
				if (isdigit(ch))
					d = ch - '0';
				else if (base == 16 && isxdigit(ch))
					d = (ch | 0x20) - 'a' + 10;
				else
					break;
				if (d >= base)
					return false;
				v = v * base + d;
				if (v > 0xffffffffull)
					return false;
				++c;
			}
			if (n == 4)
				return false;
			parts[n++] = static_cast<unsigned long>(v);
			if (*c == '.')
			{
				++c;
				continue;
			}
			if (*c && !isspace(static_cast<unsigned char>(*c)))
				return false;
			break;
		}
		unsigned long v = 0;
		switch (n)
		{
		case 1: v = parts[0]; break;
		case 2: if (parts[0] > 0xff || parts[1] > 0xffffff) return false; v = (parts[0] << 24) | parts[1]; break;
		case 3: if (parts[0] > 0xff || parts[1] > 0xff || parts[2] > 0xffff) return false; v = (parts[0] << 24) | (parts[1] << 16) | parts[2]; break;
		case 4: if (parts[0] > 0xff || parts[1] > 0xff || parts[2] > 0xff || parts[3] > 0xff) return false; v = (parts[0] << 24) | (parts[1] << 16) | (parts[2] << 8) | parts[3]; break;
		default: return false;
		}
		out = htonl(static_cast<uint32_t>(v));
		return true;
	}

	char const cs_localHostName[] = "localhost";

	struct HostEntry
	{
		struct hostent h;
		char           name[256];
		char          *aliases[1];
		char          *addrList[2];
		unsigned       addr;
	};
	__thread HostEntry t_hostEntry;
	__thread char      t_ntoa[16];
}

// ======================================================================
// Producer (browser main thread, from library_swg_winsock.js)

unsigned char *swg_winsock_web_outq()
{
	return __atomic_load_n(&s_outBlock, __ATOMIC_ACQUIRE);
}

unsigned char *swg_winsock_web_reserve(int slot, int gen, int len, unsigned ip, int port)
{
	if (slot < 0 || slot >= cs_maxSockets || len < 0 || len > cs_maxDatagram)
		return 0;
	Socket &k = s_sockets[slot];
	if (!aload(&k.inUse) || aload(&k.gen) != gen)
		return 0;
	__atomic_fetch_add(&k.busy, 1, __ATOMIC_SEQ_CST);
	if (!aload(&k.inUse) || aload(&k.gen) != gen || aload(&k.resizing) || !k.ring)
	{
		if (aload(&k.inUse) && aload(&k.gen) == gen)
			__atomic_fetch_add(&k.dropped, 1, __ATOMIC_SEQ_CST);
		__atomic_fetch_sub(&k.busy, 1, __ATOMIC_SEQ_CST);
		return 0;
	}
	unsigned const ulen = static_cast<unsigned>(len);
	unsigned const queuedBytes = aload(&k.queuedBytes);
	unsigned const queuedCount = aload(&k.queuedCount);
	int const rcvbuf = aload(&k.rcvbuf);
	bool accept = queuedCount == 0 || static_cast<unsigned long long>(queuedBytes) + ulen <= static_cast<unsigned long long>(rcvbuf > 0 ? rcvbuf : 0);
	unsigned long long head = __atomic_load_n(&k.head, __ATOMIC_RELAXED);
	unsigned long long const tail = __atomic_load_n(&k.tail, __ATOMIC_ACQUIRE);
	unsigned const size = recordSize(ulen);
	if (accept)
	{
		unsigned const pos = static_cast<unsigned>(head % k.capacity);
		unsigned const toEnd = k.capacity - pos;
		unsigned long long need = size;
		bool wrap = false;
		if (toEnd < size)
		{
			need += toEnd;
			wrap = true;
		}
		if ((head - tail) + need > k.capacity)
			accept = false;
		else if (wrap)
		{
			if (toEnd >= static_cast<unsigned>(cs_headerSize))
			{
				RecordHeader w = { cs_wrap, 0, 0, 0 };
				memcpy(k.ring + pos, &w, sizeof(w));
			}
			head += toEnd;
		}
	}
	if (!accept)
	{
		__atomic_fetch_add(&k.dropped, 1, __ATOMIC_SEQ_CST);
		__atomic_fetch_sub(&k.busy, 1, __ATOMIC_SEQ_CST);
		return 0;
	}
	unsigned const pos = static_cast<unsigned>(head % k.capacity);
	RecordHeader h;
	h.len = ulen;
	h.ip = ip;
	h.port = htons(static_cast<uint16_t>(port));
	h.pad = 0;
	memcpy(k.ring + pos, &h, sizeof(h));
	k.pendingHead = head + size;
	k.pendingLen = ulen;
	return k.ring + pos + cs_headerSize; // busy stays held until commit
}

void swg_winsock_web_commit(int slot)
{
	if (slot < 0 || slot >= cs_maxSockets)
		return;
	Socket &k = s_sockets[slot];
	__atomic_fetch_add(&k.queuedBytes, k.pendingLen, __ATOMIC_SEQ_CST);
	__atomic_fetch_add(&k.queuedCount, 1u, __ATOMIC_SEQ_CST);
	__atomic_store_n(&k.head, k.pendingHead, __ATOMIC_RELEASE);
	__atomic_fetch_sub(&k.busy, 1, __ATOMIC_SEQ_CST);
	wakeAll();
}

void swg_winsock_web_state(int slot, int gen, int state)
{
	if (slot < 0 || slot >= cs_maxSockets)
		return;
	Socket &k = s_sockets[slot];
	if (aload(&k.gen) != gen)
		return;
	astore(&k.net, state);
	wakeAll();
}

int swg_winsock_debug_out_full()
{
	return aload(&s_outFull);
}

int swg_winsock_debug_dropped(SOCKET s)
{
	Lock lock;
	int slot;
	Socket *k = lookup(s, slot);
	return k ? aload(&k->dropped) : -1;
}

int swg_winsock_debug_net_state(SOCKET s)
{
	Lock lock;
	int slot;
	Socket *k = lookup(s, slot);
	return k ? aload(&k->net) : -1;
}

// ======================================================================
// Winsock API

int PASCAL WSAStartup(WORD wVersionRequired, LPWSADATA lpWSAData)
{
	if (!lpWSAData)
		return WSAEFAULT;
	BYTE const major = LOBYTE(wVersionRequired);
	BYTE const minor = HIBYTE(wVersionRequired);
	memset(lpWSAData, 0, sizeof(*lpWSAData));
	lpWSAData->wHighVersion = MAKEWORD(2, 2);
	if (major == 0)
	{
		lpWSAData->wVersion = MAKEWORD(2, 2);
		return WSAVERNOTSUPPORTED;
	}
	lpWSAData->wVersion = (major > 2 || (major == 2 && minor > 2)) ? MAKEWORD(2, 2) : wVersionRequired;
	strcpy(lpWSAData->szDescription, "WinSock 2.0");
	strcpy(lpWSAData->szSystemStatus, "Running");
	if (major < 2)
	{
		lpWSAData->iMaxSockets = 32767;
		lpWSAData->iMaxUdpDg = 65467;
	}
	Lock lock;
	++s_startupCount;
	return 0;
}

int PASCAL WSACleanup(void)
{
	Lock lock;
	if (!started())
		return fail(WSANOTINITIALISED);
	if (--s_startupCount == 0)
	{
		for (int i = 0; i < cs_maxSockets; ++i)
			if (aload(&s_sockets[i].inUse))
				closeLocked(i);
	}
	return 0;
}

void PASCAL WSASetLastError(int iError)
{
	SetLastError(static_cast<DWORD>(iError));
}

int PASCAL WSAGetLastError(void)
{
	return static_cast<int>(GetLastError());
}

int PASCAL __WSAFDIsSet(SOCKET s, fd_set *set)
{
	if (!set)
		return 0;
	for (u_int i = 0; i < set->fd_count && i < FD_SETSIZE; ++i)
		if (set->fd_array[i] == s)
			return 1;
	return 0;
}

SOCKET PASCAL swg_ws_socket(int af, int type, int protocol)
{
	Lock lock;
	if (!started())
	{
		fail(WSANOTINITIALISED);
		return INVALID_SOCKET;
	}
	if (af != AF_INET)
	{
		fail(WSAEAFNOSUPPORT);
		return INVALID_SOCKET;
	}
	if (type != SOCK_DGRAM)
	{
		fail(WSAESOCKTNOSUPPORT);
		return INVALID_SOCKET;
	}
	if (protocol != 0 && protocol != IPPROTO_UDP)
	{
		fail(WSAEPROTONOSUPPORT);
		return INVALID_SOCKET;
	}
	int slot = 0;
	for (; slot < cs_maxSockets; ++slot)
		if (!aload(&s_sockets[slot].inUse))
			break;
	if (slot == cs_maxSockets)
	{
		fail(WSAEMFILE);
		return INVALID_SOCKET;
	}
	if (!ensureOutQueue())
	{
		fail(WSAENOBUFS);
		return INVALID_SOCKET;
	}
	Socket &k = s_sockets[slot];
	k.nonBlocking = 0;
	k.bound = 0;
	k.localIp = 0;
	k.localPort = 0;
	k.reuseAddr = 0;
	k.broadcast = 0;
	k.sndbuf = cs_defaultBuffer;
	k.ttl = cs_defaultTtl;
	k.dropped = 0;
	k.busy = 0;
	k.resizing = 0;
	k.ring = 0;
	k.capacity = 0;
	k.head = k.tail = 0;
	k.queuedBytes = k.queuedCount = 0;
	if (!resizeRing(k, cs_defaultBuffer))
	{
		fail(WSAENOBUFS);
		return INVALID_SOCKET;
	}
	astore(&k.net, static_cast<int>(N_CONNECTING));
	int const gen = aload(&k.gen);
	astore(&k.inUse, 1);
	swg_winsock_js_open(slot, gen); // the outgoing queue exists before the page side opens the socket
	return handleOf(slot);
}

int PASCAL swg_ws_closesocket(SOCKET s)
{
	Lock lock;
	if (!started())
		return fail(WSANOTINITIALISED);
	int slot;
	if (!lookup(s, slot))
		return fail(WSAENOTSOCK);
	closeLocked(slot);
	return 0;
}

int PASCAL swg_ws_bind(SOCKET s, const struct sockaddr *addr, int namelen)
{
	Lock lock;
	if (!started())
		return fail(WSANOTINITIALISED);
	int slot;
	Socket *k = lookup(s, slot);
	if (!k)
		return fail(WSAENOTSOCK);
	if (!addr || namelen < static_cast<int>(sizeof(struct sockaddr_in)))
		return fail(WSAEFAULT);
	struct sockaddr_in a;
	memcpy(&a, addr, sizeof(a));
	if (a.sin_family != AF_INET)
		return fail(WSAEAFNOSUPPORT);
	if (k->bound)
		return fail(WSAEINVAL);
	unsigned const ip = a.sin_addr.s_addr;
	unsigned char const *b = reinterpret_cast<unsigned char const *>(&ip);
	if (ip != htonl(INADDR_ANY) && b[0] != 127)
		return fail(WSAEADDRNOTAVAIL); // the relay socket's only local interfaces: any / loopback
	int const err = bindLocked(*k, ip, ntohs(a.sin_port));
	return err ? fail(err) : 0;
}

int PASCAL swg_ws_ioctlsocket(SOCKET s, swg_ws_long cmd, u_long *argp)
{
	Lock lock;
	if (!started())
		return fail(WSANOTINITIALISED);
	int slot;
	Socket *k = lookup(s, slot);
	if (!k)
		return fail(WSAENOTSOCK);
	if (!argp)
		return fail(WSAEFAULT);
	if (cmd == static_cast<swg_ws_long>(FIONBIO))
	{
		k->nonBlocking = *argp != 0;
		return 0;
	}
	if (cmd == static_cast<swg_ws_long>(FIONREAD))
	{
		*argp = aload(&k->queuedBytes);
		return 0;
	}
	return fail(WSAEINVAL);
}

int PASCAL swg_ws_setsockopt(SOCKET s, int level, int optname, const char *optval, int optlen)
{
	Lock lock;
	if (!started())
		return fail(WSANOTINITIALISED);
	int slot;
	Socket *k = lookup(s, slot);
	if (!k)
		return fail(WSAENOTSOCK);
	if (!optval || optlen < 1)
		return fail(WSAEFAULT);
	// BOOL options: Winsock accepts a one-byte value (e.g. sharedNetwork UdpSock::enableBroadcast passes a char).
	int const boolValue = optlen >= static_cast<int>(sizeof(int)) ? *reinterpret_cast<const int *>(optval) : *optval;
	if (level == SOL_SOCKET)
	{
		switch (optname)
		{
		case SO_REUSEADDR: k->reuseAddr = boolValue != 0; return 0;
		case SO_BROADCAST: k->broadcast = boolValue != 0; return 0;
		case SO_SNDBUF:
		case SO_RCVBUF:
			{
				if (optlen < static_cast<int>(sizeof(int)))
					return fail(WSAEFAULT);
				int const v = *reinterpret_cast<const int *>(optval);
				if (optname == SO_SNDBUF)
					k->sndbuf = v;
				else if (!resizeRing(*k, v))
					return fail(WSAENOBUFS);
				return 0;
			}
		default:
			return fail(WSAENOPROTOOPT);
		}
	}
	if (level == IPPROTO_IP && (optname == IP_TTL || optname == 4 /* ws2tcpip IP_TTL */))
	{
		if (optlen < static_cast<int>(sizeof(int)))
			return fail(WSAEFAULT);
		k->ttl = *reinterpret_cast<const int *>(optval);
		return 0;
	}
	return fail(WSAENOPROTOOPT);
}

int PASCAL swg_ws_getsockopt(SOCKET s, int level, int optname, char *optval, int *optlen)
{
	Lock lock;
	if (!started())
		return fail(WSANOTINITIALISED);
	int slot;
	Socket *k = lookup(s, slot);
	if (!k)
		return fail(WSAENOTSOCK);
	if (!optval || !optlen || *optlen < static_cast<int>(sizeof(int)))
		return fail(WSAEFAULT);
	int v;
	if (level == SOL_SOCKET)
	{
		switch (optname)
		{
		case SO_REUSEADDR: v = k->reuseAddr; break;
		case SO_BROADCAST: v = k->broadcast; break;
		case SO_SNDBUF:    v = k->sndbuf; break;
		case SO_RCVBUF:    v = aload(&k->rcvbuf); break;
		case SO_TYPE:      v = SOCK_DGRAM; break;
		case SO_ERROR:     v = 0; break;
		default:           return fail(WSAENOPROTOOPT);
		}
	}
	else if (level == IPPROTO_IP && (optname == IP_TTL || optname == 4))
		v = k->ttl;
	else
		return fail(WSAENOPROTOOPT);
	memcpy(optval, &v, sizeof(v));
	*optlen = sizeof(v);
	return 0;
}

int PASCAL swg_ws_getsockname(SOCKET s, struct sockaddr *name, int *namelen)
{
	Lock lock;
	if (!started())
		return fail(WSANOTINITIALISED);
	int slot;
	Socket *k = lookup(s, slot);
	if (!k)
		return fail(WSAENOTSOCK);
	if (!name || !namelen || *namelen < static_cast<int>(sizeof(struct sockaddr_in)))
		return fail(WSAEFAULT);
	if (!k->bound)
		return fail(WSAEINVAL);
	struct sockaddr_in a;
	memset(&a, 0, sizeof(a));
	a.sin_family = AF_INET;
	a.sin_port = htons(k->localPort);
	a.sin_addr.s_addr = k->localIp;
	memcpy(name, &a, sizeof(a));
	*namelen = sizeof(a);
	return 0;
}

int PASCAL swg_ws_getpeername(SOCKET s, struct sockaddr *, int *)
{
	Lock lock;
	if (!started())
		return fail(WSANOTINITIALISED);
	int slot;
	if (!lookup(s, slot))
		return fail(WSAENOTSOCK);
	return fail(WSAENOTCONN); // connect() is not part of the subset
}

int PASCAL swg_ws_sendto(SOCKET s, const char *buf, int len, int flags, const struct sockaddr *to, int tolen)
{
	Lock lock;
	if (!started())
		return fail(WSANOTINITIALISED);
	int slot;
	Socket *k = lookup(s, slot);
	if (!k)
		return fail(WSAENOTSOCK);
	if (flags & ~MSG_DONTROUTE)
		return fail(WSAEOPNOTSUPP);
	if (!to)
		return fail(WSAEDESTADDRREQ);
	if (tolen < static_cast<int>(sizeof(struct sockaddr_in)) || len < 0 || (len > 0 && !buf))
		return fail(WSAEFAULT);
	if (len > cs_maxDatagram)
		return fail(WSAEMSGSIZE);
	struct sockaddr_in a;
	memcpy(&a, to, sizeof(a));
	if (a.sin_family != AF_INET)
		return fail(WSAEAFNOSUPPORT);
	if (a.sin_addr.s_addr == htonl(INADDR_ANY) || a.sin_port == 0)
		return fail(WSAEADDRNOTAVAIL);
	if (a.sin_addr.s_addr == htonl(INADDR_BROADCAST) && !k->broadcast)
		return fail(WSAEACCES);
	if (!relayAllowed(a.sin_addr.s_addr))
		return fail(WSAENETUNREACH);
	if (aload(&k->net) == N_CLOSED)
		return fail(WSAENETDOWN);
	if (!k->bound)
	{
		int const err = bindLocked(*k, htonl(INADDR_ANY), 0);
		if (err)
			return fail(err);
	}
	if (!ensureOutQueue())
		return fail(WSAENOBUFS);
	for (;;)
	{
		unsigned const seenTail = __atomic_load_n(&outQueue().tail, __ATOMIC_ACQUIRE);
		if (pushOut(slot, aload(&k->gen), a.sin_addr.s_addr, a.sin_port, buf, len))
			return len;
		__atomic_fetch_add(&s_outFull, 1, __ATOMIC_SEQ_CST);
		if (k->nonBlocking)
			return fail(WSAEWOULDBLOCK);
		// Wait for the WebSocket side to take frames (it notifies `tail`), s_lock released meanwhile.
		pthread_mutex_unlock(&s_lock);
		emscripten_futex_wait(&outQueue().tail, seenTail, 100);
		pthread_mutex_lock(&s_lock);
		k = lookup(s, slot);
		if (!k)
			return fail(WSAENOTSOCK); // closed by another thread meanwhile
		if (aload(&k->net) == N_CLOSED)
			return fail(WSAENETDOWN);
	}
}

int PASCAL swg_ws_recvfrom(SOCKET s, char *buf, int len, int flags, struct sockaddr *from, int *fromlen)
{
	Lock lock;
	if (!started())
		return fail(WSANOTINITIALISED);
	int slot;
	Socket *k = lookup(s, slot);
	if (!k)
		return fail(WSAENOTSOCK);
	if (flags & ~MSG_PEEK)
		return fail(WSAEOPNOTSUPP);
	if ((from && (!fromlen || *fromlen < static_cast<int>(sizeof(struct sockaddr_in)))) || len < 0 || (len > 0 && !buf))
		return fail(WSAEFAULT);
	if (!k->bound)
		return fail(WSAEINVAL);
	int const gen = aload(&k->gen);
	for (;;)
	{
		int const seen = aload(&s_wake);
		unsigned long long tail;
		RecordHeader h;
		unsigned char *payload;
		if (peekRecord(*k, tail, h, payload))
		{
			int const n = static_cast<int>(h.len) < len ? static_cast<int>(h.len) : len;
			if (n > 0)
				memcpy(buf, payload, n);
			if (from)
			{
				struct sockaddr_in a;
				memset(&a, 0, sizeof(a));
				a.sin_family = AF_INET;
				a.sin_port = h.port;
				a.sin_addr.s_addr = h.ip;
				memcpy(from, &a, sizeof(a));
				*fromlen = sizeof(a);
			}
			if (!(flags & MSG_PEEK))
				popRecord(*k, tail, h);
			if (static_cast<int>(h.len) > len)
				return fail(WSAEMSGSIZE);
			return static_cast<int>(h.len);
		}
		if (aload(&k->net) == N_CLOSED)
			return fail(WSAENETDOWN);
		if (k->nonBlocking || !canWait())
			return fail(WSAEWOULDBLOCK);
		waitChange(seen, -1);
		if (!aload(&k->inUse) || aload(&k->gen) != gen)
			return fail(WSAEINTR); // closed by another thread while blocked
	}
}

int PASCAL swg_ws_select(int, fd_set *readfds, fd_set *writefds, fd_set *exceptfds, const struct timeval *timeout)
{
	Lock lock;
	if (!started())
		return fail(WSANOTINITIALISED);
	u_int const nr = readfds ? readfds->fd_count : 0;
	u_int const nw = writefds ? writefds->fd_count : 0;
	u_int const ne = exceptfds ? exceptfds->fd_count : 0;
	if (nr + nw + ne == 0 || nr > FD_SETSIZE || nw > FD_SETSIZE || ne > FD_SETSIZE)
		return fail(WSAEINVAL);
	fd_set const *sets[3] = { readfds, writefds, exceptfds };
	for (int j = 0; j < 3; ++j)
		if (sets[j])
			for (u_int i = 0; i < sets[j]->fd_count; ++i)
			{
				int slot;
				if (!lookup(sets[j]->fd_array[i], slot))
					return fail(WSAENOTSOCK);
			}
	if (timeout && (timeout->tv_sec < 0 || timeout->tv_usec < 0))
		return fail(WSAEINVAL);
	double const deadline = timeout ? emscripten_get_now() + timeout->tv_sec * 1000.0 + timeout->tv_usec / 1000.0 : -1;
	fd_set readIn;
	if (readfds)
		readIn = *readfds;
	for (;;)
	{
		int const seen = aload(&s_wake);
		u_int ready = 0;
		if (readfds)
		{
			u_int out = 0;
			for (u_int i = 0; i < readIn.fd_count; ++i)
			{
				int slot;
				Socket *k = lookup(readIn.fd_array[i], slot);
				if (!k)
					return fail(WSAENOTSOCK);
				if (aload(&k->queuedCount) > 0)
					readfds->fd_array[out++] = readIn.fd_array[i];
			}
			readfds->fd_count = out;
			ready += out;
		}
		u_int const writable = nw; // a datagram socket is always writable
		if (ready + writable > 0 || remainingMs(deadline) == 0 || !canWait())
		{
			if (readfds && ready == 0)
				readfds->fd_count = 0;
			if (exceptfds)
				exceptfds->fd_count = 0;
			return static_cast<int>(ready + writable);
		}
		if (readfds)
			*readfds = readIn;
		waitChange(seen, deadline);
	}
}

struct hostent *PASCAL swg_ws_gethostbyname(const char *name)
{
	{
		Lock lock;
		if (!started())
		{
			fail(WSANOTINITIALISED);
			return 0;
		}
	}
	unsigned addr;
	char const *canonical = name;
	if (!name || !*name || strcmp(name, cs_localHostName) == 0)
	{
		addr = htonl(INADDR_LOOPBACK);
		canonical = cs_localHostName;
	}
	else if (!parseIpv4(name, addr))
	{
		SetLastError(WSAHOST_NOT_FOUND);
		return 0;
	}
	HostEntry &e = t_hostEntry;
	strncpy(e.name, canonical, sizeof(e.name) - 1);
	e.name[sizeof(e.name) - 1] = 0;
	e.addr = addr;
	e.aliases[0] = 0;
	e.addrList[0] = reinterpret_cast<char *>(&e.addr);
	e.addrList[1] = 0;
	e.h.h_name = e.name;
	e.h.h_aliases = e.aliases;
	e.h.h_addrtype = AF_INET;
	e.h.h_length = 4;
	e.h.h_addr_list = e.addrList;
	return &e.h;
}

int PASCAL swg_ws_gethostname(char *name, int namelen)
{
	{
		Lock lock;
		if (!started())
			return fail(WSANOTINITIALISED);
	}
	if (!name || namelen < static_cast<int>(sizeof(cs_localHostName)))
		return fail(WSAEFAULT);
	memcpy(name, cs_localHostName, sizeof(cs_localHostName));
	return 0;
}

u_long PASCAL swg_ws_inet_addr(const char *cp)
{
	unsigned a;
	return parseIpv4(cp, a) ? a : INADDR_NONE;
}

char *PASCAL swg_ws_inet_ntoa(struct in_addr in)
{
	unsigned char const *b = reinterpret_cast<unsigned char const *>(&in.s_addr);
	snprintf(t_ntoa, sizeof(t_ntoa), "%u.%u.%u.%u", b[0], b[1], b[2], b[3]);
	return t_ntoa;
}

// ======================================================================

// ======================================================================
// Winsock 2 / TCP / I/O completion ports: no TCP provider (see winsock2.h)

struct protoent *PASCAL swg_ws_getprotobyname(const char *name)
{
	// The Windows "protocol" database entries for the protocols the client names.
	static char s_ip[] = "ip", s_icmp[] = "icmp", s_tcp[] = "tcp", s_udp[] = "udp";
	static char *s_noAliases[] = { 0 };
	static struct protoent s_entries[] = {
		{ s_ip, s_noAliases, IPPROTO_IP }, { s_icmp, s_noAliases, 1 },
		{ s_tcp, s_noAliases, IPPROTO_TCP }, { s_udp, s_noAliases, IPPROTO_UDP } };
	{
		Lock lock;
		if (!started())
		{
			fail(WSANOTINITIALISED);
			return 0;
		}
	}
	if (name)
		for (unsigned i = 0; i < sizeof(s_entries) / sizeof(s_entries[0]); ++i)
			if (strcasecmp(name, s_entries[i].p_name) == 0)
				return &s_entries[i];
	SetLastError(WSANO_DATA);
	return 0;
}

namespace
{
	// Calls that need a stream socket: WSAENOTSOCK for anything that is not a socket,
	// otherwise `onDatagram` (the datagram sockets are the only sockets that exist).
	int streamOnly(SOCKET s, int onDatagram)
	{
		Lock lock;
		if (!started())
			return fail(WSANOTINITIALISED);
		int slot;
		if (!lookup(s, slot))
			return fail(WSAENOTSOCK);
		return fail(onDatagram);
	}
}

SOCKET PASCAL swg_ws_accept(SOCKET s, struct sockaddr *, int *)
{
	streamOnly(s, WSAEOPNOTSUPP);
	return INVALID_SOCKET;
}

int PASCAL swg_ws_listen(SOCKET s, int)
{
	return streamOnly(s, WSAEOPNOTSUPP);
}

SOCKET WSAAPI WSASocketW(int af, int type, int protocol, LPWSAPROTOCOL_INFOW lpProtocolInfo, GROUP, DWORD)
{
	if (lpProtocolInfo)
	{
		Lock lock;
		fail(started() ? WSAEINVAL : WSANOTINITIALISED); // protocol-info selection not in the subset
		return INVALID_SOCKET;
	}
	return swg_ws_socket(af, type, protocol); // SOCK_STREAM: WSAESOCKTNOSUPPORT
}

int WSAAPI WSAConnect(SOCKET s, const struct sockaddr *, int, LPWSABUF, LPWSABUF, LPQOS, LPQOS)
{
	return streamOnly(s, WSAEOPNOTSUPP); // connected datagram sockets are not in the subset
}

WSAEVENT WSAAPI WSACreateEvent(void)
{
	HANDLE const h = CreateEventA(NULL, TRUE, FALSE, NULL); // manual reset, nonsignaled (as WSACreateEvent)
	return h ? h : WSA_INVALID_EVENT;
}

BOOL WSAAPI WSACloseEvent(WSAEVENT hEvent)
{
	return CloseHandle(hEvent);
}

int WSAAPI WSAEventSelect(SOCKET s, WSAEVENT, swg_ws_long)
{
	return streamOnly(s, WSAEOPNOTSUPP);
}

int WSAAPI WSAEnumNetworkEvents(SOCKET s, WSAEVENT, LPWSANETWORKEVENTS)
{
	return streamOnly(s, WSAEOPNOTSUPP);
}

int WSAAPI WSASend(SOCKET s, LPWSABUF, DWORD, LPDWORD, DWORD, LPWSAOVERLAPPED, LPWSAOVERLAPPED_COMPLETION_ROUTINE)
{
	return streamOnly(s, WSAENOTCONN);
}

int WSAAPI WSARecv(SOCKET s, LPWSABUF, DWORD, LPDWORD, LPDWORD, LPWSAOVERLAPPED, LPWSAOVERLAPPED_COMPLETION_ROUTINE)
{
	return streamOnly(s, WSAENOTCONN);
}

BOOL PASCAL AcceptEx(SOCKET sListenSocket, SOCKET, PVOID, DWORD, DWORD, DWORD, LPDWORD, LPOVERLAPPED)
{
	streamOnly(sListenSocket, WSAEOPNOTSUPP);
	return FALSE;
}

HANDLE WINAPI CreateIoCompletionPort(HANDLE FileHandle, HANDLE, ULONG_PTR, DWORD)
{
	// No completion ports: associating a handle fails (no overlapped-capable handle exists);
	// creating a standalone port is not implemented.
	SetLastError(FileHandle == INVALID_HANDLE_VALUE ? ERROR_CALL_NOT_IMPLEMENTED : ERROR_INVALID_PARAMETER);
	return NULL;
}

BOOL WINAPI GetQueuedCompletionStatus(HANDLE, LPDWORD lpNumberOfBytesTransferred, PULONG_PTR lpCompletionKey, LPOVERLAPPED *lpOverlapped, DWORD)
{
	// No port handle can exist, so every handle is invalid (Windows: FALSE, *lpOverlapped NULL).
	if (lpOverlapped)
		*lpOverlapped = NULL;
	if (lpNumberOfBytesTransferred)
		*lpNumberOfBytesTransferred = 0;
	if (lpCompletionKey)
		*lpCompletionKey = 0;
	SetLastError(ERROR_INVALID_HANDLE);
	return FALSE;
}

// ======================================================================
