from __future__ import annotations

import multiprocessing
import os
import threading
import time
from typing import Any

from banking_api.accounts.account_manager import AccountManager
from banking_api.accounts.auth_engine import AuthEngine
from banking_api.storage.ledger_storage import LedgerStorage
from banking_api.transactions.deadlock_detector import DeadlockDetector
from banking_api.transactions.resource_allocator import ResourceAllocator
from banking_api.transactions.transaction_processor import TransactionProcessor
from banking_api.utils.bank_logger import BankLogger
from banking_api.utils.os_info import get_os_metrics


DEMO_ACCOUNTS = [
    {"vpa": "merchant@tospay", "holder_name": "TOS Ticketing", "balance": 0, "pin": "1234"},
    {"vpa": "nihar@tospay", "holder_name": "Nihar", "balance": 50000, "pin": "1234"},
    {"vpa": "sumit@tospay", "holder_name": "Sumit", "balance": 30000, "pin": "1234"},
    {"vpa": "apurva@tospay", "holder_name": "Apurva", "balance": 15000, "pin": "1234"},
    {"vpa": "adish@tospay", "holder_name": "Adish", "balance": 25000, "pin": "1234"},
    {"vpa": "mrudula@tospay", "holder_name": "Mrudula", "balance": 40000, "pin": "1234"},
]


