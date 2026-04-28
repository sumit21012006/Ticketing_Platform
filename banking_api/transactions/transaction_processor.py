from __future__ import annotations

import multiprocessing
import os
import threading
import time
import uuid
from typing import Any

from banking_api.accounts.account_manager import AccountManager
from banking_api.storage.ledger_storage import LedgerStorage
from banking_api.transactions.deadlock_detector import DeadlockDetector
from banking_api.transactions.resource_allocator import ResourceAllocator


MAX_CONCURRENT_TXN = 12


def _transaction_worker(
    txn_id: str,
    sender_vpa: str,
    receiver_vpa: str,
    amount: int,
    shared_accounts: dict,
    account_locks: dict,
    transactions_file: str,
    result_queue: multiprocessing.Queue,  # type: ignore[type-arg]
) -> None:
    worker_pid = os.getpid()
    parent_pid = os.getppid()
    start_time = time.time()

    result: dict[str, Any] = {
        "txn_id": txn_id,
        "worker_pid": worker_pid,
        "parent_pid": parent_pid,
        "sender_vpa": sender_vpa,
        "receiver_vpa": receiver_vpa,
        "amount": amount,
        "status": "pending",
        "started_at": start_time,
    }

    try:
        sender_lock = account_locks.get(sender_vpa)
        if sender_lock is None:
            result["status"] = "failed"
            result["error"] = "Sender account not found"
            result_queue.put(result)
            return

        sender_lock.acquire()
        try:
            account = shared_accounts.get(sender_vpa)
            if account is None or int(account["balance"]) < amount:
                result["status"] = "failed"
                result["error"] = "Insufficient balance"
                result_queue.put(result)
                return

            account = dict(account)
            account["balance"] = int(account["balance"]) - amount
            shared_accounts[sender_vpa] = account
        finally:
            sender_lock.release()

        receiver_lock = account_locks.get(receiver_vpa)
        if receiver_lock is None:
            sender_lock.acquire()
            try:
                acc = dict(shared_accounts[sender_vpa])
                acc["balance"] = int(acc["balance"]) + amount
                shared_accounts[sender_vpa] = acc
            finally:
                sender_lock.release()
            result["status"] = "failed"
            result["error"] = "Receiver account not found"
            result_queue.put(result)
            return

        receiver_lock.acquire()
        try:
            acc = dict(shared_accounts[receiver_vpa])
            acc["balance"] = int(acc["balance"]) + amount
            shared_accounts[receiver_vpa] = acc
        finally:
            receiver_lock.release()

        txn_record = {
            "txn_id": txn_id,
            "sender_vpa": sender_vpa,
            "receiver_vpa": receiver_vpa,
            "amount": amount,
            "status": "completed",
            "worker_pid": worker_pid,
            "parent_pid": parent_pid,
            "timestamp": time.time(),
            "latency_ms": round((time.time() - start_time) * 1000, 2),
        }
        import json as _json
        from pathlib import Path as _Path
        txn_path = _Path(transactions_file)
        try:
            import msvcrt
            with open(txn_path, "r+", encoding="utf-8") as f:
                msvcrt.locking(f.fileno(), msvcrt.LK_NBLCK, 1)
                try:
                    data = _json.load(f)
                    data.append(txn_record)
                    f.seek(0)
                    f.truncate()
                    _json.dump(data, f, indent=2)
                finally:
                    f.seek(0)
                    msvcrt.locking(f.fileno(), msvcrt.LK_UNLCK, 1)
        except Exception:
            pass

        result["status"] = "completed"
        result["transaction_id"] = txn_id
        result["latency_ms"] = txn_record["latency_ms"]
        result["completed_at"] = time.time()

    except Exception as exc:
        result["status"] = "failed"
        result["error"] = str(exc)

    result_queue.put(result)


