// ======================================================================
// WasmCrtPath.cpp - Windows path rules for the CRT's POSIX-spelled file entry points (P13, SYS sweep 2026-12-21).
//
// On native Windows every CRT file function (fopen, freopen, remove, rename, open/_open, access/_access, unlink,
// mkdir, rmdir) goes through the Win32 path layer, where '\' and '/' both separate: fopen("a\\b") opens a/b.
// musl takes '\' as an ordinary name character, so without this a native-code fopen("a\\b") would create a file
// literally named "a\b". The MSVC-spelled names (_open, _access, _unlink, _stat ...) already map their path in
// WasmCrt.cpp; these wrappers give the POSIX-spelled ones the same mapping through the one shared helper that
// CreateFile and _stat use, swg_win32_path_to_unix (Win32Kernel.cpp: '\' -> '/', repeated separators collapsed,
// C: -> /drive_c, Z: -> /, any other drive refused). '..' keeps its ordinary meaning, as on Windows; nothing here
// adds a new way out of a directory.
//
// Bound at link time with -Wl,--wrap=<name> (flags.sh SWG_CRT_WRAP). This TU holds only the __wrap_ definitions,
// so an archive member is pulled (and __real_ referenced) only by a link that wraps; links without the flag are
// unchanged. Test: app/tests/crtpath_test.cpp.
// ======================================================================

#include <dirent.h>
#include <errno.h>
#include <fcntl.h>
#include <limits.h>
#include <stdarg.h>
#include <stdio.h>
#include <sys/stat.h>
#include <unistd.h>

extern "C" int swg_win32_path_to_unix(const char *win32Path, char *unixPath, int unixPathSize);

extern "C"
{
	FILE *__real_fopen(const char *name, const char *mode);
	FILE *__real_freopen(const char *name, const char *mode, FILE *stream);
	int   __real_remove(const char *name);
	int   __real_rename(const char *from, const char *to);
	int   __real_open(const char *name, int flags, ...);
	int   __real_access(const char *name, int mode);
	int   __real_unlink(const char *name);
	int   __real_mkdir(const char *name, mode_t mode);
	int   __real_rmdir(const char *name);
}

namespace
{
	// Same contract as WasmCrt.cpp mapPath: NULL -> EINVAL, "" or an unmappable path -> ENOENT.
	bool crtPath(const char *path, char *out, int size)
	{
		if (!path) { errno = EINVAL; return false; }
		if (!*path) { errno = ENOENT; return false; }
		if (!swg_win32_path_to_unix(path, out, size)) { errno = ENOENT; return false; }
		return true;
	}
}

// msvcr120 _fsopen: an empty name is an invalid parameter (EINVAL), not a missing file.
extern "C" FILE *__wrap_fopen(const char *name, const char *mode)
{
	if (name && !*name) { errno = EINVAL; return 0; }
	char p[PATH_MAX];
	if (!crtPath(name, p, sizeof(p))) return 0;
	return __real_fopen(p, mode);
}

extern "C" FILE *__wrap_freopen(const char *name, const char *mode, FILE *stream)
{
	if (!name) return __real_freopen(0, mode, stream);   // mode change of the same file
	if (!*name) { errno = EINVAL; return 0; }
	char p[PATH_MAX];
	if (!crtPath(name, p, sizeof(p))) return 0;
	return __real_freopen(p, mode, stream);
}

extern "C" int __wrap_remove(const char *name)
{
	char p[PATH_MAX];
	if (!crtPath(name, p, sizeof(p))) return -1;
	return __real_remove(p);
}

extern "C" int __wrap_rename(const char *from, const char *to)
{
	char a[PATH_MAX], b[PATH_MAX];
	if (!crtPath(from, a, sizeof(a)) || !crtPath(to, b, sizeof(b))) return -1;
	return __real_rename(a, b);
}

extern "C" int __wrap_open(const char *name, int flags, ...)
{
	mode_t mode = 0;
	// O_TMPFILE includes O_DIRECTORY: test the whole value, or open(dir, O_DIRECTORY) (musl opendir) would read a missing mode.
	if ((flags & O_CREAT) || (flags & O_TMPFILE) == O_TMPFILE) { va_list a; va_start(a, flags); mode = static_cast<mode_t>(va_arg(a, int)); va_end(a); }
	char p[PATH_MAX];
	if (!crtPath(name, p, sizeof(p))) return -1;
	return __real_open(p, flags, mode);
}

extern "C" int __wrap_access(const char *name, int mode)
{
	char p[PATH_MAX];
	if (!crtPath(name, p, sizeof(p))) return -1;
	return __real_access(p, mode);
}

extern "C" int __wrap_unlink(const char *name)
{
	char p[PATH_MAX];
	if (!crtPath(name, p, sizeof(p))) return -1;
	return __real_unlink(p);
}

extern "C" int __wrap_mkdir(const char *name, mode_t mode)
{
	char p[PATH_MAX];
	if (!crtPath(name, p, sizeof(p))) return -1;
	return __real_mkdir(p, mode);
}

extern "C" int __wrap_rmdir(const char *name)
{
	char p[PATH_MAX];
	if (!crtPath(name, p, sizeof(p))) return -1;
	return __real_rmdir(p);
}
