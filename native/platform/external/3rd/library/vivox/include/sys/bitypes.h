// Emscripten platform layer (client-libraries worker). vivoxSharedWrapper/Vivox.h takes its `linux` branch here
// (flags.sh defines linux=1) and includes the glibc header <sys/bitypes.h> for u_int64_t; musl declares it in
// <sys/types.h>. u64 is then unsigned 64-bit, the same as the native _WIN32 branch (unsigned __int64).
#include <sys/types.h>
