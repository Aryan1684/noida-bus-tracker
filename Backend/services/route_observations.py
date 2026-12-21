"""Independent, sampled route evidence. Learn weak preferences only from independent GPS matches."""
import hashlib
import json
import math
import threading
import time
from collections import Counter, defaultdict
from datetime import datetime
from functools import lru_cache
from zoneinfo import ZoneInfo

from services.direction_service import ROUTES
from services.gps_timestamp import parse_gps_timestamp
from services.table_security import secure_tracker_table
from services.db_concurrency import schema_lock, writer_lock, retry_contention, ROUTE_WRITE_LOCK

BUCKET_SECONDS = 600
WINDOW_SECONDS = 14 * 86400
RETENTION_SECONDS = 21 * 86400
CELL = .003
MAX_DISTANCE_M = 100
MARGIN_M = 60
IST = ZoneInfo("Asia/Kolkata")
_lock = threading.Lock()
_schema_ready = False
_committed = set()
_last_prune = 0.0

@lru_cache(maxsize=1)
def catalogue():
    """Use actual road polylines only, without hardcoded bus assignments."""
    rows = [(r["catalog_id"], r["id"], r["road_legs"], bool(r.get("alignment_unverified")), r.get("unverified_from_leg")) for r in ROUTES if r.get("road_legs")]
    version = hashlib.sha256(json.dumps(rows, sort_keys=True, separators=(",", ":")).encode()).hexdigest()[:16]
    index = defaultdict(list)
    for family, path, legs, unverified, cutoff in rows:
        for leg_no, leg in enumerate(legs):
            for a,b in zip(leg,leg[1:]):
                ax,ay,bx,by = float(a[0]),float(a[1]),float(b[0]),float(b[1])
                if not all(math.isfinite(v) for v in (ax,ay,bx,by)):
                    continue
                segment = (family, ax,ay,bx,by, unverified or (cutoff is not None and leg_no >= cutoff))
                # Expand each bounding box by ~330m; long segments are still covered.
                for x in range(math.floor((min(ax,bx)-CELL)/CELL),math.floor((max(ax,bx)+CELL)/CELL)+1):
                    for y in range(math.floor((min(ay,by)-CELL)/CELL),math.floor((max(ay,by)+CELL)/CELL)+1):
                        index[x,y].append(segment)
    return version,index,sorted({r[0] for r in rows})

def distances(lat,lon,index):
    results={}
    sx=111320*math.cos(math.radians(lat))
    for family,ax,ay,bx,by,unverified in index.get((math.floor(lon/CELL),math.floor(lat/CELL)),()):
        x,y=(ax-lon)*sx,(ay-lat)*111320
        dx,dy=(bx-ax)*sx,(by-ay)*111320
        n=dx*dx+dy*dy
        t=max(0,min(1,-(x*dx+y*dy)/n)) if n else 0
        d=math.hypot(x+t*dx,y+t*dy)
        if d<=300 and (family not in results or d<results[family][0]):
            results[family]=(d,unverified)
    return results

def classify(points,index):
    """Three moving fixes over >=60s; reject shared corridors and weak evidence."""
    if len(points)<3:
        return None,"insufficient_history",False
    a,b,c=points[-3:]
    if c["time"]-a["time"]<60 or c["time"]-a["time"]>300:
        return None,"insufficient_history",False
    if any(v["speed"]<3 for v in (a,b,c)):
        return None,"stationary_or_slow",False
    if any(y["time"]<=x["time"] or y["time"]-x["time"]>150 for x,y in ((a,b),(b,c))):
        return None,"gps_gap",False
    if math.hypot((c["latitude"]-a["latitude"])*111320,(c["longitude"]-a["longitude"])*111320*math.cos(math.radians(c["latitude"])))<100:
        return None,"insufficient_movement",False
    nearest=[distances(p["latitude"],p["longitude"],index) for p in (a,b,c)]
    families=set().union(*(v.keys() for v in nearest))
    scored=sorted((sum(v.get(f,(300,True))[0] for v in nearest)/3,f) for f in families)
    if not scored:
        return None,"off_catalogue",False
    score,family=scored[0]
    if any(v.get(family,(300,True))[0]>MAX_DISTANCE_M for v in nearest):
        return None,"off_catalogue",False
    if len(scored)>1 and scored[1][0]-score<MARGIN_M:
        return None,"shared_corridor",False
    provisional=any(v[family][1] for v in nearest)
    return family,"matched",provisional