class TransactionProcessor:
    def __init__(
        self,
        account_manager: AccountManager,
        storage: LedgerStorage,
        resource_allocator: ResourceAllocator,
        deadlock_detector: DeadlockDetector,
    ) -> None:
        self._account_manager = account_manager
        self._storage = storage
        self._resource_allocator = resource_allocator
        self._deadlock_detector = deadlock_detector

        self._semaphore = multiprocessing.Semaphore(MAX_CONCURRENT_TXN)

        self._request_queue: multiprocessing.Queue[dict[str, Any]] = multiprocessing.Queue()
        self._result_queue: multiprocessing.Queue[dict[str, Any]] = multiprocessing.Queue()

        self._lock = threading.Lock()
        self._active_processes: dict[str, dict[str, Any]] = {}
        self._completed_results: dict[str, dict[str, Any]] = {}
        self._txn_sequence = 0

        self._stop_event = threading.Event()
        self._scheduler_thread = threading.Thread(
            target=self._scheduler_loop, daemon=True, name="bank-txn-scheduler"
        )
        self._reaper_thread = threading.Thread(
            target=self._reaper_loop, daemon=True, name="bank-txn-reaper"
        )
        self._result_thread = threading.Thread(
            target=self._result_collector, daemon=True, name="bank-txn-results"
        )

    def start(self) -> None:
        self._scheduler_thread.start()
        self._reaper_thread.start()
        self._result_thread.start()

    def shutdown(self) -> None:
        self._stop_event.set()
        self._request_queue.put({"type": "shutdown"})
        self._scheduler_thread.join(timeout=3)
        self._reaper_thread.join(timeout=3)
        self._result_thread.join(timeout=3)

    def submit_payment(
        self,
        sender_vpa: str,
        receiver_vpa: str,
        amount: int,
    ) -> dict[str, Any]:
        with self._lock:
            self._txn_sequence += 1
            txn_id = f"TXN-{self._txn_sequence:06d}-{uuid.uuid4().hex[:6].upper()}"

        request = {
            "type": "payment",
            "txn_id": txn_id,
            "sender_vpa": sender_vpa,
            "receiver_vpa": receiver_vpa,
            "amount": amount,
            "submitted_at": time.time(),
        }

        self._resource_allocator.register_inflight(txn_id, amount)

        self._request_queue.put(request)

        with self._lock:
            self._active_processes[txn_id] = {
                "txn_id": txn_id,
                "status": "queued",
                "sender_vpa": sender_vpa,
                "receiver_vpa": receiver_vpa,
                "amount": amount,
                "submitted_at": request["submitted_at"],
                "worker_pid": None,
                "process": None,
            }

        return {"txn_id": txn_id, "status": "queued", "message": "Transaction queued for processing"}

    def get_transaction_status(self, txn_id: str) -> dict[str, Any] | None:
        with self._lock:
            result = self._completed_results.get(txn_id)
            if result:
                return result
            active = self._active_processes.get(txn_id)
            if active:
                return {
                    "txn_id": txn_id,
                    "status": active["status"],
                    "sender_vpa": active["sender_vpa"],
                    "receiver_vpa": active["receiver_vpa"],
                    "amount": active["amount"],
                    "worker_pid": active.get("worker_pid"),
                }
        return None

    def wait_for_completion(self, txn_id: str, timeout: float = 10.0) -> dict[str, Any] | None:
        deadline = time.time() + timeout
        while time.time() < deadline:
            with self._lock:
                result = self._completed_results.get(txn_id)
                if result:
                    return result
            time.sleep(0.05)
        return self.get_transaction_status(txn_id)

    def _scheduler_loop(self) -> None:
        while not self._stop_event.is_set():
            try:
                request = self._request_queue.get(timeout=0.3)
            except Exception:
                continue

            if request.get("type") == "shutdown":
                break

            txn_id = request["txn_id"]

            try:
                acquired = self._semaphore.acquire(timeout=30.0)
                if not acquired:
                    with self._lock:
                        if txn_id in self._active_processes:
                            self._active_processes[txn_id]["status"] = "rejected"
                        self._completed_results[txn_id] = {
                            "txn_id": txn_id,
                            "status": "failed",
                            "error": "Transaction queue full -- try again later",
                        }
                    self._resource_allocator.release_inflight(txn_id)
                    continue
#bankers algorithm check before starting transaction to ensure we don't put the system in an unsafe state
                bank_available = self._account_manager.get_balance(request["sender_vpa"]) or 0
                if not self._resource_allocator.is_safe_state(bank_available, request["amount"]):
                    self._semaphore.release()
                    with self._lock:
                        self._completed_results[txn_id] = {
                            "txn_id": txn_id,
                            "status": "failed",
                            "error": "Transaction denied -- bank in unsafe state (Banker's Algorithm)",
                        }
                        self._active_processes.pop(txn_id, None)
                    self._resource_allocator.release_inflight(txn_id)
                    continue

                self._deadlock_detector.add_wait(txn_id, request["sender_vpa"], request["amount"])

                proc = multiprocessing.Process(
                    target=_transaction_worker,
                    args=(
                        txn_id,
                        request["sender_vpa"],
                        request["receiver_vpa"],
                        request["amount"],
                        self._account_manager._accounts,
                        self._account_manager._account_locks,
                        str(self._storage.transactions_file),
                        self._result_queue,
                    ),
                    name=f"bank-txn-{txn_id}",
                )
                proc.start()

                with self._lock:
                    if txn_id in self._active_processes:
                        self._active_processes[txn_id]["status"] = "processing"
                        self._active_processes[txn_id]["worker_pid"] = proc.pid
                        self._active_processes[txn_id]["process"] = proc

                self._deadlock_detector.add_hold(txn_id, request["sender_vpa"])

            except Exception as exc:
                import traceback
                traceback.print_exc()
                with self._lock:
                    self._completed_results[txn_id] = {
                        "txn_id": txn_id,
                        "status": "failed",
                        "error": f"Scheduler error: {exc}",
                    }
                    self._active_processes.pop(txn_id, None)
                self._resource_allocator.release_inflight(txn_id)
                self._deadlock_detector.release_all(txn_id)

    def _result_collector(self) -> None:
        while not self._stop_event.is_set():
            try:
                result = self._result_queue.get(timeout=0.3)
            except Exception:
                continue

            txn_id = result["txn_id"]
            with self._lock:
                self._completed_results[txn_id] = result
                self._active_processes.pop(txn_id, None)

            self._resource_allocator.release_inflight(txn_id)
            self._deadlock_detector.release_all(txn_id)

    def _reaper_loop(self) -> None:
        while not self._stop_event.is_set():
            time.sleep(0.2)
            with self._lock:
                finished = []
                for txn_id, info in self._active_processes.items():
                    proc = info.get("process")
                    if proc and not proc.is_alive():
                        finished.append((txn_id, proc))

            for txn_id, proc in finished:
                proc.join(timeout=1)
                self._semaphore.release()
                with self._lock:
                    if txn_id in self._active_processes:
                        self._active_processes.pop(txn_id, None)

    def snapshot(self) -> dict[str, Any]:
        with self._lock:
            active = []
            for txn_id, info in self._active_processes.items():
                active.append({
                    "txn_id": txn_id,
                    "status": info["status"],
                    "sender_vpa": info["sender_vpa"],
                    "receiver_vpa": info["receiver_vpa"],
                    "amount": info["amount"],
                    "worker_pid": info.get("worker_pid"),
                })
            recent_completed = list(self._completed_results.values())[-20:]

        return {
            "active_transactions": active,
            "completed_recent": recent_completed,
            "semaphore_max": MAX_CONCURRENT_TXN,
        }
