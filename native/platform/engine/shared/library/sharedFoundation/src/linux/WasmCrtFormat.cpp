// ======================================================================
// WasmCrtFormat.cpp - MSVC x64 length modifiers for the narrow printf/scanf family (wasm64 integrator).
// The client's own formats use MSVC syntax the musl CRT rejects: %I64d/%I64u/%I64X (64-bit), %I32d (32-bit),
// %Id/%Iu (pointer size: 64-bit on x64), %wc/%ws (wide), %hs/%hc (narrow). musl stops at the first one, so e.g.
// AutoDeltaPackedMap, Fatal/CallStack, WorldSnapshot and UIOutputStream text came out truncated. The link wraps
// musl's printf and scanf cores (app/build-app.sh, app/tests/run-wasm64.sh: $SWG_CRT_WRAP from flags.sh), and
// these wrappers rewrite those modifiers to the C99 ones with the same width on wasm64 (I64 -> ll, I32 -> none,
// I -> z, w -> l, h before s/c -> none) before calling musl. Everything else is passed through unchanged.
// The wide family has its own MSVC implementation (WasmWide.cpp).
// ======================================================================

#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

namespace
{
	// Returns fmt itself when nothing needs rewriting (the common case), else the rewritten copy in buf/heap.
	const char *translate(const char *fmt, char *buf, size_t size, char **heap, bool scan)
	{
		*heap = 0;
		if (!fmt) return fmt;
		bool any = false;
		for (const char *p = strchr(fmt, '%'); p; p = strchr(p + 1, '%'))
			if (strpbrk(p + 1, "Iwh")) { any = true; break; }
		if (!any) return fmt;
		size_t const need = strlen(fmt) * 2 + 1;
		char *out = buf;
		if (need > size) { out = *heap = static_cast<char *>(malloc(need)); if (!out) return fmt; }
		char *o = out;
		const char *p = fmt;
		while (*p)
		{
			if (*p != '%') { *o++ = *p++; continue; }
			*o++ = *p++;
			if (*p == '%') { *o++ = *p++; continue; }
			if (scan && *p == '*') *o++ = *p++;
			while (*p >= '0' && *p <= '9') *o++ = *p++;                // width or n$
			if (*p == '$') *o++ = *p++;
			if (!scan) while (*p && strchr("-+ #0'", *p)) *o++ = *p++;
			if (*p == '*') { *o++ = *p++; while (*p >= '0' && *p <= '9') *o++ = *p++; if (*p == '$') *o++ = *p++; }
			while (*p >= '0' && *p <= '9') *o++ = *p++;
			if (*p == '.') { *o++ = *p++; if (*p == '*') { *o++ = *p++; while (*p >= '0' && *p <= '9') *o++ = *p++; if (*p == '$') *o++ = *p++; } while (*p >= '0' && *p <= '9') *o++ = *p++; }
			if (p[0] == 'I' && p[1] == '6' && p[2] == '4') { *o++ = 'l'; *o++ = 'l'; p += 3; }
			else if (p[0] == 'I' && p[1] == '3' && p[2] == '2') { p += 3; }
			else if (p[0] == 'I') { *o++ = 'z'; p += 1; }
			else if (p[0] == 'w' && (p[1] == 's' || p[1] == 'c')) { *o++ = 'l'; p += 1; }
			else if (p[0] == 'h' && (p[1] == 's' || p[1] == 'c' || p[1] == 'S' || p[1] == 'C')) { p += 1; if (*p == 'S') { *o++ = 's'; ++p; } else if (*p == 'C') { *o++ = 'c'; ++p; } }
			if (scan && *p == '[')                                    // copy a scan set verbatim
			{
				*o++ = *p++;
				if (*p == '^') *o++ = *p++;
				if (*p == ']') *o++ = *p++;
				while (*p && *p != ']') *o++ = *p++;
			}
		}
		*o = 0;
		return out;
	}
}

extern "C" int __real_vfprintf(FILE *, const char *, va_list);
extern "C" int __real_vfiprintf(FILE *, const char *, va_list);
extern "C" int __real___small_vfprintf(FILE *, const char *, va_list);
extern "C" int __real_vfscanf(FILE *, const char *, va_list);

#define SWG_CRT_FORMAT_WRAP(name, scan) \
extern "C" int __wrap_##name(FILE *f, const char *fmt, va_list ap) \
{ \
	char buf[512]; char *heap; \
	const char *const t = translate(fmt, buf, sizeof(buf), &heap, scan); \
	int const r = __real_##name(f, t, ap); \
	free(heap); \
	return r; \
}
SWG_CRT_FORMAT_WRAP(vfprintf, false)
SWG_CRT_FORMAT_WRAP(vfiprintf, false)
SWG_CRT_FORMAT_WRAP(__small_vfprintf, false)
SWG_CRT_FORMAT_WRAP(vfscanf, true)
