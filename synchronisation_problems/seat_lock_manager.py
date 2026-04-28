"""
Reader-Writer Lock for Seat Selection
======================================
OS Concept: Reader-Writer Problem
- READERS  = any number of users can simultaneously READ the seat map (view availability)
- WRITERS  = only ONE user can WRITE (lock a seat for selection) at a time per seat

Each seat gets an independent write-lock with a 60-second TTL.
Multiple users reading the seat map concurrently is always allowed.
"""
from __future__ import annotations

import threading
import time


class SeatLockManager:
    LOCK_TTL = 60  # seconds a seat stays locked for a user

    def __init__(self) -> None:
        # Reader-Writer state
        self._read_count = 0
        self._read_mutex = threading.Lock()   # protects _read_count
        self._write_lock = threading.Lock()   # exclusive: blocks writes while readers active

        # Per-seat write locks: seat_id -> {session_id, locked_at}
        self._seat_locks: dict[str, dict] = {}
        self._seats_mutex = threading.Lock()  # protects _seat_locks dict

    # ── READ access (seat map view) ───────────────────────────────────────────
    def begin_read(self) -> None:
        """Called when a user starts reading the seat map."""
        with self._read_mutex:
            self._read_count += 1
            if self._read_count == 1:
                self._write_lock.acquire()  # first reader blocks any writer

    def end_read(self) -> None:
        """Called when a user finishes reading the seat map."""
        with self._read_mutex:
            self._read_count -= 1
            if self._read_count == 0:
                self._write_lock.release()  # last reader unblocks writers

    # ── WRITE access (seat selection lock) ───────────────────────────────────
    def try_lock_seat(self, seat_id: str, session_id: str) -> dict:
        """
        Try to acquire a write-lock on a seat for a specific user session.
        Returns: {granted, session_id, remaining_seconds, seat_id}
        """
        self._expire_stale_locks()
        with self._seats_mutex:
            existing = self._seat_locks.get(seat_id)
            if existing:
                # Same session re-locking their own seat — refresh TTL
                if existing["session_id"] == session_id:
                    existing["locked_at"] = time.time()
                    return {"granted": True, "seat_id": seat_id, "session_id": session_id, "remaining_seconds": self.LOCK_TTL}
                # Another user holds this lock
                elapsed = time.time() - existing["locked_at"]
                remaining = max(0, self.LOCK_TTL - elapsed)
                return {"granted": False, "seat_id": seat_id, "session_id": existing["session_id"], "remaining_seconds": round(remaining)}

            # No existing lock — acquire it (write operation)
            self._seat_locks[seat_id] = {"session_id": session_id, "locked_at": time.time()}
            return {"granted": True, "seat_id": seat_id, "session_id": session_id, "remaining_seconds": self.LOCK_TTL}

    def unlock_seat(self, seat_id: str, session_id: str) -> bool:
        """Release a seat lock. Only the owner session can release it."""
        with self._seats_mutex:
            existing = self._seat_locks.get(seat_id)
            if existing and existing["session_id"] == session_id:
                del self._seat_locks[seat_id]
                return True
            return False

    def get_lock_state(self, seat_id: str) -> dict | None:
        """Return current lock info for a seat, or None if unlocked."""
        self._expire_stale_locks()
        with self._seats_mutex:
            existing = self._seat_locks.get(seat_id)
            if not existing:
                return None
            elapsed = time.time() - existing["locked_at"]
            remaining = max(0, self.LOCK_TTL - elapsed)
            return {"seat_id": seat_id, "session_id": existing["session_id"], "remaining_seconds": round(remaining)}

    def snapshot(self) -> dict:
        """Return all active locks — used by dashboard API."""
        self._expire_stale_locks()
        with self._seats_mutex:
            now = time.time()
            return {
                seat_id: {
                    "session_id": info["session_id"],
                    "remaining_seconds": round(max(0, self.LOCK_TTL - (now - info["locked_at"]))),
                }
                for seat_id, info in self._seat_locks.items()
            }

    def _expire_stale_locks(self) -> None:
        """Remove locks whose TTL has expired."""
        now = time.time()
        with self._seats_mutex:
            expired = [sid for sid, info in self._seat_locks.items() if now - info["locked_at"] >= self.LOCK_TTL]
            for sid in expired:
                del self._seat_locks[sid]
