from __future__ import annotations

import hashlib
import threading
import time
from typing import Any


MAX_FAILED_ATTEMPTS = 3
LOCKOUT_DURATION_SECONDS = 60.0


class AuthEngine:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._failed_attempts: dict[str, dict[str, Any]] = {}

    def __getstate__(self) -> dict[str, Any]:
        state = self.__dict__.copy()
        del state["_lock"]
        return state

    def __setstate__(self, state: dict[str, Any]) -> None:
        self.__dict__.update(state)
        self._lock = threading.Lock()

    @staticmethod
    def hash_pin(pin: str) -> str:
        return hashlib.sha256(pin.encode("utf-8")).hexdigest()

    def verify_pin(self, vpa: str, pin_input: str, stored_hash: str) -> bool:
        with self._lock:
            record = self._failed_attempts.get(vpa)
            if record and record["locked_until"] > time.time():
                return False

        if self.hash_pin(pin_input) == stored_hash:
            with self._lock:
                self._failed_attempts.pop(vpa, None)
            return True

        with self._lock:
            record = self._failed_attempts.get(vpa)
            if record is None:
                record = {"count": 0, "locked_until": 0.0}
                self._failed_attempts[vpa] = record
            record["count"] += 1
            if record["count"] >= MAX_FAILED_ATTEMPTS:
                record["locked_until"] = time.time() + LOCKOUT_DURATION_SECONDS
        return False

    def is_locked(self, vpa: str) -> bool:
        with self._lock:
            record = self._failed_attempts.get(vpa)
            if record and record["locked_until"] > time.time():
                return True
            return False

    def get_lockout_info(self, vpa: str) -> dict[str, Any]:
        with self._lock:
            record = self._failed_attempts.get(vpa, {"count": 0, "locked_until": 0.0})
            remaining = max(0.0, record["locked_until"] - time.time())
            return {
                "vpa": vpa,
                "failed_attempts": record["count"],
                "is_locked": remaining > 0,
                "lockout_remaining_seconds": round(remaining, 1),
            }

    def reset_attempts(self, vpa: str) -> None:
        with self._lock:
            self._failed_attempts.pop(vpa, None)
