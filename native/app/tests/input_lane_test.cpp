// ======================================================================
// input_lane_test.cpp (Claude INPUT lane, 21 Dec 2026): red/green proofs for the INPUT deficiency rows
// (logs/code-deficiency/input.tsv), run by input_lane_test.sh as wasm64 with the tree's real win32 layer
// (Win32User.cpp + library_swg_win32.js) and DirectInput (dinput_web.cpp + library_swg_dinput.js) over the
// fake DOM input_lane_pre.js. Each section names its row; the client calls are the ones native code makes
// (Graphics::constrainMouseCursor -> ClipCursor, MouseCursor::gotoXY -> SetCursorPos, DirectInput.cpp devices).
// Prints "input_lane: N checks, F failures"; exit code = failures.
// ======================================================================

#include "sharedFoundation/WasmWin32Types.h"
#undef  DIRECTINPUT_VERSION
#define DIRECTINPUT_VERSION 0x0800
#include <dinput.h>
#include "swg_input.h"

#include <emscripten.h>
#include <stdio.h>
#include <string.h>

static int s_failures = 0, s_checks = 0;
#define CHECK(c, ...) do { ++s_checks; if (!(c)) { ++s_failures; printf("FAIL %s:%d: ", __FILE__, __LINE__); printf(__VA_ARGS__); printf("\n"); } else { printf("ok   "); printf(__VA_ARGS__); printf("\n"); } } while (0)

static void key(char const *code, int down, int repeat, unsigned t)
{ MAIN_THREAD_EM_ASM({ swgTest.key(UTF8ToString($0), $1, $2, $3); }, code, down, repeat, t); }
static void move(int dx, int dy, unsigned t, int cx = 0, int cy = 0)
{ MAIN_THREAD_EM_ASM({ swgTest.move($0, $1, $2, $3, $4); }, dx, dy, t, cx, cy); }
static int button(int domButton, int down, unsigned t)
{ return MAIN_THREAD_EM_ASM_INT({ return swgTest.button($0, $1, $2); }, domButton, down, t); }
static void focus(int f)
{ MAIN_THREAD_EM_ASM({ swgTest.focus($0); }, f); }
static void grant(int g)
{ MAIN_THREAD_EM_ASM({ swgTest.grant = !!$0; }, g); }
static int lockRequests()
{ return MAIN_THREAD_EM_ASM_INT({ return swgTest.canvas.lockRequests; }); }
static int lockExits()
{ return MAIN_THREAD_EM_ASM_INT({ return swgTest.doc.exits; }); }
static int isLocked()
{ return MAIN_THREAD_EM_ASM_INT({ return swgTest.doc.pointerLockElement === swgTest.canvas ? 1 : 0; }); }
// the async-proxied confine call reaches the main thread after the game thread's call returns
static void settle()
{ MAIN_THREAD_EM_ASM({ }); MAIN_THREAD_EM_ASM({ }); }

static int s_langChanges = 0;
static LPARAM s_keyLParam[256];
static int s_hwheel = 0;
static int s_deadChar = -1, s_lastChar = -1;
extern "C" void swg_win32_input_ime_available(int available);
extern "C" void swg_win32_input_ime(int kind, const unsigned short *text, int length, int cursor);
extern "C" HIMC swg_win32_imm_get_context(HWND hwnd);
extern "C" LONG swg_win32_imm_get_composition_string(HIMC himc, DWORD index, void *buffer, DWORD bytes);
static LPARAM s_langHkl = 0;
static LRESULT CALLBACK testProc(HWND h, UINT m, WPARAM w, LPARAM l)
{
	if (m == WM_INPUTLANGCHANGE) { ++s_langChanges; s_langHkl = l; }
	if (m == WM_KEYDOWN && w < 256) s_keyLParam[w] = l;
	if (m == WM_MOUSEHWHEEL) s_hwheel += static_cast<short>(HIWORD(w));
	if (m == WM_DEADCHAR) s_deadChar = static_cast<int>(w);
	if (m == WM_CHAR) s_lastChar = static_cast<int>(w);
	return DefWindowProcA(h, m, w, l);
}
static void pump()
{
	MSG msg;
	while (PeekMessageA(&msg, 0, 0, 0, PM_REMOVE)) { TranslateMessage(&msg); DispatchMessageA(&msg); }
}

