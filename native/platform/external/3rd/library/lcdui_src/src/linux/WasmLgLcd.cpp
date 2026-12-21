// ======================================================================
//
// WasmLgLcd.cpp  (Emscripten platform layer; owner: client-libraries worker)
//
// Provider of the Logitech legacy LCD SDK entry points (lglcd.h) that the native client links from the
// vendor import library lgLcd.lib. The browser has no Logitech LCD Manager, so every entry point reports
// the state of a Windows machine without the Logitech LCD Manager running: lgLcdInit fails with
// RPC_S_SERVER_UNAVAILABLE ("The Logitech LCD Manager is not running", Logitech LCD SDK reference), and
// lcdui's CLCDOutput::Initialize then returns E_FAIL without touching a device: the native "no G15" path.
// The remaining functions are unreachable after a failed lgLcdInit; they report the same absence.
// Error numbers are the winerror.h values (RPC_S_SERVER_UNAVAILABLE 1722, ERROR_SERVICE_NOT_ACTIVE 1062,
// ERROR_INVALID_PARAMETER 87, ERROR_NO_MORE_ITEMS 259, ERROR_DEVICE_NOT_CONNECTED 1167).
//
// ======================================================================

#include <windows.h>
#include "lglcd.h"

namespace
{
	DWORD const cs_rpcServerUnavailable = 1722;
	DWORD const cs_serviceNotActive     = 1062;
	DWORD const cs_invalidParameter     = 87;
	DWORD const cs_noMoreItems          = 259;
	DWORD const cs_deviceNotConnected   = 1167;
}

extern "C"
{

DWORD WINAPI lgLcdInit(void)                                      { return cs_rpcServerUnavailable; }
DWORD WINAPI lgLcdDeInit(void)                                    { return ERROR_SUCCESS; }
DWORD WINAPI lgLcdConnectW(lgLcdConnectContextW *ctx)             { if (ctx) ctx->connection = LGLCD_INVALID_CONNECTION; return cs_serviceNotActive; }
DWORD WINAPI lgLcdConnectA(lgLcdConnectContextA *ctx)             { if (ctx) ctx->connection = LGLCD_INVALID_CONNECTION; return cs_serviceNotActive; }
DWORD WINAPI lgLcdDisconnect(int)                                 { return cs_invalidParameter; }
DWORD WINAPI lgLcdEnumerate(int, int, lgLcdDeviceDesc *)          { return cs_noMoreItems; }
DWORD WINAPI lgLcdOpen(lgLcdOpenContext *ctx)                     { if (ctx) ctx->device = LGLCD_INVALID_DEVICE; return cs_invalidParameter; }
DWORD WINAPI lgLcdClose(int)                                      { return cs_invalidParameter; }
DWORD WINAPI lgLcdReadSoftButtons(int, DWORD *buttons)            { if (buttons) *buttons = 0; return cs_deviceNotConnected; }
DWORD WINAPI lgLcdUpdateBitmap(int, const lgLcdBitmapHeader *, DWORD) { return cs_deviceNotConnected; }
DWORD WINAPI lgLcdSetAsLCDForegroundApp(int, int)                 { return cs_deviceNotConnected; }

}
