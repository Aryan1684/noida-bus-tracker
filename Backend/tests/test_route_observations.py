import sqlite3
import unittest
from collections import defaultdict
from services import route_observations as r

class RouteObservationTests(unittest.TestCase):
    def test_classify_independent_road_and_shared_corridor(self):
        pts=[dict(time=100+i*60,latitude=28.5,longitude=77.4+i*.001,speed=20) for i in range(3)]
        idx=defaultdict(list)
        a=("R1",77.399,28.5,77.404,28.5,False)
        for p in pts: idx[int(p["longitude"]//r.CELL),int(p["latitude"]//r.CELL)]=[a]
        # Floor division can differ by one at a boundary; use the same implementation.
        import math
        idx=defaultdict(lambda:[a])
        self.assertEqual(r.classify(pts,idx)[1],"off_catalogue") # .get intentionally doesn't invent entries
        idx={ (math.floor(p["longitude"]/r.CELL),math.floor(p["latitude"]/r.CELL)):[a] for p in pts}
        self.assertEqual(r.classify(pts,idx),("R1","matched",False))
        for cell in idx: idx[cell].append(("R2",77.399,28.5001,77.404,28.5001,True))
        self.assertEqual(r.classify(pts,idx)[1],"shared_corridor")
    def test_database_deduplicates_bucket_and_version(self):
        conn=sqlite3.connect(":memory:")
        self.addCleanup(conn.close)
        r._ensure(conn,False)
        rows=[("B",600,"v","R1","matched",0,610)]
        r._insert(conn,rows+rows,False)
        self.assertEqual(conn.execute("SELECT count(*) FROM bus_route_observations").fetchone()[0],1)
    def test_report_requires_14_days_and_unknown_is_denominator(self):
        now=1800000000
        rows=[("B",now-i*86400-j*600,"R1","matched",0) for i in range(8) for j in range(10)]
        self.assertFalse(r.summarize(rows,now,now-7*86400,"v",["R1"])["buses"][0]["candidate_for_manual_review"])
        self.assertTrue(r.summarize(rows,now,now-14*86400,"v",["R1"])["buses"][0]["candidate_for_manual_review"])
        rows += [("B",now-i*86400-12000-j*600,None,"shared_corridor",0) for i in range(8) for j in range(10)]
        bus=r.summarize(rows,now,now-14*86400,"v",["R1"])["buses"][0]
        self.assertEqual(bus["dominant_share_of_observed"],.5)
        self.assertFalse(bus["candidate_for_manual_review"])
        self.assertFalse(bus["frontend_assignment_enabled"])
    def test_catalogue_road_geometry_available(self):
        version,index,ids=r.catalogue()
        self.assertEqual(len(version),16)
        self.assertIn("R1",ids)
        self.assertTrue(index)
