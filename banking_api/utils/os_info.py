from __future__ import annotations

import ctypes
import os
import time
from typing import Any


def get_os_metrics() -> dict[str, Any]:
    metrics: dict[str, Any] = {
        "server_pid": os.getpid(),
        "parent_pid": os.getppid(),
        "cpu_count": os.cpu_count() or 1,
        "timestamp": time.time(),
    }

    try:
        kernel32 = ctypes.windll.kernel32  # type: ignore[attr-defined]

        metrics["win_current_pid"] = kernel32.GetCurrentProcessId()

        metrics["win_current_tid"] = kernel32.GetCurrentThreadId()

        class MEMORYSTATUSEX(ctypes.Structure):
            _fields_ = [
                ("dwLength", ctypes.c_ulong),
                ("dwMemoryLoad", ctypes.c_ulong),
                ("ullTotalPhys", ctypes.c_ulonglong),
                ("ullAvailPhys", ctypes.c_ulonglong),
                ("ullTotalPageFile", ctypes.c_ulonglong),
                ("ullAvailPageFile", ctypes.c_ulonglong),
                ("ullTotalVirtual", ctypes.c_ulonglong),
                ("ullAvailVirtual", ctypes.c_ulonglong),
                ("ullAvailExtendedVirtual", ctypes.c_ulonglong),
            ]

        mem_status = MEMORYSTATUSEX()
        mem_status.dwLength = ctypes.sizeof(MEMORYSTATUSEX)
        if kernel32.GlobalMemoryStatusEx(ctypes.byref(mem_status)):
            metrics["memory_load_percent"] = mem_status.dwMemoryLoad
            metrics["total_physical_mb"] = round(mem_status.ullTotalPhys / (1024 * 1024), 1)
            metrics["available_physical_mb"] = round(mem_status.ullAvailPhys / (1024 * 1024), 1)

        kernel32.GetTickCount64.restype = ctypes.c_ulonglong
        metrics["os_uptime_seconds"] = round(kernel32.GetTickCount64() / 1000, 1)

    except (AttributeError, OSError):
        metrics["platform_note"] = "Windows-specific syscalls unavailable"

    return metrics
