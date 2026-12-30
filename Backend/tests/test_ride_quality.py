import unittest
from datetime import datetime, timezone
from services.analytics_service import ride_quality, ALLOWED_EVENTS


class RideQualityTests(unittest.TestCase):
    def read(self, rows):
        return ride_quality(rows, datetime(2026,12,30,tzinfo=timezone.utc))

    def row(self,name,day=20,visitor='A',**kw):
        return dict(event_name=name,visitor_id=visitor,event_time=f'2026-12-{day}T16:00:00Z',metadata=kw)

    def test_completed_cohorts_only(self):
        rows = [self.row('first_open'),self.row('first_open'),self.row('app_open',21),
                self.row('app_open',27),self.row('first_open',29,'B'),self.row('first_open',22,'C')]
        q = self.read(rows)
        self.assertEqual(q['day1'],dict(returned=1,eligible=2))
        self.assertEqual(q['day7'],dict(returned=1,eligible=2))

    def test_outcomes_are_distinct_from_matching_route_counts(self):
        self.assertTrue({'trip_search','arrival_error','nearby_performance'} <= ALLOWED_EVENTS)
        q=self.read([self.row('trip_search',routes='R1|R2|R1',outcome='matched',latency_ms=456),
                     self.row('trip_search',outcome='no_route'),self.row('trip_search',outcome='no_bus',routes='R1')])
        self.assertEqual(q['searches'],3)
        self.assertEqual(q['routes'][0],{'name':'R1','count':2})
        self.assertEqual(q['planner_n'],1)

    def test_errors_and_performance(self):
        rows=[self.row('arrival_error',absolute_seconds=v) for v in [30,90,-1,None,'100']]
        rows += [self.row('nearby_performance',latency_ms=500,ok=False),
                 self.row('nearby_performance',latency_ms=85,ok=True,stale=2,total=8)]
        q=self.read(rows)
        self.assertEqual((q['eta_mae'], q['eta_n']),(60,2))
        self.assertEqual((q['nearby_p95'],q['api_failures'],q['stale'],q['fixes']),(500,1,2,8))
        self.assertIsNone(self.read([])['eta_mae'])

    def test_sqlite_event_to_mobile_dashboard(self):
        import tempfile
        from unittest.mock import patch
        from services import analytics_service as service
        with tempfile.TemporaryDirectory() as folder, patch.multiple(
            service, DATABASE_URL='', SQLITE_PATH=folder+'/test.sqlite3', _initialized=False
        ):
            for event, metadata in [('app_open',dict(startup_ms=560)),
                                    ('trip_search',dict(outcome='matched',routes='R1',latency_ms=234)),
                                    ('nearby_performance',dict(ok=True,stale=1,total=5,latency_ms=820)),
                                    ('arrival_error',dict(absolute_seconds=54))]:
                service._write_event(event, path='/mobile',source='android',visitor_id='sample-install',
                                     session_id='session-one',app_version='2.1.19',metadata=metadata)
            report=service.mobile_dashboard()
            q=report['ride_quality']
            self.assertEqual((q['startup_p95'],q['searches'],q['stale'],q['eta_mae']),(560,1,1,54))
            self.assertIn({'name':'2.1.19','count':1},report['app_versions'])
