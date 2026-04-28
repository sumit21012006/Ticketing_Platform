from __future__ import annotations

import multiprocessing
import os
import threading
import time
from typing import Any

from banking_api.storage.ledger_storage import LedgerStorage


class BankLogger:
    def __init__(self, storage: LedgerStorage) -> None:
        self._storage = storage
        self._queue: multiprocessing.Queue[dict[str, Any] | None] = multiprocessing.Queue()
        self._consumer_thread = threading.Thread(
            target=self._consume, daemon=True, name="bank-logger-consumer"
        )
        self._running = False

    def start(self) -> None:
        if self._running:
            return
        self._running = True
        self._consumer_thread.start()

    def shutdown(self) -> None:
        if not self._running:
            return
        self._running = False
        self._queue.put(None)
        self._consumer_thread.join(timeout=3)

    def log(
        self,
        event: str,
        pid: int | None = None,
        details: dict[str, Any] | None = None,
    ) -> None:
        entry = {
            "timestamp": time.time(),
            "event": event,
            "pid": pid or os.getpid(),
            "ppid": os.getppid(),
            "details": details or {},
        }
        self._queue.put(entry)

    def _consume(self) -> None:
        while True:
            try:
                entry = self._queue.get(timeout=0.5)
            except Exception:
                if not self._running:
                    break
                continue
            if entry is None:
                break
            try:
                self._storage.append_audit_log(entry)
            except Exception:
                pass
