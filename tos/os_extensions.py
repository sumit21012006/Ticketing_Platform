from __future__ import annotations

import time

from extensions.buffer_cache import BufferCache
from extensions.ipc import Message, Mailbox
from extensions.timers import TimerInterruptController


def run_extensions_demo() -> dict[str, object]:
    """Standalone demo for additive OS concepts not wired into the main UI."""

    mailbox = Mailbox()
    mailbox.send(Message(sender_pid=11, receiver_pid=24, topic="seat_status", payload={"seat": "A7", "status": "processing"}))
    mailbox.send(Message(sender_pid=24, receiver_pid=11, topic="seat_ack", payload={"accepted": True}))

    buffer_cache = BufferCache(capacity=2)
    buffer_cache.read("bookings.json", lambda: [{"order_id": "BMS-0001"}])
    buffer_cache.read("seats.json", lambda: {"VIP": 12, "Gold": 24})
    buffer_cache.read("bookings.json", lambda: [{"order_id": "BMS-0001"}])
    buffer_cache.read("logs.json", lambda: ["system_boot"])

    timer = TimerInterruptController(tick_seconds=0.001)
    timer.start()
    timer.register_process(11)
    timer.register_process(24)
    time.sleep(0.006)
    timer.stop()

    return {
        "ipc_demo": {
            "receiver_24_messages": [message.as_dict() for message in mailbox.receive(24)],
            "receiver_11_messages": [message.as_dict() for message in mailbox.receive(11)],
            "stats": mailbox.stats(),
        },
        "buffer_cache_demo": buffer_cache.snapshot(),
        "timer_demo": timer.snapshot(),
    }


if __name__ == "__main__":
    print(run_extensions_demo())
