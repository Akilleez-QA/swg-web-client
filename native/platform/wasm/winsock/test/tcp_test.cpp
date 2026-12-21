// tcp_test.cpp (shared-libs worker): the browser has no TCP, so the win32 TcpClient/TcpServer are
// compiled unchanged over Winsock 2 / IOCP entry points that fail honestly. This test drives the
// native remote-debug client path (SharedRemoteDebugServer -> TcpClient("127.0.0.1", port)) and the
// raw entry points, and checks that every call fails cleanly with the documented Winsock error and
// that the unchanged TcpClient never reports a connection and never crashes.
#include "sharedNetwork/FirstSharedNetwork.h"
#include "sharedFoundation/ConfigFile.h"
#include "sharedNetwork/ConfigSharedNetwork.h"
#include "sharedNetwork/Connection.h"
#include "sharedNetwork/NetworkHandler.h"
#include "sharedNetwork/NetworkSetupData.h"
#include "sharedRemoteDebugServer/SharedRemoteDebugServerConnection.h"
class TcpServer;   // TcpClient.h names it as a friend; native TUs declare it first
#include "TcpClient.h"
#include <winsock2.h>
#include <mswsock.h>
#include <stdio.h>
#include <string.h>

static int s_checks = 0, s_failures = 0;
#define CHECK(c) do { ++s_checks; if (!(c)) { ++s_failures; printf("FAIL %s:%d: %s (WSAGetLastError=%d GetLastError=%lu)\n", __FILE__, __LINE__, #c, WSAGetLastError(), (unsigned long)GetLastError()); } } while (0)

static void testEntryPoints()
{
	WSADATA d;
	CHECK(WSAStartup(MAKEWORD(2, 2), &d) == 0);
	PROTOENT *p = getprotobyname("tcp");
	CHECK(p && p->p_proto == IPPROTO_TCP);
	CHECK(getprotobyname("nonesuch") == NULL && WSAGetLastError() == WSANO_DATA);

	CHECK(WSASocketW(AF_INET, SOCK_STREAM, IPPROTO_TCP, NULL, 0, WSA_FLAG_OVERLAPPED) == INVALID_SOCKET && WSAGetLastError() == WSAESOCKTNOSUPPORT);
	CHECK(socket(AF_INET, SOCK_STREAM, 0) == INVALID_SOCKET && WSAGetLastError() == WSAESOCKTNOSUPPORT);

	sockaddr_in a; memset(&a, 0, sizeof(a)); a.sin_family = AF_INET; a.sin_port = htons(4444); a.sin_addr.s_addr = inet_addr("127.0.0.1");
	WSABUF b = { 0, 0 };
	CHECK(WSAConnect(INVALID_SOCKET, (sockaddr *)&a, sizeof(a), 0, &b, 0, 0) == SOCKET_ERROR && WSAGetLastError() == WSAENOTSOCK);
	WSANETWORKEVENTS ne;
	WSAEVENT ev = WSACreateEvent();
	CHECK(ev != WSA_INVALID_EVENT);
	CHECK(WSAEventSelect(INVALID_SOCKET, ev, FD_CONNECT) == SOCKET_ERROR && WSAGetLastError() == WSAENOTSOCK);
	CHECK(WSAEnumNetworkEvents(INVALID_SOCKET, ev, &ne) == SOCKET_ERROR && WSAGetLastError() == WSAENOTSOCK);
	CHECK(WSACloseEvent(ev) == TRUE);
	DWORD n = 0, fl = 0;
	CHECK(WSASend(INVALID_SOCKET, &b, 1, &n, 0, 0, 0) == SOCKET_ERROR && WSAGetLastError() == WSAENOTSOCK);
	CHECK(WSARecv(INVALID_SOCKET, &b, 1, &n, &fl, 0, 0) == SOCKET_ERROR && WSAGetLastError() == WSAENOTSOCK);
	CHECK(swg_ws_listen(INVALID_SOCKET, 5) == SOCKET_ERROR && WSAGetLastError() == WSAENOTSOCK);

	// On a real (UDP) socket the stream-only calls report "operation not supported".
	SOCKET u = socket(AF_INET, SOCK_DGRAM, 0);
	CHECK(u != INVALID_SOCKET);
	CHECK(WSAConnect(u, (sockaddr *)&a, sizeof(a), 0, &b, 0, 0) == SOCKET_ERROR && WSAGetLastError() == WSAEOPNOTSUPP);
	CHECK(listen(u, 5) == SOCKET_ERROR && WSAGetLastError() == WSAEOPNOTSUPP);
	CHECK(accept(u, 0, 0) == INVALID_SOCKET && WSAGetLastError() == WSAEOPNOTSUPP);
	CHECK(WSASend(u, &b, 1, &n, 0, 0, 0) == SOCKET_ERROR && WSAGetLastError() == WSAENOTCONN);
	CHECK(WSARecv(u, &b, 1, &n, &fl, 0, 0) == SOCKET_ERROR && WSAGetLastError() == WSAENOTCONN);
	char out[64]; DWORD got = 0; OVERLAPPED o; memset(&o, 0, sizeof(o));
	CHECK(AcceptEx(u, u, out, 0, 16 + sizeof(sockaddr_in), 16 + sizeof(sockaddr_in), &got, &o) == FALSE);
	closesocket(u);

	SetLastError(0);
	CHECK(CreateIoCompletionPort(INVALID_HANDLE_VALUE, NULL, 0, 0) == NULL && GetLastError() == ERROR_CALL_NOT_IMPLEMENTED);
	DWORD bytes = 1; ULONG_PTR key = 1; OVERLAPPED *po = &o;
	CHECK(GetQueuedCompletionStatus(INVALID_HANDLE_VALUE, &bytes, &key, &po, 0) == FALSE && po == NULL && GetLastError() == ERROR_INVALID_HANDLE);
	CHECK(WSACleanup() == 0);
}

