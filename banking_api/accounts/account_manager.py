from __future__ import annotations

import multiprocessing
import threading
import time
import uuid
from typing import Any

from banking_api.accounts.auth_engine import AuthEngine
from banking_api.storage.ledger_storage import LedgerStorage


class AccountManager:
    def __init__(self, storage: LedgerStorage, manager: multiprocessing.managers.SyncManager) -> None:
        self._storage = storage
        self._mp_manager = manager
        self._thread_lock = threading.Lock()

        self._accounts: dict[str, dict[str, Any]] = manager.dict()  # type: ignore[assignment]
        self._account_locks: dict[str, Any] = {}
        self._auth = AuthEngine()

        self._hydrate_from_disk()

    def __getstate__(self) -> dict[str, Any]:
        state = self.__dict__.copy()
        del state["_thread_lock"]
        return state

    def __setstate__(self, state: dict[str, Any]) -> None:
        self.__dict__.update(state)
        self._thread_lock = threading.Lock()

    def register(
        self,
        vpa: str,
        holder_name: str,
        initial_balance: int = 0,
        pin: str = "1234",
    ) -> dict[str, Any]:
        vpa = vpa.strip().lower()
        if not vpa or "@" not in vpa:
            raise ValueError("VPA must be in the format name@provider")
        with self._thread_lock:
            if vpa in self._accounts:
                raise ValueError(f"VPA '{vpa}' is already registered")
            account = {
                "account_id": str(uuid.uuid4())[:8],
                "vpa": vpa,
                "holder_name": holder_name,
                "pin_hash": self._auth.hash_pin(pin),
                "balance": initial_balance,
                "created_at": time.time(),
            }
            self._accounts[vpa] = account
            self._account_locks[vpa] = self._mp_manager.Lock()
            self._persist()
            return self._safe_view(account)

    def validate_vpa(self, vpa: str) -> dict[str, Any] | None:
        vpa = vpa.strip().lower()
        with self._thread_lock:
            account = self._accounts.get(vpa)
        if account is None:
            return None
        return {"vpa": account["vpa"], "holder_name": account["holder_name"]}

    def set_pin(self, vpa: str, old_pin: str, new_pin: str) -> bool:
        vpa = vpa.strip().lower()
        with self._thread_lock:
            account = self._accounts.get(vpa)
            if account is None:
                return False
            if not self._auth.verify_pin(vpa, old_pin, account["pin_hash"]):
                return False
            account = dict(account)
            account["pin_hash"] = self._auth.hash_pin(new_pin)
            self._accounts[vpa] = account
            self._persist()
            return True

    def authenticate(self, vpa: str, pin: str) -> bool:
        vpa = vpa.strip().lower()
        with self._thread_lock:
            account = self._accounts.get(vpa)
        if account is None:
            return False
        return self._auth.verify_pin(vpa, pin, account["pin_hash"])

    def get_balance(self, vpa: str) -> int | None:
        vpa = vpa.strip().lower()
        with self._thread_lock:
            account = self._accounts.get(vpa)
        if account is None:
            return None
        return int(account["balance"])

    def debit(self, vpa: str, amount: int) -> bool:
        vpa = vpa.strip().lower()
        with self._thread_lock:
            account = self._accounts.get(vpa)
            if account is None or int(account["balance"]) < amount:
                return False
            account = dict(account)
            account["balance"] = int(account["balance"]) - amount
            self._accounts[vpa] = account
            self._persist()
            return True

    def credit(self, vpa: str, amount: int) -> bool:
        vpa = vpa.strip().lower()
        with self._thread_lock:
            account = self._accounts.get(vpa)
            if account is None:
                return False
            account = dict(account)
            account["balance"] = int(account["balance"]) + amount
            self._accounts[vpa] = account
            self._persist()
            return True

    def get_account_lock(self, vpa: str) -> Any:
        vpa = vpa.strip().lower()
        return self._account_locks.get(vpa)

    def list_accounts(self) -> list[dict[str, Any]]:
        with self._thread_lock:
            return [self._safe_view(acc) for acc in self._accounts.values()]

    def get_account(self, vpa: str) -> dict[str, Any] | None:
        vpa = vpa.strip().lower()
        with self._thread_lock:
            account = self._accounts.get(vpa)
        if account is None:
            return None
        return self._safe_view(account)

    def total_bank_reserves(self) -> int:
        with self._thread_lock:
            return sum(int(acc["balance"]) for acc in self._accounts.values())

    def snapshot_for_banker(self) -> dict[str, int]:
        with self._thread_lock:
            return {vpa: int(acc["balance"]) for vpa, acc in self._accounts.items()}

    def _safe_view(self, account: dict[str, Any]) -> dict[str, Any]:
        return {
            "account_id": account["account_id"],
            "vpa": account["vpa"],
            "holder_name": account["holder_name"],
            "balance": account["balance"],
            "created_at": account["created_at"],
        }

    def _persist(self) -> None:
        accounts_list = [dict(acc) for acc in self._accounts.values()]
        self._storage.save_accounts(accounts_list)

    def _hydrate_from_disk(self) -> None:
        try:
            accounts = self._storage.load_accounts()
            for acc in accounts:
                vpa = acc["vpa"]
                self._accounts[vpa] = acc
                self._account_locks[vpa] = self._mp_manager.Lock()
        except Exception:
            pass
