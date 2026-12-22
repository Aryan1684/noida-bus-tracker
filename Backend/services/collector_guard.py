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
    """An existing collector still owns the advisory lock."""


class CollectorGuard:
    def __init__(self, connection):
        self.connection = connection
        self.pid = None
        self.thread = None

    def acquire(self):
        with self.connection.cursor() as cur:
            cur.execute("SELECT pg_backend_pid(), pg_try_advisory_lock(%s)", (COLLECTOR_LOCK,))
            self.pid, acquired = cur.fetchone()
        if not acquired:
            raise LeaseBusy("Another guarded GPS collector holds the ML database lease")

    def check(self):
        # Validate that the same session still owns this exact session lock.
        with self.connection.cursor() as cur:
            cur.execute("""SELECT pg_backend_pid(), EXISTS (
                SELECT 1 FROM pg_locks WHERE locktype = 'advisory'
                AND pid = pg_backend_pid() AND classid = 0 AND objid = %s
                AND objsubid = 1 AND granted AND mode = 'ExclusiveLock')""", (COLLECTOR_LOCK,))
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


def start_collector_guard(database_url):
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
    guard = CollectorGuard(connection)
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


class CollectorHandoff:
    """Allow HTTP startup during rolling overlap without concurrent writers."""

    def __init__(self):
        self.stopping = threading.Event()
        self.mutex = threading.Lock()

    def start(self, database_url, activate):
        try:
            start_collector_guard(database_url)
        except LeaseBusy:
            print("Waiting for previous GPS collector to release lease", flush=True)
            threading.Thread(target=self._wait, args=(database_url, activate),
                             name="gps-handoff", daemon=True).start()
        else:
            activate()

    def _wait(self, database_url, activate):
        # Allow time for the platform to shift traffic and drain the old process.
        # Keep /api/health degraded until the collector publishes a fresh snapshot.
        try:
            for _ in range(90):
                if self.stopping.wait(2):
                    return
                try:
                    start_collector_guard(database_url)
                except LeaseBusy:
                    continue
                with self.mutex:
                    if not self.stopping.is_set():
                        activate()
                        print("GPS collector lease acquired after handoff", flush=True)
                return
            raise LeaseBusy("Timed out waiting for collector handoff")
        except Exception as exc:
            print(f"GPS handoff failed: {type(exc).__name__}", flush=True)
            os._exit(1)

    def stop(self, deactivate):
        with self.mutex:
            self.stopping.set()
            deactivate()
