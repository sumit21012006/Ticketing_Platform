from __future__ import annotations

import threading
import time


class TimerInterruptController:
    """Simulates periodic timer interrupts and per-process time-slice accounting."""

    def __init__(self, tick_seconds: float = 0.01) -> None:
        self.tick_seconds = max(tick_seconds, 0.001)
        self._lock = threading.Lock()
        self._stop_event = threading.Event()
        self._thread = threading.Thread(target=self._run, daemon=True, name="tos-timer-interrupt")
        self._registered: set[int] = set()
        self._ticks = 0
        self._interrupts = 0
        self._time_slices: dict[int, int] = {}

    def start(self) -> None:
        if not self._thread.is_alive():
            self._stop_event.clear()
            self._thread = threading.Thread(target=self._run, daemon=True, name="tos-timer-interrupt")
            self._thread.start()

    def stop(self) -> None:
        self._stop_event.set()
        if self._thread.is_alive():
            self._thread.join(timeout=1)

    def register_process(self, pid: int) -> None:
        with self._lock:
            self._registered.add(pid)
            self._time_slices.setdefault(pid, 0)

    def unregister_process(self, pid: int) -> None:
        with self._lock:
            self._registered.discard(pid)

    def snapshot(self) -> dict[str, object]:
        with self._lock:
            return {
                "tick_seconds": self.tick_seconds,
                "ticks": self._ticks,
                "interrupts": self._interrupts,
                "registered_processes": sorted(self._registered),
                "time_slices": dict(self._time_slices),
            }

    def _run(self) -> None:
        while not self._stop_event.is_set():
            time.sleep(self.tick_seconds)
            with self._lock:
                self._ticks += 1
                self._interrupts += 1
                for pid in self._registered:
                    self._time_slices[pid] = self._time_slices.get(pid, 0) + 1
