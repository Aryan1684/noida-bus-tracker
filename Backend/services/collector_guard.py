"""Single-session PostgreSQL collector guard for split processing deployments.

Use a direct/session-mode connection to the shared ML database. A lost lease
terminates the process rather than attempting a second writer automatically.
This is a best-effort guard, not distributed write fencing.
"""
import os
import threading

COLLECTOR_LOCK = 138244606
_HEARTBEAT_SECONDS = 5
_guard = None


class LeaseBusy(RuntimeError):
    pass


class CollectorGuard:
    def __init__(self, connection, lock_id=COLLECTOR_LOCK):
        self.lock_id = lock_id
        self.connection = connection
        self.pid = None
        self.thread = None

    def acquire(self):
        with self.connection.cursor() as cur:
            cur.execute("SELECT pg_backend_pid(), pg_try_advisory_lock(%s)", (self.lock_id,))
            self.pid, acquired = cur.fetchone()
        if not acquired:
            raise LeaseBusy("Another worker holds this ML database lease")

    def check(self):
        # Validate that the same session still owns this exact session lock.
        with self.connection.cursor() as cur:
            cur.execute("""SELECT pg_backend_pid(), EXISTS (
                SELECT 1 FROM pg_locks WHERE locktype = 'advisory'
                AND pid = pg_backend_pid() AND classid = 0 AND objid = %s
                AND objsubid = 1 AND granted AND mode = 'ExclusiveLock')""", (self.lock_id,))
            pid, held = cur.fetchone()
        if pid != self.pid or not held:
            raise RuntimeError("Collector lease was lost")

    def _watch(self):
        while True:
            try:
                self.check()
            except Exception:
                print("Collector database lease unavailable; terminating processing process", flush=True)
                os._exit(1)
            threading.Event().wait(_HEARTBEAT_SECONDS)

    def start(self):
        self.thread = threading.Thread(target=self._watch, name="collector-lease", daemon=True)
        self.thread.start()


def start_collector_guard(database_url, *, lock_id=COLLECTOR_LOCK):
    global _guard
    if _guard is not None:
        raise RuntimeError("Collector guard already started in this process")
    if not database_url:
        raise RuntimeError("Collector guard requires PostgreSQL")
    import psycopg
    connection = psycopg.connect(database_url, autocommit=True, connect_timeout=5,
                                 options="-c statement_timeout=4000",
                                 keepalives=1, keepalives_idle=5, keepalives_interval=3,
                                 keepalives_count=2, tcp_user_timeout=10000)
    guard = CollectorGuard(connection, lock_id)
    try:
        guard.acquire()
        guard.check()
        guard.start()
    except Exception:
        connection.close()
        raise
    # Hold the session until process exit, including during shutdown, because
    # existing collector threads can still be finishing a database operation.
    _guard = guard
    return guard


class CollectorElection:
    """Wait off the HTTP event loop. Only the lock owner may start polling."""

    def __init__(self):
        self.ready = threading.Event()
        self.stopped = threading.Event()
        self.lock = threading.Lock()

    def start(self, database_url, activate):
        if not database_url:
            raise RuntimeError("Election requires a PostgreSQL session")
        threading.Thread(target=self.run, args=(database_url, activate),
                         name="collector-election", daemon=True).start()

    def run(self, database_url, activate):
        while not self.stopped.is_set():
            try:
                start_collector_guard(database_url)
            except LeaseBusy:
                self.stopped.wait(10)
                continue
            except Exception as exc:
                print("GPS lease check failed:", type(exc).__name__, flush=True)
                self.stopped.wait(30)
                continue
            with self.lock:
                if self.stopped.is_set():
                    return
                try:
                    activate()
                except Exception as exc:
                    print("GPS startup failed:", type(exc).__name__, flush=True)
                    os._exit(1)
                self.ready.set()
                print("GPS collector elected", flush=True)
                return

    def stop(self):
        with self.lock:
            self.stopped.set()
            self.ready.clear()
