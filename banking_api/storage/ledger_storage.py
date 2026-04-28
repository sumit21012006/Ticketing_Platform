from __future__ import annotations

import json
import msvcrt
import threading
import time
from pathlib import Path
from typing import Any


class LedgerStorage:
    def __init__(self, base_dir: str | None = None) -> None:
        self._lock = threading.Lock()
        self.base_path = (
            Path(base_dir) if base_dir
            else Path(__file__).resolve().parents[1] / "data"
        )
        self.base_path.mkdir(parents=True, exist_ok=True)

        self.accounts_file = self.base_path / "accounts.json"
        self.transactions_file = self.base_path / "transactions.json"
        self.audit_log_file = self.base_path / "audit_log.json"
        self._ensure_files()

    def __getstate__(self) -> dict[str, Any]:
        state = self.__dict__.copy()
        del state["_lock"]
        return state

    def __setstate__(self, state: dict[str, Any]) -> None:
        self.__dict__.update(state)
        self._lock = threading.Lock()

    def _ensure_files(self) -> None:
        if not self.accounts_file.exists():
            self._write_json(self.accounts_file, [])
        if not self.transactions_file.exists():
            self._write_json(self.transactions_file, [])
        if not self.audit_log_file.exists():
            self._write_json(self.audit_log_file, [])

    def _read_json(self, path: Path) -> Any:
        with open(path, "r", encoding="utf-8") as handle:
            msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
            try:
                data = json.load(handle)
            finally:
                handle.seek(0)
                msvcrt.locking(handle.fileno(), msvcrt.LK_UNLCK, 1)
        return data

    def _write_json(self, path: Path, payload: Any) -> None:
        with open(path, "w", encoding="utf-8") as handle:
            msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
            try:
                json.dump(payload, handle, indent=2)
            finally:
                handle.seek(0)
                msvcrt.locking(handle.fileno(), msvcrt.LK_UNLCK, 1)

    def load_accounts(self) -> list[dict[str, Any]]:
        with self._lock:
            return self._read_json(self.accounts_file)

    def save_accounts(self, accounts: list[dict[str, Any]]) -> None:
        with self._lock:
            self._write_json(self.accounts_file, accounts)

    def load_transactions(self) -> list[dict[str, Any]]:
        with self._lock:
            return self._read_json(self.transactions_file)

    def append_transaction(self, txn: dict[str, Any]) -> None:
        with self._lock:
            data = self._read_json(self.transactions_file)
            data.append(txn)
            self._write_json(self.transactions_file, data)

    def load_audit_log(self) -> list[dict[str, Any]]:
        with self._lock:
            return self._read_json(self.audit_log_file)

    def append_audit_log(self, entry: dict[str, Any]) -> None:
        with self._lock:
            data = self._read_json(self.audit_log_file)
            data.append(entry)
            self._write_json(self.audit_log_file, data)

    def reset_for_boot(self) -> None:
        with self._lock:
            self._write_json(self.accounts_file, [])
            self._write_json(self.transactions_file, [])
            self._write_json(self.audit_log_file, [])