static IDirectInputDevice8A *createDevice(IDirectInput8A *di, REFGUID guid, DIDATAFORMAT const *format, HWND hwnd)
{
	IDirectInputDevice8A *d = NULL;
	di->CreateDevice(guid, &d, 0);
	DIPROPDWORD p;
	p.diph.dwSize = sizeof(DIPROPDWORD); p.diph.dwHeaderSize = sizeof(DIPROPHEADER); p.diph.dwObj = 0; p.diph.dwHow = DIPH_DEVICE;
	p.dwData = 512;
	d->SetProperty(DIPROP_BUFFERSIZE, &p.diph);
	d->SetDataFormat(format);
	d->SetCooperativeLevel(hwnd, DISCL_FOREGROUND | DISCL_NONEXCLUSIVE);
	return d;
}

static DWORD drain(IDirectInputDevice8A *d, DIDEVICEOBJECTDATA *out, DWORD max)
{
	DWORD n = max;
	HRESULT hr = d->GetDeviceData(sizeof(DIDEVICEOBJECTDATA), out, &n, 0);
	return FAILED(hr) ? 0 : n;
}

int main()
{
	HINSTANCE const hinst = reinterpret_cast<HINSTANCE>(0x400000);
	IDirectInput8 *di = NULL;
	DirectInput8Create(hinst, DIRECTINPUT_VERSION, IID_IDirectInput8A, reinterpret_cast<void **>(&di), 0);
	CHECK(di != NULL, "DirectInput8Create");

	WNDCLASS wc; memset(&wc, 0, sizeof(wc));
	wc.lpfnWndProc = testProc; wc.hInstance = hinst; wc.lpszClassName = "SwgInputLane";
	RegisterClassA(&wc);
	HWND const main = CreateWindowExA(0, "SwgInputLane", "test", WS_POPUP, 0, 0, 400, 300, 0, 0, hinst, 0);
	CHECK(main != 0 && swg_win32_main_window() == main, "main window");
	ShowWindow(main, SW_SHOW);
	focus(1);
	IDirectInputDevice8A *kb = createDevice(di, GUID_SysKeyboard, &c_dfDIKeyboard, main);
	IDirectInputDevice8A *ms = createDevice(di, GUID_SysMouse, &c_dfDIMouse2, main);
	kb->Acquire(); ms->Acquire();
	DIDEVICEOBJECTDATA buf[64];
	POINT origin = { 0, 0 }; ClientToScreen(main, &origin);

	// ---- INP-01 / INP-02: native Graphics::constrainMouseCursor clips with ClipCursor (constrainMouseCursorToWindow
	// defaults true), which confines the OS pointer. The browser equivalent is pointer lock: a ClipCursor rectangle
	// must request it (raw unadjustedMovement, like DirectInput), and ClipCursor(NULL) must release it.
	grant(0);
	int const req0 = lockRequests();
	RECT r = { origin.x, origin.y, origin.x + 400, origin.y + 300 };
	ClipCursor(&r);   // exactly what GraphicsNamespace::constrainMouseCursor does
	settle();
	CHECK(lockRequests() == req0 + 1, "INP-01 ClipCursor(rect) requests pointer lock (%d requests)", lockRequests() - req0);
	// INP-05/06: deltas carry the OS pointer settings exactly once: a plain lock (OS-adjusted movement, the player's
	// own acceleration) and SPI_GETMOUSE MouseSpeed 0 (W32-32), so MouseCursor::accelerate does not double them
	CHECK(MAIN_THREAD_EM_ASM_INT({ return swgTest.canvas.lockUnadjusted; }) == 0, "INP-05 the lock keeps OS-adjusted movement (no unadjustedMovement)");
	{
		DWORD mouse[3] = { 9, 9, 9 };
		SystemParametersInfoA(SPI_GETMOUSE, 0, mouse, 0);
		CHECK(mouse[2] == 0, "INP-05/06 SPI_GETMOUSE MouseSpeed 0: no second acceleration (%lu)", (unsigned long)mouse[2]);
	}
	ClipCursor(&r);   // same clip again (acquiredFocus, resize): no second request while one is outstanding
	settle();
	CHECK(lockRequests() == req0 + 1, "INP-01 an unchanged clip does not re-request (%d)", lockRequests() - req0);
	// refused without user activation; the next click into the canvas (a user gesture) gets it
	grant(1);
	button(0, 1, 7000); button(0, 0, 7001);
	CHECK(isLocked() == 1, "INP-01 the first click while clipped engages pointer lock");
	drain(ms, buf, 64);
	// at the screen edge the DOM pointer stops, under lock movementX keeps coming: DirectInput keeps its mickeys
	move(-30, 0, 7002, 0, 0);
	DWORD n = drain(ms, buf, 64);
	CHECK(n == 1 && (LONG)buf[0].dwData == -30, "INP-01 locked: DirectInput relative motion past the edge (n=%lu)", (unsigned long)n);
	// INP-02: the cursor cannot leave the clip, however far the pointer moves
	SetCursorPos(origin.x + 390, origin.y + 150);
	move(500, 0, 7003, 2000, 2000);
	POINT p; GetCursorPos(&p);
	CHECK(p.x == origin.x + 399 && p.y == origin.y + 150, "INP-02 locked cursor held inside the clip (%ld,%ld)", (long)p.x, (long)p.y);
	// ---- INP-03: SetCursorPos (MouseCursor::gotoXY / center, Graphics::setSystemMouseCursorPosition) sticks: the next
	// pointer motion continues from the warped position instead of snapping back to the real pointer.
	SetCursorPos(origin.x + 200, origin.y + 150);
	move(3, 4, 7004, 390, 290);
	GetCursorPos(&p);
	CHECK(p.x == origin.x + 203 && p.y == origin.y + 154, "INP-03 warp survives the next mousemove (%ld,%ld, want %ld,%ld)", (long)p.x, (long)p.y, (long)(origin.x + 203), (long)(origin.y + 154));
	// Escape / focus loss: the browser drops the lock; the clip is still set, so the next click re-locks
	MAIN_THREAD_EM_ASM({ swgTest.lock(0); });
	int const req1 = lockRequests();
	button(0, 1, 7005); button(0, 0, 7006);
	CHECK(lockRequests() == req1 + 1 && isLocked() == 1, "INP-01 a click after the lock was lost re-locks");
	// Graphics::remove / unconstrain with the config off: ClipCursor(NULL) releases the pointer
	int const exits0 = lockExits();
	ClipCursor(NULL);
	settle();
	CHECK(isLocked() == 0 && lockExits() == exits0 + 1, "INP-01 ClipCursor(NULL) exits pointer lock");
	int const req2 = lockRequests();
	button(0, 1, 7007); button(0, 0, 7008);
	CHECK(lockRequests() == req2 && isLocked() == 0, "INP-01 no clip: a click does not lock");
	// swg_input_confine keeps working on top of ClipCursor (one request, release on false)
	grant(0);
	int const req3 = lockRequests();
	swg_input_confine(true);
	settle();
	CHECK(lockRequests() == req3 + 1, "swg_input_confine(true): one request (%d)", lockRequests() - req3);
	swg_input_confine(false);
	settle();
	int cl, ct, cr, cb;
	CHECK(swg_win32_get_clip_cursor(&cl, &ct, &cr, &cb) == 0, "swg_input_confine(false) clears the clip");

	// ---- INP-13: the browser sends PrintScreen as keyup only; DirectInput must still report DIK_SYSRQ pressed (the
	// client's screenshot trigger is pressed && DIK_SYSRQ), then released, in that order. Ordinary keys are unchanged.
	drain(kb, buf, 64);
	key("PrintScreen", 0, 0, 7100);
	n = drain(kb, buf, 64);
	CHECK(n == 2 && buf[0].dwOfs == DIK_SYSRQ && buf[0].dwData == 0x80 && buf[1].dwOfs == DIK_SYSRQ && buf[1].dwData == 0x00,
		"INP-13 keyup-only PrintScreen -> DIK_SYSRQ press + release (n=%lu)", (unsigned long)n);
	key("PrintScreen", 1, 0, 7101); key("PrintScreen", 0, 0, 7102);
	n = drain(kb, buf, 64);
	CHECK(n == 2 && buf[0].dwData == 0x80 && buf[1].dwData == 0x00, "INP-13 a real PrintScreen press is reported once (n=%lu)", (unsigned long)n);
	key("KeyA", 0, 0, 7103);
	n = drain(kb, buf, 64);
	CHECK(n == 1 && buf[0].dwOfs == DIK_A && buf[0].dwData == 0x00, "INP-13 other keys: a lone release stays a release (n=%lu)", (unsigned long)n);

	// ---- INP-08: XButton1/2 go to the game only (native WM_XBUTTON*/DIMOFS_BUTTON3/4); the page must not run the
	// browser's Back/Forward default action. Left button default stays (focus).
	CHECK(button(3, 1, 7200) == 1, "INP-08 back button down: default prevented");
	CHECK(button(3, 0, 7201) == 1, "INP-08 back button up: default prevented");
	CHECK(button(4, 1, 7202) == 1 && button(4, 0, 7203) == 1, "INP-08 forward button: default prevented");
	CHECK(button(0, 1, 7204) == 0, "INP-08 left button default untouched");
	button(0, 0, 7205);

	// ---- INP-07: fractional movementX/Y carry into the next DirectInput report instead of being truncated away
	drain(ms, buf, 64);
	MAIN_THREAD_EM_ASM({ swgTest.movef(0.5, -0.75, 7300); swgTest.movef(0.5, -0.75, 7301); });
	n = drain(ms, buf, 64);
	CHECK(n == 2 && buf[0].dwOfs == DIMOFS_X && (LONG)buf[0].dwData == 1 && buf[1].dwOfs == DIMOFS_Y && (LONG)buf[1].dwData == -1,
		"INP-07 0.5+0.5 -> X 1, -0.75-0.75 -> Y -1 (n=%lu)", (unsigned long)n);

	// ---- INP-32: SetClipboardData (UIClipboard copy, Os.cpp:1461) must reach the OS clipboard. From the game thread
	// writeText has no user activation and is refused; the copy must survive to the next gesture.
	{
		char const text[] = "copied by the game";
		OpenClipboard(main);
		EmptyClipboard();
		HGLOBAL h = GlobalAlloc(GMEM_MOVEABLE, sizeof(text));
		memcpy(GlobalLock(h), text, sizeof(text)); GlobalUnlock(h);
		SetClipboardData(CF_TEXT, h);
		CloseClipboard();
		settle();
		int const w0 = MAIN_THREAD_EM_ASM_INT({ return swgTest.writes; });
		CHECK(w0 >= 1, "INP-32 SetClipboardData tries writeText (%d)", w0);
		MAIN_THREAD_EM_ASM({ swgTest.activation = true; });
		key("ShiftLeft", 1, 0, 7400); key("ShiftLeft", 0, 0, 7401);   // the next user gesture
		settle();
		int const ok = MAIN_THREAD_EM_ASM_INT({ return swgTest.os === 'copied by the game' ? 1 : 0; });
		CHECK(ok == 1, "INP-32 a refused copy is written on the next user gesture (writes %d)", MAIN_THREAD_EM_ASM_INT({ return swgTest.writes; }));
		int const w1 = MAIN_THREAD_EM_ASM_INT({ return swgTest.writes; });
		key("ShiftLeft", 1, 0, 7402); key("ShiftLeft", 0, 0, 7403);
		settle();
		CHECK(MAIN_THREAD_EM_ASM_INT({ return swgTest.writes; }) == w1, "INP-32 a written copy is not written again");
		MAIN_THREAD_EM_ASM({ swgTest.activation = false; });
	}
	// ---- INP-31: another application changed the OS clipboard while the game was in the background; with
	// clipboard-read already granted, GetClipboardData after refocus returns the new text (native reads it live).
	{
		MAIN_THREAD_EM_ASM({ swgTest.os = 'from another app'; swgTest.readPerm = 'granted'; });
		focus(0); focus(1);
		settle(); settle();
		OpenClipboard(main);
		HANDLE h = GetClipboardData(CF_TEXT);
		char const *t = h ? static_cast<char const *>(GlobalLock(h)) : 0;
		bool const fresh = t && strcmp(t, "from another app") == 0;
		CHECK(fresh, "INP-31 refocus re-reads a granted clipboard (\"%s\")", t ? t : "(null)");
		if (h) GlobalUnlock(h);
		CloseClipboard();
		// no permission: no read attempt (never a prompt)
		MAIN_THREAD_EM_ASM({ swgTest.readPerm = 'prompt'; swgTest.reads = 0; swgTest.os = 'x'; });
		focus(0); focus(1);
		settle(); settle();
		CHECK(MAIN_THREAD_EM_ASM_INT({ return swgTest.reads; }) == 0, "INP-31 without permission readText is never called");
	}

	// ---- INP-20: a keyboard layout switch must reach the client as WM_INPUTLANGCHANGE (Os.cpp:1089 then re-runs the
	// DirectInput translation-table hook and IMEManager::SetupImeApi), as Windows sends it to the active window.
	{
		pump();
		s_langChanges = 0;
		focus(0); focus(1);   // same layout: nothing
		settle(); settle(); pump();
		CHECK(s_langChanges == 0, "INP-20 refocus with the same layout: no WM_INPUTLANGCHANGE (%d)", s_langChanges);
		MAIN_THREAD_EM_ASM({ swgTest.azerty(); });   // AZERTY
		focus(0); focus(1);
		settle(); settle(); pump();
		CHECK(s_langChanges == 1, "INP-20 layout switch -> one WM_INPUTLANGCHANGE (%d)", s_langChanges);
		CHECK(s_langHkl == reinterpret_cast<LPARAM>(GetKeyboardLayout(0)), "INP-20 lParam is the current HKL");
		focus(0); focus(1);
		settle(); settle(); pump();
		CHECK(s_langChanges == 1, "INP-20 no repeat for the same new layout (%d)", s_langChanges);
	}

	// ---- INP-22: a dead key posts WM_DEADCHAR with its spacing character before the composed WM_CHAR (French '^'
	// then 'e' -> WM_DEADCHAR '^', WM_CHAR 0xEA), as TranslateMessage does natively; Os.cpp ignores WM_DEADCHAR
	{
		pump(); s_deadChar = -1; s_lastChar = -1;
		MAIN_THREAD_EM_ASM({ swgTest.keyk('BracketLeft', 0xDD, 'Dead', 1); swgTest.keyk('BracketLeft', 0xDD, 'Dead', 0); });
		settle(); pump();
		CHECK(s_deadChar == '^' && s_lastChar == -1, "INP-22 dead key -> WM_DEADCHAR '^' (%d), no WM_CHAR (%d)", s_deadChar, s_lastChar);
		MAIN_THREAD_EM_ASM({ swgTest.keyk('KeyE', 0x45, '\u00ea', 1); swgTest.keyk('KeyE', 0x45, '\u00ea', 0); });
		settle(); pump();
		CHECK(s_lastChar == 0xEA, "INP-22 composed character follows as WM_CHAR 0xEA (%d)", s_lastChar);
	}
	// ---- INP-29: composition and result strings longer than 256 UTF-16 units survive whole (GCS_COMPSTR/RESULTSTR)
	{
		static unsigned short longText[1000];
		for (int i = 0; i < 1000; ++i) longText[i] = static_cast<unsigned short>(0x4E00 + (i % 500));
		swg_win32_input_ime_available(1);
		HIMC const himc = swg_win32_imm_get_context(main);
		swg_win32_input_ime(0, longText, 0, 0);
		swg_win32_input_ime(1, longText, 1000, 1000);
		LONG const comp = swg_win32_imm_get_composition_string(himc, GCS_COMPSTR, 0, 0);
		CHECK(comp == 2000, "INP-29 1000-unit composition reads back whole (%ld bytes)", (long)comp);
		swg_win32_input_ime(2, longText, 1000, 0);
		LONG const res = swg_win32_imm_get_composition_string(himc, GCS_RESULTSTR, 0, 0);
		CHECK(res == 2000, "INP-29 1000-unit result reads back whole (%ld bytes)", (long)res);
		pump();
		swg_win32_input_ime_available(0);
	}

	// ---- INP-25: USB keypad comma (code NumpadComma) is scan 0x7E on Windows: DIK_ABNT_C2, not DIK_NUMPADCOMMA
	kb->Acquire(); ms->Acquire();   // the focus round trips above lost DISCL_FOREGROUND acquisition
	drain(kb, buf, 64);
	key("NumpadComma", 1, 0, 7500); key("NumpadComma", 0, 0, 7501);
	n = drain(kb, buf, 64);
	CHECK(n == 2 && buf[0].dwOfs == DIK_ABNT_C2, "INP-25 NumpadComma -> DIK_ABNT_C2 (dwOfs 0x%lx)", n ? (unsigned long)buf[0].dwOfs : 0ul);
	// ---- INP-24: WM_KEYDOWN lParam scan codes for keys the win32 table lacked (Os.cpp:1061 reads them)
	{
		pump();
		memset(s_keyLParam, 0, sizeof(s_keyLParam));
		MAIN_THREAD_EM_ASM({ swgTest.keyp('NumpadComma', 0xC2, 1); swgTest.keyp('NumpadComma', 0xC2, 0); swgTest.keyp('BrowserBack', 0xA6, 1); swgTest.keyp('BrowserBack', 0xA6, 0); swgTest.keyp('AudioVolumeUp', 0xAF, 1); swgTest.keyp('AudioVolumeUp', 0xAF, 0); });
		settle(); pump();
		CHECK(((s_keyLParam[0xC2] >> 16) & 0x1FF) == 0x7E, "INP-24 NumpadComma lParam scan 0x7E (0x%lx)", (unsigned long)((s_keyLParam[0xC2] >> 16) & 0x1FF));
		CHECK(((s_keyLParam[0xA6] >> 16) & 0x1FF) == 0x16A, "INP-24 BrowserBack lParam scan E0 6A (0x%lx)", (unsigned long)((s_keyLParam[0xA6] >> 16) & 0x1FF));
		CHECK(((s_keyLParam[0xAF] >> 16) & 0x1FF) == 0x130, "INP-24 AudioVolumeUp lParam scan E0 30 (0x%lx)", (unsigned long)((s_keyLParam[0xAF] >> 16) & 0x1FF));
	}
	// ---- INP-15: F12 is a game key; the browser's DevTools default is prevented (page opt-in SWG_F12_DEVTOOLS)
	CHECK(MAIN_THREAD_EM_ASM_INT({ var r = swgTest.keyp('F12', 123, 1); swgTest.keyp('F12', 123, 0); return r; }) == 1, "INP-15 F12 default prevented");
	// ---- INP-10: horizontal wheel honours deltaMode and wheelDeltaX like the vertical one
	{
		SetCursorPos(origin.x + 100, origin.y + 100);
		pump(); s_hwheel = 0;
		MAIN_THREAD_EM_ASM({ swgTest.wheel({ deltaX: 3, deltaY: 0, deltaMode: 1 }); });   // 3 lines right = one notch
		settle(); pump();
		CHECK(s_hwheel == 120, "INP-10 deltaX 3 lines -> WM_MOUSEHWHEEL +120 (%d)", s_hwheel);
		s_hwheel = 0;
		MAIN_THREAD_EM_ASM({ swgTest.wheel({ deltaX: 1, deltaY: 0, deltaMode: 2 }); });   // one page right
		settle(); pump();
		CHECK(s_hwheel == 120, "INP-10 deltaX 1 page -> +120 (%d)", s_hwheel);
		s_hwheel = 0;
		MAIN_THREAD_EM_ASM({ swgTest.wheel({ deltaX: 100, deltaY: 0, deltaMode: 0, wheelDeltaX: -120 }); });
		settle(); pump();
		CHECK(s_hwheel == 120, "INP-10 wheelDeltaX -120 -> +120 (%d)", s_hwheel);
	}

	// ---- INP-33/34 (last: it stops the runtime's listeners): after the runtime is gone (abort), DOM events and the
	// pad poll must not call into the module; the listeners detach and the rAF poll stops rescheduling.
	{
		kb->Acquire();
		drain(kb, buf, 64);
		key("KeyN", 1, 0, 7599);
		CHECK(drain(kb, buf, 64) == 1, "INP-33 (control) the keyboard is live before the runtime dies");
		int const r0 = MAIN_THREAD_EM_ASM_INT({ return swgTest.rafScheduled; });
		int const resched = MAIN_THREAD_EM_ASM_INT({
			ABORT = true;
			var before = swgTest.rafScheduled;
			swgTest.runRaf();
			swgTest.key('KeyB', 1, 0, 7600);
			var after = swgTest.rafScheduled;
			ABORT = false;
			return after - before;
		});
		CHECK(r0 >= 1, "INP-34 the pad poll runs on animation frames (%d scheduled)", r0);
		CHECK(resched == 0, "INP-34 no frame rescheduled once the runtime is gone (%d)", resched);
		key("KeyB", 1, 0, 7601);
		n = drain(kb, buf, 64);
		CHECK(n == 0, "INP-33 listeners detached after the runtime died (n=%lu)", (unsigned long)n);
	}

	ms->Unacquire(); kb->Unacquire();
	ms->Release(); kb->Release(); di->Release();
	DestroyWindow(main);
	printf("input_lane: %d checks, %d failures\n", s_checks, s_failures);
	return s_failures;
}
