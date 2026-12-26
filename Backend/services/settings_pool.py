"""Share one short-transaction connection across maintenance polls."""
from contextlib import closing
import threading

_pool = None
_lock = threading.Lock()


def checkout(url, connect):
    global _pool
    if not url:
        return closing(connect())
    from psycopg_pool import ConnectionPool
    with _lock:
        if _pool is None:
            _pool = ConnectionPool(url, min_size=0, max_size=2, max_idle=90, timeout=8,
                                   kwargs={"connect_timeout": 5, "prepare_threshold": None},
                                   open=True)
        return _pool.connection()


def shutdown():
    global _pool
    with _lock:
        if _pool is not None:
            _pool.close()
            _pool = None