class BankKernel:
    def __init__(self, reset_storage: bool = False) -> None:
        self._mp_manager = multiprocessing.Manager()

        self.storage = LedgerStorage()
        if reset_storage:
            self.storage.reset_for_boot()
        self.logger = BankLogger(self.storage)
        self.account_manager = AccountManager(self.storage, self._mp_manager)
        self.auth_engine = AuthEngine()
        self.resource_allocator = ResourceAllocator()
        self.deadlock_detector = DeadlockDetector()
        self.transaction_processor = TransactionProcessor(
            account_manager=self.account_manager,
            storage=self.storage,
            resource_allocator=self.resource_allocator,
            deadlock_detector=self.deadlock_detector,
        )

        self._stop_event = threading.Event()
        self._deadlock_thread = threading.Thread(
            target=self._deadlock_monitor, daemon=True, name="bank-deadlock-monitor"
        )

        self._booted = False

    def boot(self) -> None:
        if self._booted:
            return

        self.logger.start()
        self.logger.log("bank_kernel_boot", details={"pid": os.getpid()})

        if not self.account_manager.list_accounts():
            self._seed_demo_accounts()

        self.transaction_processor.start()
        self._deadlock_thread.start()

        self._booted = True
        self.logger.log("bank_kernel_ready", details={
            "accounts": len(self.account_manager.list_accounts()),
            "os_metrics": get_os_metrics(),
        })

    def shutdown(self) -> None:
        if not self._booted:
            return
        self.logger.log("bank_kernel_shutdown_start")
        self._stop_event.set()
        self.transaction_processor.shutdown()
        self._deadlock_thread.join(timeout=2)
        self.logger.log("bank_kernel_shutdown_complete")
        self.logger.shutdown()
        self._mp_manager.shutdown()
        self._booted = False

    def sys_register_account(self, vpa: str, holder_name: str, balance: int, pin: str) -> dict[str, Any]:
        self.logger.log("sys_register_account", details={"vpa": vpa, "holder": holder_name})
        return self.account_manager.register(vpa, holder_name, balance, pin)

    def sys_validate_vpa(self, vpa: str) -> dict[str, Any] | None:
        self.logger.log("sys_validate_vpa", details={"vpa": vpa})
        return self.account_manager.validate_vpa(vpa)

    def sys_set_pin(self, vpa: str, old_pin: str, new_pin: str) -> bool:
        self.logger.log("sys_set_pin", details={"vpa": vpa})
        return self.account_manager.set_pin(vpa, old_pin, new_pin)

    def sys_authenticate(self, vpa: str, pin: str) -> bool:
        result = self.account_manager.authenticate(vpa, pin)
        self.logger.log("sys_authenticate", details={"vpa": vpa, "success": result})
        return result

    def sys_get_balance(self, vpa: str) -> int | None:
        self.logger.log("sys_get_balance", details={"vpa": vpa})
        return self.account_manager.get_balance(vpa)

    def sys_pay(self, sender_vpa: str, receiver_vpa: str, amount: int, pin: str) -> dict[str, Any]:
        if not self.sys_authenticate(sender_vpa, pin):
            self.logger.log("sys_pay_auth_failed", details={"sender": sender_vpa})
            return {"status": "failed", "error": "PIN verification failed"}

        sender = self.account_manager.validate_vpa(sender_vpa)
        if sender is None:
            return {"status": "failed", "error": "Sender VPA not found"}
        receiver = self.account_manager.validate_vpa(receiver_vpa)
        if receiver is None:
            return {"status": "failed", "error": "Receiver VPA not found"}

        balance = self.account_manager.get_balance(sender_vpa)
        if balance is None or balance < amount:
            return {"status": "failed", "error": "Insufficient balance"}

        self.logger.log("sys_pay_submitted", details={
            "sender": sender_vpa,
            "receiver": receiver_vpa,
            "amount": amount,
        })

        submission = self.transaction_processor.submit_payment(sender_vpa, receiver_vpa, amount)
        txn_id = submission["txn_id"]

        result = self.transaction_processor.wait_for_completion(txn_id, timeout=10.0)
        if result is None:
            result = {"txn_id": txn_id, "status": "timeout", "error": "Transaction timed out"}

        self.logger.log("sys_pay_completed", details=result)
        return result

    def sys_get_transaction_status(self, txn_id: str) -> dict[str, Any] | None:
        return self.transaction_processor.get_transaction_status(txn_id)

    def sys_get_transaction_history(self, vpa: str) -> list[dict[str, Any]]:
        all_txns = self.storage.load_transactions()
        return [
            txn for txn in all_txns
            if txn.get("sender_vpa") == vpa or txn.get("receiver_vpa") == vpa
        ]

    def get_dashboard(self) -> dict[str, Any]:
        return {
            "os_metrics": get_os_metrics(),
            "accounts": self.account_manager.list_accounts(),
            "transactions": self.transaction_processor.snapshot(),
            "resource_allocator": self.resource_allocator.snapshot(),
            "deadlock_detector": self.deadlock_detector.get_full_snapshot(),
            "audit_log_recent": self.storage.load_audit_log()[-30:],
        }

    def get_deadlock_status(self) -> dict[str, Any]:
        """Get current deadlock detection status with visualization data."""
        has_cycle, cycle = self.deadlock_detector.detect_cycle()
        snapshot = self.deadlock_detector.get_full_snapshot()
        
        return {
            "detected": has_cycle,
            "cycle": cycle,
            "system": "banking",
            "message": f"Deadlock detected in transaction cycle: {' → '.join(cycle)}" if has_cycle else "No deadlock detected",
            "waiting_transactions": snapshot.get("waiting_for", {}),
            "held_accounts": snapshot.get("held_by", {}),
            "transaction_count": snapshot.get("transaction_count", 0),
        }

    def get_deadlock_graph(self) -> dict[str, Any]:
        """Get deadlock visualization graph data for the banking system."""
        has_cycle, cycle = self.deadlock_detector.detect_cycle()
        waiting = self.deadlock_detector._waiting_for.copy()
        held_by = self.deadlock_detector._held_by.copy()
        
        # Build process/transaction nodes
        processes = []
        resources = []
        edges = []
        
        # Add all transactions as processes
        for txn_id in set(list(waiting.keys()) + [v for v in held_by.values()]):
            processes.append({
                "id": txn_id,
                "type": "transaction",
                "system": "banking",
                "in_cycle": txn_id in cycle,
            })
        
        # Add all accounts as resources
        for account_vpa in set(list(waiting.values()) + list(held_by.keys())):
            resources.append({
                "id": account_vpa,
                "type": "account",
                "system": "banking",
            })
        
        # Add edges (waiting_for and held_by)
        for txn_id, account_vpa in waiting.items():
            edges.append({
                "from": txn_id,
                "to": account_vpa,
                "type": "request",
                "system": "banking",
            })
        
        for account_vpa, txn_id in held_by.items():
            edges.append({
                "from": account_vpa,
                "to": txn_id,
                "type": "allocation",
                "system": "banking",
            })
        
        return {
            "processes": processes,
            "resources": resources,
            "edges": edges,
            "deadlock_detected": has_cycle,
            "deadlock_cycle": cycle,
            "system": "banking",
        }

    def _deadlock_monitor(self) -> None:
        while not self._stop_event.is_set():
            time.sleep(0.5)
            try:
                has_cycle, cycle = self.deadlock_detector.detect_cycle()
                if has_cycle:
                    victim = self.deadlock_detector.select_victim()
                    if victim:
                        self.deadlock_detector.release_all(victim)
                        self.resource_allocator.release_inflight(victim)
                        self.logger.log("deadlock_recovered", details={
                            "victim_txn": victim,
                            "cycle": cycle,
                        })
            except Exception:
                pass

    def _seed_demo_accounts(self) -> None:
        for demo in DEMO_ACCOUNTS:
            try:
                self.account_manager.register(
                    vpa=demo["vpa"],
                    holder_name=demo["holder_name"],
                    initial_balance=demo["balance"],
                    pin=demo["pin"],
                )
                self.logger.log("demo_account_created", details={"vpa": demo["vpa"]})
            except ValueError:
                pass
