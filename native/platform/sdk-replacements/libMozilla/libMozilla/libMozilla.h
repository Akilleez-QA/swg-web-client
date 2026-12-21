// ======================================================================
//
// libMozilla/libMozilla.h  (wasm64 port, SDK burn-down: our own header)
//
// Replaces the SOE wrapper header that shipped inside the Gecko SDK directory
// (external/3rd/library/libMozilla). The browser client includes it only through
// swgClientUserInterface/SwgCuiWebBrowserWidget.h, which keeps a pointer to a
// browser window. Every call into the wrapper (init, update, createWindow, ...)
// sits inside `#if DEBUG` in SwgCuiWebBrowserManager.cpp and
// SwgCuiWebBrowserWidget.cpp, and the native x64 Release client is built with
// DEBUG=0 and does not link libMozilla. So the Release client needs only the
// names below; nothing is defined or called.
//
// ======================================================================

#ifndef INCLUDED_SwgSdkReplacement_libMozilla_H
#define INCLUDED_SwgSdkReplacement_libMozilla_H

#if defined(DEBUG) && DEBUG
#error "libMozilla replacement: DEBUG builds call the embedded browser API, which this port does not provide"
#endif

namespace libMozilla
{
	class Window;     // opaque: SwgCuiWebBrowserWidget::m_MozillaWindow
	class ICallback;  // opaque: base of the DEBUG-only UIMozillaCallbacks
	class IBlitter;   // opaque: base of the DEBUG-only UIMozillaCanvasBlitter
}

#endif
