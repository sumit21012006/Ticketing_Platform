from __future__ import annotations

import time
from collections import defaultdict, deque
from dataclasses import dataclass, field
from threading import Lock
from typing import Any


@dataclass(slots=True)
class Message:
    sender_pid: int
    receiver_pid: int
    topic: str
    payload: dict[str, Any]
    created_at: float = field(default_factory=time.time)

    def as_dict(self) -> dict[str, Any]:
        return {
            "sender_pid": self.sender_pid,
            "receiver_pid": self.receiver_pid,
            "topic": self.topic,
            "payload": dict(self.payload),
            "created_at": self.created_at,
        }


class Mailbox:
    """Simple IPC mailbox to demonstrate message passing between processes."""

    def __init__(self) -> None:
        self._lock = Lock()
        self._queues: dict[int, deque[Message]] = defaultdict(deque)
        self._sent_count = 0
        self._received_count = 0

    def send(self, message: Message) -> None:
        with self._lock:
            self._queues[message.receiver_pid].append(message)
            self._sent_count += 1

    def receive(self, pid: int, limit: int | None = None) -> list[Message]:
        with self._lock:
            queue = self._queues[pid]
            items: list[Message] = []
            while queue and (limit is None or len(items) < limit):
                items.append(queue.popleft())
            self._received_count += len(items)
            return items

    def peek(self, pid: int) -> list[dict[str, Any]]:
        with self._lock:
            return [message.as_dict() for message in self._queues[pid]]

    def stats(self) -> dict[str, Any]:
        with self._lock:
            return {
                "sent_count": self._sent_count,
                "received_count": self._received_count,
                "pending_by_pid": {pid: len(queue) for pid, queue in self._queues.items()},
            }
