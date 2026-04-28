from __future__ import annotations

import threading
from typing import Any


class ResourceAllocator:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._in_flight: dict[str, int] = {}

    def register_inflight(self, txn_id: str, amount: int) -> None:
        with self._lock:
            self._in_flight[txn_id] = amount

    def release_inflight(self, txn_id: str) -> None:
        with self._lock:
            self._in_flight.pop(txn_id, None)

    def is_safe_state(self, bank_available: int, requested_amount: int) -> bool:
        with self._lock:
            total_inflight = sum(self._in_flight.values())
            remaining_after = bank_available - requested_amount
            if remaining_after < 0:
                return False
            inflight_amounts = sorted(self._in_flight.values())
            available = remaining_after
            for amount in inflight_amounts:
                if available < 0:
                    return False
                available += amount
            return available >= 0

    def snapshot(self) -> dict[str, Any]:
        with self._lock:
            return {
                "in_flight_count": len(self._in_flight),
                "in_flight_total": sum(self._in_flight.values()),
                "transactions": dict(self._in_flight),
            }
