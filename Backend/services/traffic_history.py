"""Durable operational traffic aggregates, separate from visitor analytics.

One hourly row per process; absolute UPSERTs make retries safe after an
ambiguous commit. No database work on the request admission path.
"""
import threading
import time
import uuid

from services.database_config import CONFIG
from services.table_security import secure_tracker_table
from services.traffic_control import traffic_gate, fleet_cache

OFFSET = 19800  # IST, no daylight saving
INTERVAL = 30
COUNTERS = ("accepted", "rejected", "hits", "misses")
GROUPS = ("fleet", "analytics", "geocoding", "version", "submission")

def hour_start(now):
    return (int(now) + OFFSET) // 3600 * 3600 - OFFSET

def day_start(now):
    return (int(now) + OFFSET) // 86400 * 86400 - OFFSET

class TrafficAccumulator:
    def __init__(self, started=None, run_id=None):
        self.started = time.time() if started is None else started
        self.run_id = run_id or uuid.uuid4().hex
        self.previous = {g: {"accepted": 0, "rejected": 0} for g in GROUPS}
        self.cache = {"hits": 0, "misses": 0}
        self.rows = {}

    def sample(self, groups, cache, peak, now):
        # Interval totals are attributed to the sampling hour (max 30s
        # boundary ambiguity in normal operation).
        bucket = hour_start(now)
        row = self.rows.setdefault(bucket, {
            **dict.fromkeys(COUNTERS, 0),
            "groups": {g: {"accepted": 0, "rejected": 0} for g in GROUPS},
            "peak_fleet": 0, "peak_inflight": 0, "updated_at": now,
        })
        for group in GROUPS:
            for field in ("accepted", "rejected"):
                current = int(groups.get(group, {}).get(field, 0))
                delta = max(0, current - self.previous[group][field])
                row["groups"][group][field] += delta
                row[field] += delta
                self.previous[group][field] = current
        for field in ("hits", "misses"):
            current = int(cache.get(field, 0))
            row[field] += max(0, current - self.cache[field])
            self.cache[field] = current
        row["peak_fleet"] = max(row["peak_fleet"], peak.get("fleet", 0))
        row["peak_inflight"] = max(row["peak_inflight"], peak.get("total", 0))
        row["updated_at"] = now

    def persisted(self, now):
        # Keep current bucket absolute totals until rollover. Remove prior
        # buckets only after successful commit. A backward wall-clock jump
        # must not overwrite a previous bucket; normal monotonic clock use
        # is assumed for the service lifetime.
        self.rows = {k: v for k, v in self.rows.items() if k >= hour_start(now)}

def connect(url):
    import psycopg
    return psycopg.connect(url, connect_timeout=4, options="-c statement_timeout=5000 -c lock_timeout=2000")

def ensure_schema(conn):
    with conn.cursor() as cur:
        cur.execute("SELECT pg_advisory_xact_lock(79302641)")
        cur.execute("""
            CREATE TABLE IF NOT EXISTS public.tracker_traffic_hourly (
              run_id TEXT NOT NULL, bucket BIGINT NOT NULL,
              started_at DOUBLE PRECISION NOT NULL, updated_at DOUBLE PRECISION NOT NULL,
              accepted BIGINT NOT NULL, rejected BIGINT NOT NULL,
              hits BIGINT NOT NULL, misses BIGINT NOT NULL,
              peak_fleet INTEGER NOT NULL, peak_inflight INTEGER NOT NULL,
              groups JSONB NOT NULL,
              PRIMARY KEY (run_id,bucket)
            )
        """)
        cur.execute("CREATE INDEX IF NOT EXISTS tracker_traffic_hourly_bucket_idx ON public.tracker_traffic_hourly(bucket)")
        secure_tracker_table(cur, "tracker_traffic_hourly")
    conn.commit()

def write_rows(conn, accumulator):
    from psycopg.types.json import Jsonb
    values = [(accumulator.run_id, bucket, accumulator.started, row["updated_at"],
               row["accepted"],row["rejected"],row["hits"],row["misses"],
               row["peak_fleet"],row["peak_inflight"],Jsonb(row["groups"]))
              for bucket, row in sorted(accumulator.rows.items())]
    with conn.cursor() as cur:
        cur.executemany("""
          INSERT INTO public.tracker_traffic_hourly
          (run_id,bucket,started_at,updated_at,accepted,rejected,hits,misses,peak_fleet,peak_inflight,groups)
          VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
          ON CONFLICT (run_id,bucket) DO UPDATE SET
            updated_at=EXCLUDED.updated_at, accepted=EXCLUDED.accepted,
            rejected=EXCLUDED.rejected,hits=EXCLUDED.hits,misses=EXCLUDED.misses,
            peak_fleet=EXCLUDED.peak_fleet,peak_inflight=EXCLUDED.peak_inflight,groups=EXCLUDED.groups
          WHERE tracker_traffic_hourly.updated_at <= EXCLUDED.updated_at
        """, values)
    conn.commit()

