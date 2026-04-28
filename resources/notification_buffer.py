"""
Producer-Consumer Notification Buffer
======================================
OS Concept: Bounded Buffer Problem (Producer-Consumer)

Semaphores used:
  - _empty : counts free slots  (init = BUFFER_SIZE). Producer does acquire() before writing.
  - _full  : counts filled slots (init = 0).          Consumer does acquire() before reading.
  - _mutex : binary semaphore protecting buffer access (init = 1).

Producer (create_order) calls produce() in a background thread so it never blocks the HTTP response.
Consumer sleeps 3s per item to make blocking visible in the UI.
"""
from __future__ import annotations

import threading
import time
from typing import Any

BUFFER_SIZE = 2
CONSUMER_DELAY = 10.0  # seconds — makes producer blocking visible


class NotificationBuffer:
    def __init__(self) -> None:
        self._empty = threading.Semaphore(BUFFER_SIZE)  # free slots
        self._full  = threading.Semaphore(0)             # filled slots
        self._mutex = threading.Semaphore(1)             # mutual exclusion

        self._buffer: list[dict[str, Any]] = []
        self._consumed: list[dict[str, Any]] = []
        self._lock = threading.Lock()                    # protects status fields

        self._producer_blocked = False
        self._consumer_state   = "idle"
        self._consumer_item: str | None = None

        self._stop = threading.Event()
        self._consumer_thread = threading.Thread(
            target=self._consumer_loop, daemon=True, name="notif-consumer"
        )

    def start(self) -> None:
        self._consumer_thread.start()

    def stop(self) -> None:
        self._stop.set()
        self._full.release()  # unblock consumer if waiting

    def produce(self, order_id: str, event_title: str, seat_summary: str, amount_label: str) -> None:
        """Called in a background thread — blocks if buffer is full (shows producer blocked in UI)."""
        item = {
            "order_id":     order_id,
            "event_title":  event_title,
            "seat_summary": seat_summary,
            "amount_label": amount_label,
            "produced_at":  time.time(),
        }

        # Mark producer as potentially blocking
        with self._lock:
            self._producer_blocked = True

        self._empty.acquire()        # P(empty) — BLOCKS if buffer full

        with self._lock:
            self._producer_blocked = False

        self._mutex.acquire()        # P(mutex)
        self._buffer.append(item)
        self._mutex.release()        # V(mutex)

        self._full.release()         # V(full) — wake consumer

    def produce_async(self, **kwargs: Any) -> None:
        """Fire-and-forget produce — runs in background thread so HTTP response is not blocked."""
        t = threading.Thread(target=self.produce, kwargs=kwargs, daemon=True)
        t.start()

    def snapshot(self) -> dict[str, Any]:
        self._mutex.acquire()        # P(mutex)
        buf = list(self._buffer)
        self._mutex.release()        # V(mutex)

        with self._lock:
            blocked  = self._producer_blocked
            c_state  = self._consumer_state
            c_item   = self._consumer_item
            consumed = list(self._consumed[-5:])

        return {
            "buffer_size":      BUFFER_SIZE,
            "buffer":           buf,
            "consumed":         consumed,
            "producer_blocked": blocked,
            "consumer_state":   c_state,
            "consumer_item":    c_item,
            "empty_slots":      BUFFER_SIZE - len(buf),
            "full_slots":       len(buf),
        }

    def _consumer_loop(self) -> None:
        while not self._stop.is_set():
            with self._lock:
                self._consumer_state = "idle"
                self._consumer_item  = None

            self._full.acquire()     # P(full) — BLOCKS if buffer empty
            if self._stop.is_set():
                break

            self._mutex.acquire()    # P(mutex)
            if not self._buffer:
                self._mutex.release()
                continue
            item = self._buffer.pop(0)
            self._mutex.release()    # V(mutex)

            self._empty.release()    # V(empty) — free slot for producer

            # Slow consumer — makes blocking visible
            with self._lock:
                self._consumer_state = "consuming"
                self._consumer_item  = item["order_id"]

            time.sleep(CONSUMER_DELAY)

            with self._lock:
                self._consumed.append({**item, "consumed_at": time.time()})
                self._consumer_state = "idle"
                self._consumer_item  = None
