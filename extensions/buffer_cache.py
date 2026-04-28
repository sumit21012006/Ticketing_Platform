from __future__ import annotations

import time
from collections import OrderedDict
from threading import Lock
from typing import Any, Callable


class BufferCache:
    """Tiny LRU buffer cache to demonstrate cache hits, misses, and eviction."""

    def __init__(self, capacity: int = 3) -> None:
        self.capacity = max(capacity, 1)
        self._lock = Lock()
        self._cache: OrderedDict[str, dict[str, Any]] = OrderedDict()
        self._hits = 0
        self._misses = 0
        self._evictions = 0

    def read(self, key: str, loader: Callable[[], Any]) -> Any:
        with self._lock:
            if key in self._cache:
                self._hits += 1
                value = self._cache.pop(key)
                value["last_access"] = time.time()
                self._cache[key] = value
                return value["data"]

        loaded = loader()
        with self._lock:
            self._misses += 1
            if key in self._cache:
                cached = self._cache.pop(key)
                cached["last_access"] = time.time()
                self._cache[key] = cached
                return cached["data"]
            if len(self._cache) >= self.capacity:
                self._cache.popitem(last=False)
                self._evictions += 1
            self._cache[key] = {"data": loaded, "last_access": time.time()}
            return loaded

    def snapshot(self) -> dict[str, Any]:
        with self._lock:
            return {
                "capacity": self.capacity,
                "hits": self._hits,
                "misses": self._misses,
                "evictions": self._evictions,
                "keys": list(self._cache.keys()),
            }