// The remote-debug client path. SharedRemoteDebugServer::install (useRemoteDebug=true) ends in
// RemoteDebugServer::open("127.0.0.1", 4444) -> new SharedRemoteDebugServerConnection(server, port)
// -> Connection(a, p, NetworkSetupData()), which takes the TCP branch because useTcp defaults to true.
// Probe is a Connection built exactly the same way, so the callbacks can be observed.
class Probe : public Connection
{
public:
	Probe(std::string const &a, unsigned short p) : Connection(a, p, NetworkSetupData()), opened(0), closed(0), received(0) {}
	virtual void onConnectionClosed() { ++closed; }
	virtual void onConnectionOpened() { ++opened; }
	virtual void onReceive(Archive::ByteStream const &) { ++received; }
	int opened, closed, received;
};

static char const s_cfg[] = "[SharedNetwork]\nuseTcp=true\n";

static void testRemoteDebugConnect()
{
	ConfigFile::install();
	CHECK(ConfigFile::loadFromBuffer(s_cfg, static_cast<int>(strlen(s_cfg))));
	ConfigSharedNetwork::install(0);
	CHECK(ConfigSharedNetwork::getUseTcp());
	NetworkHandler::install();
	TcpClient::install();

	WSASetLastError(0);
	Probe *probe = new Probe("127.0.0.1", 4444);
	CHECK(WSAGetLastError() == WSAESOCKTNOSUPPORT);   // WSASocketW refused SOCK_STREAM; TcpClient skipped connect
	CHECK(probe->getTcpClient() != 0);
	SharedRemoteDebugServerConnection *rd = new SharedRemoteDebugServerConnection("127.0.0.1", 4444);
	CHECK(rd->getTcpClient() != 0);
	for (int i = 0; i < 50; ++i)
	{
		NetworkHandler::update();                     // Connection::update -> TcpClient::update -> queryConnect
		NetworkHandler::dispatch();
		TcpClient::flushPendingWrites();
	}
	CHECK(probe->opened == 0 && probe->closed == 0 && probe->received == 0);
	delete rd;
	delete probe;
	NetworkHandler::update();
	TcpClient::remove();
	NetworkHandler::remove();
	printf("remote debug connect (TCP 127.0.0.1:4444): 50 network frames, never opened, no crash\n");
}

int main()
{
	testEntryPoints();
	testRemoteDebugConnect();
	printf("tcp_test: %d checks, %d failures\n", s_checks, s_failures);
	return s_failures ? 1 : 0;
}