def sample_rows(buses,histories,now,index,version,committed=()):
    rows=[]
    seen=set(committed)
    for bus in buses:
        bid=str(bus.get("bus_id") or "").strip().upper()
        fix=parse_gps_timestamp(bus.get("source_timestamp") or bus.get("timestamp"),now)
        if not bid or len(bid)>80 or fix is None or not 0<=now-fix<=90 or bus.get("data_stale") or bus.get("fix_unchanged") or bus.get("vehicle_status")=="no_signal":
            continue
        slot=int(fix//BUCKET_SECONDS)*BUCKET_SECONDS
        key=(bid,slot,version)
        if key in seen:
            continue
        points=[]
        for p in histories.get(bid,[]):
            try:
                point={k:float(p[k]) for k in ("time","latitude","longitude","speed")}
            except (TypeError,ValueError,KeyError):
                continue
            if all(math.isfinite(v) for v in point.values()) and fix-300<=point["time"]<=fix and -90<=point["latitude"]<=90 and -180<=point["longitude"]<=180 and 0<=point["speed"]<=120:
                points.append(point)
        points=sorted({p["time"]:p for p in points}.values(),key=lambda p:p["time"])
        if not points or points[-1]["time"]!=fix:
            continue
        # Use only the actual current packet, never an older position as current evidence.
        try:
            if abs(points[-1]["latitude"]-float(bus["latitude"]))>1e-5 or abs(points[-1]["longitude"]-float(bus["longitude"]))>1e-5:
                continue
        except (KeyError,TypeError,ValueError):
            continue
        # Parked buses do not count as operating time or votes.
        if points[-1]["speed"]<3 or bus.get("vehicle_status")=="stationary":
            continue
        family,reason,provisional=classify(points,index)
        rows.append((bid,slot,version,family,reason,int(provisional),fix))
        seen.add(key)
    return rows

def _ensure(connection,postgres):
    global _schema_ready
    if _schema_ready and postgres:
        return
    with connection.cursor() if postgres else _sqlite_cursor(connection) as cur:
        if postgres:
            schema_lock(cur)
        cur.execute("""CREATE TABLE IF NOT EXISTS bus_route_observations (
            bus_id VARCHAR(80) NOT NULL, bucket BIGINT NOT NULL, catalogue_version VARCHAR(16) NOT NULL,
            route_id VARCHAR(80), reason VARCHAR(32) NOT NULL, provisional INTEGER NOT NULL,
            fix_time DOUBLE PRECISION NOT NULL, PRIMARY KEY(bus_id,bucket,catalogue_version))""")
        cur.execute("CREATE INDEX IF NOT EXISTS idx_bus_route_observations_bucket ON bus_route_observations(bucket)")
        if postgres:
            secure_tracker_table(cur,"bus_route_observations")
    connection.commit()
    if postgres:
        _schema_ready=True

from contextlib import contextmanager
@contextmanager
def _sqlite_cursor(connection):
    cursor=connection.cursor()
    try: yield cursor
    finally: cursor.close()

def _insert(connection,rows,postgres):
    if not rows:
        return
    if postgres:
        with connection.cursor() as cur:
            cur.execute("SET LOCAL statement_timeout = '8s'")
            for start in range(0,len(rows),500):
                batch=rows[start:start+500]
                cur.execute("""INSERT INTO bus_route_observations
                    (bus_id,bucket,catalogue_version,route_id,reason,provisional,fix_time)
                    SELECT * FROM unnest(%s::varchar[],%s::bigint[],%s::varchar[],%s::varchar[],%s::varchar[],%s::integer[],%s::double precision[])
                    ON CONFLICT DO NOTHING""",tuple(list(col) for col in zip(*batch)))
    else:
        connection.executemany("INSERT OR IGNORE INTO bus_route_observations VALUES (?,?,?,?,?,?,?)",rows)

@retry_contention
def record_snapshot(buses):
    """Called only by the background collector, not customer requests."""
    from services.gps_service import get_direct_bus_histories
    from services import ml_prediction_service as ml
    global _committed,_last_prune
    now=time.time()
    version,index,_=catalogue()
    with _lock:
        _committed={k for k in _committed if k[1]>=now-2*BUCKET_SECONDS}
        # Only copy history for vehicles not yet sampled in the current bucket.
        ids=[b["bus_id"] for b in buses if b.get("bus_id") and (str(b["bus_id"]).strip().upper(),int(now//BUCKET_SECONDS)*BUCKET_SECONDS,version) not in _committed]
        histories=get_direct_bus_histories(ids,limit=16) if ids else {}
        rows=sample_rows(buses,histories,now,index,version,_committed)
        prune=now-_last_prune>=3600
        if not rows and not prune:
            return
        conn=ml._connect()
        try:
            postgres=bool(ml.DATABASE_URL)
            _ensure(conn,postgres)
            if postgres:
                with conn.cursor() as cur:
                    writer_lock(cur, ROUTE_WRITE_LOCK)
            _insert(conn,sorted(rows, key=lambda r: r[:3]),postgres)
            if prune:
                with conn.cursor() if postgres else _sqlite_cursor(conn) as cur:
                    cur.execute("DELETE FROM bus_route_observations WHERE bucket < "+("%s" if postgres else "?"),(int(now-RETENTION_SECONDS),))
            conn.commit()
            _committed.update((r[0],r[1],r[2]) for r in rows)
            if prune:
                _last_prune=now
        finally:
            conn.close()

_preferences = (0, {})
_next_refresh = 0


def _preference(items, now):
    # Keep unknown and provisional slots in the coverage denominator.
    verified = [(b, r) for b, r, reason, p in items if r and reason == "matched" and not p]
    counts = Counter(r for _, r in verified)
    matched = len(verified)
    route, hits = counts.most_common(1)[0] if counts else (None, 0)
    times = [b for b, r in verified if r == route]
    days = len({datetime.fromtimestamp(b, IST).date() for b in times})
    majority = hits * 2 > matched
    weight = 0.0
    if (majority and hits >= 18 and days >= 3 and matched * 4 >= len(items)
            and now - max(times) <= 3 * 86400):
        # Maximum advantage equals 100 metres or six degrees of heading.
        weight = 1.2 * (2 * hits / matched - 1) * min(1, hits / 48)
    return {"majority_route": route if majority else None, "verified_slots": matched,
            "majority_slots": hits if majority else 0, "history_bonus": round(weight, 4)}


def refresh_preferences():
    """Collector only. Publish a complete snapshot without blocking predictions."""
    global _preferences, _next_refresh
    now = time.time()
    if now < _next_refresh:
        return
    _next_refresh = now + 300
    rows = report(now)["buses"]
    _preferences = (now + 7200, {
        row["bus_id"]: (row["majority_route"], row["history_bonus"])
        for row in rows if row["history_bonus"] > 0
    })
    # Log aggregate health from the same report used by the admin endpoint.
    # Do not log vehicle IDs, locations or individual assignments.
    print(f"Route history: buses={len(rows)} "
          f"verified_rows={sum('verified_slots' in row for row in rows)} "
          f"sampled={sum(row['observed_slots'] for row in rows)} "
          f"eligible={len(_preferences[1])}", flush=True)
    _next_refresh = now + 3600


def preference(bus_id):
    expires, profiles = _preferences
    if time.time() < expires:
        return profiles.get(str(bus_id).strip().upper(), (None, 0.0))
    return None, 0.0


def summarize(rows,now,first_bucket,version,families):
    by_bus=defaultdict(list)
    for bus,bucket,route,reason,provisional in rows:
        by_bus[bus].append((bucket,route,reason,provisional))
    elapsed=0 if first_bucket is None else max(0,now-first_bucket)
    ready=elapsed>=WINDOW_SECONDS
    buses=[]
    for bid,items in sorted(by_bus.items()):
        counts=Counter(r for _,r,_,_ in items if r)
        known=sum(counts.values())
        ranked=counts.most_common()
        days=len({datetime.fromtimestamp(b,IST).date() for b,_,_,_ in items})
        route,n=ranked[0] if ranked else (None,0)
        total=len(items)
        share=n/total
        distinct_days=len({datetime.fromtimestamp(b,IST).date() for b,r,_,_ in items if r==route and route})
        # Require distinct days, a strict majority of ALL sampled operating slots,
        # and no tie. Unknown evidence is not silently excluded from denominator.
        eligible=bool(ready and route and n>=60 and distinct_days>=7 and share>=.70 and (len(ranked)<2 or n>ranked[1][1]))
        buses.append({**_preference(items, now), "bus_id":bid,"observed_slots":total,"matched_slots":known,"unknown_slots":total-known,
            "observed_days":days,"dominant_route_id":route,"dominant_share_of_observed":round(share,4),
            "dominant_share_of_matched":round(n/known,4) if known else None,"dominant_days":distinct_days,
            "route_counts":dict(ranked),"unknown_reasons":dict(Counter(reason for _,r,reason,_ in items if not r)),
            "provisional_geometry_slots":sum(p for _,r,_,p in items if r),
            "candidate_for_manual_review":eligible,"frontend_assignment_enabled":False})
    return {"catalogue_version":version,"catalogue_route_ids":families,"first_observation":first_bucket,
        "window_days":14,"retention_days":21,"sample_interval_minutes":10,"collection_elapsed_days":round(elapsed/86400,2),
        "two_week_window_elapsed":ready,"observed_bus_count":len(buses),"review_candidate_count":sum(b["candidate_for_manual_review"] for b in buses),
        "method":"Independent road geometry; sampled moving GPS fixes, not confirmed trips or schedules. Shared corridors and gaps remain unknown.",
        "buses":buses}

@retry_contention
def report(now=None, *, read_only=False):
    from services import ml_prediction_service as ml
    now=time.time() if now is None else now
    version,_,families=catalogue()
    with _lock:
        conn=ml._connect()
        try:
            postgres=bool(ml.DATABASE_URL)
            if not read_only:
                _ensure(conn,postgres)
            marker="%s" if postgres else "?"
            with conn.cursor() if postgres else _sqlite_cursor(conn) as cur:
                if postgres and read_only:
                    cur.execute("SET LOCAL statement_timeout = '7s'")
                cur.execute("SELECT MIN(bucket) FROM bus_route_observations WHERE catalogue_version = "+marker,(version,))
                first=cur.fetchone()[0]
                cur.execute("SELECT bus_id,bucket,route_id,reason,provisional FROM bus_route_observations WHERE catalogue_version = "+marker+" AND bucket >= "+marker+" AND bucket <= "+marker,(version,int(now-WINDOW_SECONDS),int(now)))
                return summarize(cur.fetchall(),now,first,version,families)
        finally:
            conn.close()


_admin_lock = threading.Lock()
_admin_snapshot = None


def admin_report():
    """Share one snapshot across authenticated requests. Never cache errors."""
    global _admin_snapshot
    with _admin_lock:
        if _admin_snapshot and time.monotonic() < _admin_snapshot[0]:
            return _admin_snapshot[1]
        data = report(read_only=True)
        rows = data["buses"]
        print(f"Admin history ready buses={len(rows)} "
              f"complete={sum('verified_slots' in b and 'history_bonus' in b for b in rows)} "
              f"sampled={sum(b['observed_slots'] for b in rows)}", flush=True)
        _admin_snapshot = (time.monotonic() + (120 if rows else 15), data)
        return data


def warm_admin_report():
    try:
        admin_report()
    except Exception as exc:
        print(f"Admin history warmup unavailable: {type(exc).__name__}", flush=True)
