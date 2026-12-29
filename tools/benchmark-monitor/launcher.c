#define WIN32_LEAN_AND_MEAN
#include <winsock2.h>
#include <ws2tcpip.h>
#include <windows.h>
#include <shellapi.h>
#include <stdio.h>
#include <stdlib.h>

static int is_port_open(int port) {
    SOCKET s = socket(AF_INET, SOCK_STREAM, IPPROTO_TCP);
    if (s == INVALID_SOCKET) return 0;
    struct sockaddr_in addr;
    ZeroMemory(&addr, sizeof(addr));
    addr.sin_family = AF_INET;
    addr.sin_port = htons((u_short)port);
    addr.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    int ok = (connect(s, (struct sockaddr *)&addr, sizeof(addr)) == 0);
    closesocket(s);
    return ok;
}

int main(void) {
    WSADATA wsa;
    WSAStartup(MAKEWORD(2, 2), &wsa);

    int port = 8765;
    const char *env_port = getenv("CHESSLENS_MONITOR_PORT");
    if (env_port && atoi(env_port) > 0 && atoi(env_port) <= 65535) {
        port = atoi(env_port);
    }

    wchar_t exe_path[MAX_PATH];
    GetModuleFileNameW(NULL, exe_path, MAX_PATH);
    wchar_t *slash = wcsrchr(exe_path, L'\\');
    if (slash) *slash = L'\0';
    SetCurrentDirectoryW(exe_path);

    wchar_t url[128];
    swprintf(url, 128, L"http://127.0.0.1:%d", port);

    if (is_port_open(port)) {
        printf("ChessLens Benchmark Monitor is already running at http://127.0.0.1:%d\n", port);
        printf("Opening browser...\n");
        ShellExecuteW(NULL, L"open", url, NULL, NULL, SW_SHOWNORMAL);
        WSACleanup();
        return 0;
    }

    STARTUPINFOW si;
    PROCESS_INFORMATION pi;
    ZeroMemory(&si, sizeof(si));
    ZeroMemory(&pi, sizeof(pi));
    si.cb = sizeof(si);

    wchar_t cmd[] = L"py -3 server.py";
    if (!CreateProcessW(NULL, cmd, NULL, NULL, TRUE, 0, NULL, exe_path, &si, &pi)) {
        fprintf(stderr, "Failed to start 'py -3 server.py' (error %lu). Ensure Python 3.10+ is installed.\n", GetLastError());
        printf("Press Enter to exit...");
        getchar();
        WSACleanup();
        return 1;
    }

    for (int i = 0; i < 30; i++) {
        if (is_port_open(port)) break;
        if (WaitForSingleObject(pi.hProcess, 150) != WAIT_TIMEOUT) break;
    }

    if (is_port_open(port)) {
        ShellExecuteW(NULL, L"open", url, NULL, NULL, SW_SHOWNORMAL);
    }

    WaitForSingleObject(pi.hProcess, INFINITE);
    DWORD code = 0;
    GetExitCodeProcess(pi.hProcess, &code);
    CloseHandle(pi.hProcess);
    CloseHandle(pi.hThread);
    WSACleanup();

    if (code != 0) {
        printf("\nMonitor exited with code %lu. Press Enter to close...", code);
        getchar();
    }
    return (int)code;
}
