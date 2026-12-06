"""Durable, aggregated traffic metrics. Never put database I/O on public request paths."""
import os
import threading
import time
import uuid
from datetime import datetime, timezone, timedelta

from services.database_config import CONFIG
from services.table_security import secure_tracker_table
from services.traffic_control import traffic_gate, fleet_cache

IST = timezone(timedelta(hours=5, minutes=30))
INTERVAL = 60
GROUPS = ("fleet", "analytics", "geocoding", "version", "submission")
FIELDS = ("accepted", "rejected", "hits", "misses")
STARTED = time.time()
PROCESS = uuid.uuid4().hex

def bucket(ts, width=3600):
    return int((ts + 19800) // width * width - 19800)

def flatten(admission, cache):
    groups = admission["groups"]
    return tuple(int(groups.get(g, {}).get(k, 0)) for g in GROUPS for k in ("accepted","rejected")) + (int(cache["hits"]),int(cache["misses"]))

def sums(values):
    return {"accepted":sum(values[:10:2]), "rejected":sum(values[1:10:2]), "hits":values[10], "misses":values[11]}

class Accumulator:
    def __init__(self):
        self.previous = (0,)*12
        self.rows = {}
        self.dirty = set()

    def sample(self, ts, values):
        key = bucket(ts)
        delta = tuple(max(0, a-b) for a,b in zip(values,self.previous))
        self.previous = values
        if key not in self.rows or any(delta):
            self.rows[key] = tuple(a+b for a,b in zip(self.rows.get(key,(0,)*12),delta))
            self.dirty.add(key)
        # Keep at most seven days of unflushed hourly metrics in RAM.
        for k in list(self.rows):
            if k < key-7*86400 or (k != key and k not in self.dirty):
                self.rows.pop(k)
                self.dirty.discard(k)

    def pending(self):
        return [(k,self.rows[k]) for k in sorted(self.dirty)]

    def committed(self, keys):
        self.dirty.difference_update(keys)

class TrafficHistory:
    def __init__(self):
        self.stop = threading.Event()
        self.lock = threading.Lock()
        self.thread = None
        self.acc = Accumulator()
        self.saved_at = None
        self.error = None
        self.initialized = False
        self.cached = {}

    def connection(self):
        import psycopg
        return psycopg.connect(CONFIG["analytics"], connect_timeout=5, options="-c statement_timeout=5000 -c lock_timeout=2000")

    def schema(self, conn):
        with conn.cursor() as c:
            c.execute("""CREATE TABLE IF NOT EXISTS public.traffic_history_hourly (
                process_id TEXT NOT NULL, started_at DOUBLE PRECISION NOT NULL,
                hour_start BIGINT NOT NULL, saved_at DOUBLE PRECISION NOT NULL,
                fleet_a BIGINT NOT NULL, fleet_r BIGINT NOT NULL,
                analytics_a BIGINT NOT NULL, analytics_r BIGINT NOT NULL,
                geocoding_a BIGINT NOT NULL, geocoding_r BIGINT NOT NULL,
                version_a BIGINT NOT NULL, version_r BIGINT NOT NULL,
                submission_a BIGINT NOT NULL, submission_r BIGINT NOT NULL,
                hits BIGINT NOT NULL, misses BIGINT NOT NULL,
                PRIMARY KEY(process_id,hour_start))""")
            c.execute("CREATE INDEX IF NOT EXISTS traffic_history_hour_idx ON public.traffic_history_hourly(hour_start)")
            secure_tracker_table(c,"traffic_history_hourly")
        conn.commit()
        self.initialized = True

    def flush(self):
        if not CONFIG["analytics"]:
            self.error = "Persistent PostgreSQL analytics storage is not configured."
            return
        with self.lock:
            now = time.time()
            self.acc.sample(now,flatten(traffic_gate.stats(),fleet_cache.stats()))
            rows = self.acc.pending()
            if not rows:
                return
            try:
                with self.connection() as conn:
                    if not self.initialized:
                        self.schema(conn)
                    with conn.cursor() as c:
                        # Absolute per-process/hour totals make a retry after an uncertain commit idempotent.
                        c.executemany("""INSERT INTO public.traffic_history_hourly VALUES
                            (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
                            ON CONFLICT(process_id,hour_start) DO UPDATE SET
                            saved_at=EXCLUDED.saved_at,
                            fleet_a=EXCLUDED.fleet_a,fleet_r=EXCLUDED.fleet_r,
                            analytics_a=EXCLUDED.analytics_a,analytics_r=EXCLUDED.analytics_r,
                            geocoding_a=EXCLUDED.geocoding_a,geocoding_r=EXCLUDED.geocoding_r,
                            version_a=EXCLUDED.version_a,version_r=EXCLUDED.version_r,
                            submission_a=EXCLUDED.submission_a,submission_r=EXCLUDED.submission_r,
                            hits=EXCLUDED.hits,misses=EXCLUDED.misses""",
                            [(PROCESS,STARTED,k,now,*v) for k,v in rows])
                self.acc.committed([k for k,_ in rows])
                self.saved_at = now
                self.error = None
            except Exception as exc:
                self.error = "Traffic history storage temporarily unavailable."
                self.initialized = False
                print("Traffic history checkpoint failed:",type(exc).__name__,flush=True)

    def run(self):
        while not self.stop.is_set():
            self.flush()
            self.stop.wait(INTERVAL)
        self.flush()

    def start(self):
        if self.thread and self.thread.is_alive():
            return
        self.stop.clear()
        self.thread = threading.Thread(target=self.run,name="traffic-history-checkpoint",daemon=True)
        self.thread.start()

    def shutdown(self):
        self.stop.set()
        if self.thread and self.thread.is_alive():
            self.thread.join(timeout=8)

    def read(self, window):
        if window not in ("24h","7d","30d"):
            raise ValueError("Invalid window")
        now=time.time()
        base={"process_started_at":STARTED,"uptime_seconds":max(0,int(now-STARTED)),
              "last_saved_at":self.saved_at,"checkpoint_seconds":INTERVAL}
        if not CONFIG["analytics"]:
            return {**base,"available":False,"message":"Persistent PostgreSQL analytics storage is not configured."}
        cached=self.cached.get(window)
        if cached and now-cached[0]<55:
            return {**cached[1],**base,"message":self.error}
        if not self.initialized:
            return {**base,"available":False,"message":self.error or "Waiting for first traffic checkpoint."}
        width=3600 if window=="24h" else 86400
        count={"24h":24,"7d":7,"30d":30}[window]
        start=bucket(now,width)-(count-1)*width
        columns="fleet_a,fleet_r,analytics_a,analytics_r,geocoding_a,geocoding_r,version_a,version_r,submission_a,submission_r,hits,misses"
        agg=",".join("COALESCE(SUM("+c+"),0)" for c in columns.split(","))
        try:
            with self.connection() as conn:
                with conn.cursor() as c:
                    c.execute("SELECT "+agg+",MIN(started_at),MAX(saved_at),COUNT(DISTINCT process_id) FROM public.traffic_history_hourly")
                    total=c.fetchone()
                    c.execute("SELECT "+agg+" FROM public.traffic_history_hourly WHERE hour_start >= %s",(bucket(now,86400),))
                    today=c.fetchone()
                    c.execute("SELECT hour_start,"+agg+" FROM public.traffic_history_hourly WHERE hour_start >= %s GROUP BY hour_start ORDER BY hour_start",(start,))
                    rows=c.fetchall()
                    c.execute("SELECT DISTINCT process_id,started_at FROM public.traffic_history_hourly ORDER BY started_at DESC LIMIT 20")
                    starts=c.fetchall()
            series={}
            for row in rows:
                key=bucket(row[0],width)
                series[key]=tuple(a+int(b) for a,b in zip(series.get(key,(0,)*12),row[1:]))
            window_values=tuple(sum(v[i] for v in series.values()) for i in range(12))
            # Missing buckets are null, not manufactured zero traffic; partial periods are labeled by UI.
            data=[{"time":k,"recorded":k in series,**(sums(series[k]) if k in series else dict.fromkeys(FIELDS,None))}
                  for k in range(start,bucket(now,width)+1,width)]
            result={"available":True,"window":window,"coverage_started_at":total[12],"history_saved_at":total[13],
                    "process_starts":int(total[14]),"lifetime":sums(total[:12]),"today":sums(today),
                    "groups":[{"name":g,"accepted":window_values[i*2],"rejected":window_values[i*2+1]} for i,g in enumerate(GROUPS)],
                    "series":data,"starts":[float(r[1]) for r in starts],"message":self.error}
            self.cached[window]=(now,result)
            return {**result,**base}
        except Exception:
            return {**base,"available":False,"message":"Unable to read persistent traffic history."}

traffic_history = TrafficHistory()
