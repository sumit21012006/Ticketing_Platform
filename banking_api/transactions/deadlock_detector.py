from __future__ import annotations

import threading
from typing import Any


class DeadlockDetector:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._waiting_for: dict[str, str] = {}
        self._held_by: dict[str, str] = {}
        self._txn_amounts: dict[str, int] = {}

    def add_wait(self, txn_id: str, account_vpa: str, amount: int = 0) -> None:
        with self._lock:
            self._waiting_for[txn_id] = account_vpa
            self._txn_amounts[txn_id] = amount

    def add_hold(self, txn_id: str, account_vpa: str) -> None:
        with self._lock:
            self._held_by[account_vpa] = txn_id
            self._waiting_for.pop(txn_id, None)

    def release(self, txn_id: str, account_vpa: str) -> None:
        with self._lock:
            if self._held_by.get(account_vpa) == txn_id:
                del self._held_by[account_vpa]
            self._waiting_for.pop(txn_id, None)
            self._txn_amounts.pop(txn_id, None)

    def release_all(self, txn_id: str) -> None:
        with self._lock:
            self._waiting_for.pop(txn_id, None)
            self._txn_amounts.pop(txn_id, None)
            for vpa, holder in list(self._held_by.items()):
                if holder == txn_id:
                    del self._held_by[vpa]

    def detect_cycle(self) -> tuple[bool, list[str]]:
        with self._lock:
            graph: dict[str, str] = {}
            for txn_id, account_vpa in self._waiting_for.items():
                holder = self._held_by.get(account_vpa)
                if holder and holder != txn_id:
                    graph[txn_id] = holder

            visited: set[str] = set()
            in_stack: set[str] = set()
            path: list[str] = []

            def dfs(node: str) -> bool:
                if node in in_stack:
                    cycle_start = path.index(node)
                    path.append(node)
                    return True
                if node in visited:
                    return False
                visited.add(node)
                in_stack.add(node)
                path.append(node)
                neighbor = graph.get(node)
                if neighbor and dfs(neighbor):
                    return True
                in_stack.discard(node)
                path.pop()
                return False

            for txn_id in list(graph.keys()):
                path.clear()
                visited.clear()
                in_stack.clear()
                if dfs(txn_id):
                    return True, list(path)

            return False, []

    def select_victim(self) -> str | None:
        with self._lock:
            waiting_txns = {
                txn_id: self._txn_amounts.get(txn_id, 0)
                for txn_id in self._waiting_for
            }
            if not waiting_txns:
                return None
            return min(waiting_txns, key=waiting_txns.get)  # type: ignore[arg-type]

    def snapshot(self) -> dict[str, Any]:
        with self._lock:
            has_cycle, cycle = self.detect_cycle() if not self._lock.locked() else (False, [])
            return {
                "waiting_for": dict(self._waiting_for),
                "held_by": dict(self._held_by),
                "transaction_count": len(self._txn_amounts),
            }

    def get_full_snapshot(self) -> dict[str, Any]:
        has_cycle, cycle = self.detect_cycle()
        with self._lock:
            return {
                "waiting_for": dict(self._waiting_for),
                "held_by": dict(self._held_by),
                "transaction_count": len(self._txn_amounts),
                "has_deadlock": has_cycle,
                "cycle_path": cycle,
            }