_AGG = "COALESCE(SUM(accepted),0),COALESCE(SUM(rejected),0),COALESCE(SUM(hits),0),COALESCE(SUM(misses),0),COALESCE(MAX(peak_fleet),0),COALESCE(MAX(peak_inflight),0)"
_FIELDS = (*COUNTERS,"peak_fleet","peak_inflight")
def counts(row):
    return dict(zip(_FIELDS, map(int,row)))

def read_history(conn, now):
    today = day_start(now)
    hour = hour_start(now)
    with conn.cursor() as cur:
        cur.execute("SELECT " + _AGG + ",MIN(started_at),MAX(updated_at) FROM public.tracker_traffic_hourly")
        alltime = cur.fetchone()
        cur.execute("SELECT " + _AGG + " FROM public.tracker_traffic_hourly WHERE bucket >= %s", (today,))
        daily_total = counts(cur.fetchone())
        cur.execute("SELECT bucket," + _AGG + " FROM public.tracker_traffic_hourly WHERE bucket BETWEEN %s AND %s GROUP BY bucket ORDER BY bucket", (hour-23*3600,hour))
        hourly = [{"bucket":int(row[0]), **counts(row[1:])} for row in cur.fetchall()]
        cur.execute("SELECT ((bucket+19800)/86400)*86400-19800 AS day," + _AGG + " FROM public.tracker_traffic_hourly WHERE bucket >= %s GROUP BY day ORDER BY day", (today-29*86400,))
        daily = [{"bucket":int(row[0]), **counts(row[1:])} for row in cur.fetchall()]
        cur.execute("""SELECT g.key, SUM((g.value->>'accepted')::bigint), SUM((g.value->>'rejected')::bigint)
                        FROM public.tracker_traffic_hourly CROSS JOIN LATERAL jsonb_each(groups) AS g
                        WHERE bucket >= %s GROUP BY g.key ORDER BY g.key""", (today,))
        groups = [{"name":name,"accepted":int(a),"rejected":int(r)} for name,a,r in cur.fetchall()]
        cur.execute("SELECT started_at, MAX(updated_at), run_id FROM public.tracker_traffic_hourly GROUP BY run_id,started_at ORDER BY started_at DESC LIMIT 10")
        starts = [{"started_at":s,"last_checkpoint":u,"run_id":i} for s,u,i in cur.fetchall()]
    return {"available":True,"lifetime":counts(alltime[:6]),"today":daily_total,
            "tracking_since":alltime[6],"last_checkpoint":alltime[7],
            "hourly":hourly,"daily":daily,"groups_today":groups,"process_starts":starts}

class TrafficHistory:
    def __init__(self, url=None):
        self.url = CONFIG["analytics"] if url is None else url
        self.accumulator = TrafficAccumulator()
        self.stop_event = threading.Event()
        self.thread = None
        self.schema_ready = False
        self.read_lock = threading.Lock()
        self.cached = None
        self.cache_at = 0
        self.last_success = None

    def checkpoint(self):
        now = time.time()
        groups, peak = traffic_gate.history_sample()
        self.accumulator.sample(groups, fleet_cache.stats(), peak, now)
        if not self.url:
            return
        try:
            with connect(self.url) as conn:
                if not self.schema_ready:
                    ensure_schema(conn)
                    self.schema_ready = True
                write_rows(conn,self.accumulator)
            self.accumulator.persisted(now)
            self.last_success = now
        except Exception as error:
            self.schema_ready = False
            print("Traffic history checkpoint failed: " + type(error).__name__, flush=True)
            # Bound retained outage data to one week of hourly rows.
            if len(self.accumulator.rows) > 168:
                self.accumulator.rows.pop(min(self.accumulator.rows))
                print("Traffic history dropped oldest unpersisted hour", flush=True)

    def _run(self):
        while not self.stop_event.is_set():
            self.checkpoint()
            self.stop_event.wait(INTERVAL)
        self.checkpoint()  # best-effort graceful shutdown

    def start(self):
        if not self.url or (self.thread and self.thread.is_alive()):
            return
        self.stop_event.clear()
        self.thread = threading.Thread(target=self._run, name="traffic-history", daemon=True)
        self.thread.start()

    def stop(self):
        self.stop_event.set()
        if self.thread and self.thread.is_alive():
            self.thread.join(timeout=2)

    def history(self):
        if not self.url:
            return {"available":False,"reason":"Persistent PostgreSQL analytics database is not configured."}
        with self.read_lock:
            now = time.time()
            if self.cached is not None and time.monotonic() - self.cache_at < 30:
                return self.cached
            try:
                with connect(self.url) as conn:
                    result = read_history(conn, now)
            except Exception as error:
                print("Traffic history read failed: " + type(error).__name__, flush=True)
                result = {"available":False,"reason":"Traffic history is temporarily unavailable."}
            result["current_started_at"] = self.accumulator.started
            result["current_run_id"] = self.accumulator.run_id
            result["checkpoint_interval_seconds"] = INTERVAL
            self.cached, self.cache_at = result,time.monotonic()
            return result

traffic_history = TrafficHistory()
