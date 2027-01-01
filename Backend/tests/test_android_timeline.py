"""Run from Backend with python -m unittest discover -s tests -p test_android_timeline.py."""
import asyncio
import gzip
import json
import unittest
from unittest.mock import patch

from starlette.responses import JSONResponse
from services.android_timeline import AndroidTimeline, format_response, platforms, timeline, ROADS
from services.payloads import FleetCompression

NOW = 1800000000
PATH = "N-R01-BOTANICAL-OUT"
BUS = dict(route_path_id=PATH, route_id="R1", route_confidence="High",
           likely_next_stop="Pari Chowk Gol Chakkar", gps_fix_time=NOW-10,
           gps_age_seconds=10, speed=25, eta_status="estimated", eta_minutes=5,
           eta_speed_kmh=25, eta_label="~5 min to Pari Chowk", enrichment_status="complete",
           speed_history=[dict(time=NOW-70, latitude=28.480972, longitude=77.498614)])
APP = [(b"x-app-platform",b"android"), (b"x-app-version",b"2.1.26")]


async def request(headers, path="/api/buses/nearby", status=200, query=b"", bus=BUS):
    messages = []
    async def send(message):
        messages.append(message)
    async def endpoint(scope, receive, send):
        await JSONResponse({"buses":[bus], "padding":"x"*1100},status_code=status)(scope,receive,send)
    scope = dict(type="http", path=path, method="GET", headers=headers, query_string=query)
    await FleetCompression(AndroidTimeline(endpoint))(scope,None,send)
    metadata = dict(messages[0]["headers"])
    body = messages[1]["body"]
    assert len(body)==int(metadata[b"content-length"])
    if metadata.get(b"content-encoding")==b"gzip":
        body = gzip.decompress(body)
    return json.loads(body)["buses"][0],metadata


class AndroidTimelineTests(unittest.TestCase):
    def test_scope_and_compression(self):
        with patch("services.android_timeline.time.time",return_value=NOW):
            row, meta = asyncio.run(request(APP+[(b"accept-encoding",b"gzip")]))
            self.assertEqual(meta[b"content-encoding"],b"gzip")
            self.assertIn(b"X-App-Platform",meta[b"vary"])
            self.assertIn("Jagat Farm",row["eta_label"])
            self.assertIn("P3 Gol Chakkar",row["eta_label"])
            self.assertIn("5 min",row.pop("likely_towards"))
            self.assertEqual({**row,"eta_label":BUS["eta_label"]},BUS)
            for args in [([],), (APP,"/api/buses"),(APP,"/api/buses/nearby",503),
                         ([APP[0],(b"x-app-version",b"2.1.17")],)]:
                self.assertEqual(asyncio.run(request(*args))[0],BUS)

    def test_delay_threshold_preserves_actual_age(self):
        for age in (119,120,121,179,180,181):
            bus = dict(BUS,gps_fix_time=NOW-age,gps_age_seconds=age,is_stale=age>120)
            row = json.loads(format_response(json.dumps({"buses":[bus]}),NOW))["buses"][0]
            self.assertEqual("GPS delayed" in row["eta_label"],age>=180)
            self.assertIn(" min · Pari Chowk",row["eta_label"])
            if age>120:
                self.assertIn(" min · Pari Chowk",row["nearby_place"])
            self.assertEqual(row["gps_age_seconds"],age)
            self.assertEqual(row["is_stale"],age>120)

    def test_parked_and_unmatched(self):
        parked = timeline(dict(BUS,vehicle_status="stationary"),NOW)
        self.assertIn("Stationary",parked)
        self.assertIn("7 min · Pari Chowk",parked)
        self.assertIn("~",parked)
        self.assertIn("P3 Gol Chakkar",parked)
        unmapped = timeline(dict(BUS,route_confidence="Low",eta_status="unavailable"),NOW)
        self.assertIn("Previous fix",unmapped)
        self.assertNotIn("P3",unmapped)

    def test_rendered_text_survives_changes_of_state(self):
        for patch_data in ({}, {"enrichment_status":"pending","likely_next_stop":None},
                           {"movement_status":"stationary"}, {"is_stale":True,"gps_age_seconds":220},
                           {"gps_fix_time":None}, {}):
            payload = {"buses":[dict(BUS,**patch_data)]}
            row = json.loads(format_response(json.dumps(payload),NOW))["buses"][0]
            key = "nearby_place" if row["enrichment_status"]=="pending" else "eta_label"
            self.assertIn("timeline",row[key])
            if not patch_data:
                self.assertIn("~",row[key])

    def test_gap_pending_and_bad_payload(self):
        gap = dict(BUS,speed_history=[dict(BUS["speed_history"][0],time=NOW-180)])
        self.assertNotIn("Jagat Farm",timeline(gap,NOW))
        waiting = dict(BUS,enrichment_status="pending",nearby_place="Near Jagat Farm")
        row = json.loads(format_response(json.dumps({"buses":[waiting]}),NOW))["buses"][0]
        self.assertEqual(row["enrichment_status"],"pending")
        self.assertTrue(row["nearby_place"].startswith("Near Jagat Farm\n\nRoute timeline"))
        self.assertIn("5 min · Pari Chowk",row["nearby_place"])
        self.assertIn("~",row["nearby_place"])
        self.assertEqual(format_response(b"broken",NOW),b"broken")
        for path in ROADS:
            self.assertTrue(platforms(path))

    def test_dwell_renews_and_delay_uses_only_matching_trip(self):
        bus = dict(BUS,bus_id="CLOCK",vehicle_status="stationary")
        self.assertIn("7 min · Pari",timeline(bus,NOW))
        self.assertIn("6 min · Pari",timeline(bus,NOW+60))
        self.assertIn("7 min · Pari",timeline(bus,NOW+120))
        delayed = dict(bus,vehicle_status="no_signal",is_stale=True,eta_minutes=None,eta_status="unavailable")
        self.assertIn("5 min · Pari",timeline(delayed,NOW+300))
        self.assertNotIn("~",timeline(dict(delayed,route_id="R5"),NOW+300))
        self.assertNotIn("~",timeline(dict(delayed,bus_id="OTHER"),NOW+300))
        self.assertIn("7 min · Pari",timeline(bus,NOW+310))

    def test_stopped_without_live_eta_uses_mapped_distance(self):
        bus=dict(BUS,latitude=28.480972,longitude=77.498614,eta_status="unavailable",
                 eta_minutes=None,eta_speed_kmh=None,vehicle_status="stationary")
        text=timeline(bus,NOW)
        self.assertIn(" min · Pari Chowk",text)
        self.assertIn(" min · P3",text)
        self.assertNotIn("paused",text)

    def test_pending_approach_has_native_eta_and_does_not_rewrite_trip_keys(self):
        from services.direction_service import LANDMARKS
        lat, lon = LANDMARKS["Lotus Valley"]
        bus = dict(bus_id="APPROACH", gps_fix_time=NOW-5, gps_age_seconds=5,
                   vehicle_status="live", speed=32, gps_heading=0,
                   latitude=lat-.01, longitude=lon, likely_next_stop="Lotus Valley",
                   likely_towards="Lotus Valley", enrichment_status="pending",
                   eta_status="unavailable", speed_history=[
                       dict(time=NOW-5-i*30,latitude=lat-.01-i*.0025,longitude=lon)
                       for i in range(5)])
        def render(**changes):
            return json.loads(format_response(json.dumps({"buses":[dict(bus,**changes)]}),NOW))["buses"][0]
        row = render()
        self.assertEqual(row["eta_status"],"estimated")
        self.assertEqual(row["eta_minutes"],2)
        self.assertIn("GPS timeline · IST",row["likely_towards"])
        self.assertIn("○  Lotus Valley\n     ~",row["likely_towards"])
        self.assertIn("2 min",row["likely_towards"])
        self.assertEqual(row["likely_next_stop"],"Lotus Valley")
        self.assertNotIn("ETA paused",row["nearby_place"])
        self.assertEqual(render(likely_destination="Botanical Garden")["likely_towards"],"Lotus Valley")
        for change in (dict(gps_heading=180), dict(gps_anomaly=True), dict(speed=0),
                       dict(speed_history=[]), dict(is_stale=True), dict(route_match_status="off_route"),
                       dict(gps_fix_time=NOW-200)):
            self.assertNotEqual(render(**change).get("eta_status"),"estimated")

        stopped = render(movement_status="stationary",speed=0)
        self.assertEqual(stopped["eta_source"],"stationary_estimate")
        self.assertGreater(stopped["eta_minutes"],2)
        self.assertIn(" min",stopped["likely_towards"])
        self.assertEqual(stopped["speed"],0)

    def test_road_bend_uses_travelled_distance_and_not_radial_speed(self):
        from services.approach_eta import with_approach_eta
        points = [(140,28.561153,77.33749),(120,28.561008,77.33717),
                  (80,28.560196,77.335),(60,28.559372,77.332954),(30,28.557919,77.32929)]
        bus = dict(latitude=28.556551, longitude=77.32746, speed=31, gps_heading=187,
                   likely_next_stop="Amity University (Expressway) UP", gps_fix_time=NOW-44,
                   speed_history=[dict(time=NOW-44-t,latitude=y,longitude=x) for t,y,x in points])
        row = with_approach_eta(bus,NOW)
        self.assertTrue(1 <= row["eta_minutes"] <= 8)
        from utils.distance import calculate_distance
        from services.direction_service import LANDMARKS
        straight = calculate_distance(bus["latitude"],bus["longitude"],*LANDMARKS[bus["likely_next_stop"]])
        self.assertGreater(row["eta_distance_km"],straight)
        self.assertNotIn("eta_minutes",bus)

    def test_next_stop_distance_is_separate_from_passenger_distance(self):
        from services.approach_eta import with_stop_distance, LANDMARKS
        lat,lon=LANDMARKS["Lotus Valley"]
        bus=dict(likely_next_stop="Lotus Valley",latitude=lat-.01,longitude=lon,distance_km=4)
        row=with_stop_distance(bus)
        self.assertTrue(1<row["stop_gap_km"]<1.2)
        self.assertEqual(row["distance_km"],4)
        self.assertNotIn("stop_gap_km",bus)
        self.assertNotIn("stop_gap_km",with_stop_distance(dict(bus,possible_diversion=True)))

    def test_nearby_card_direction_contains_timeline_across_refreshes(self):
        for patch_data in ({}, {"vehicle_status":"stationary"},
                           {"is_stale":True,"gps_age_seconds":220},
                           {"enrichment_status":"pending"}):
            bus = dict(BUS,**patch_data)
            row = json.loads(format_response(json.dumps({"buses":[bus]}),NOW))["buses"][0]
            # Same field selection as 2.1.26 NearbyCard, including stale GPS.
            caption = row.get("likely_destination") or row["likely_towards"]
            self.assertTrue(caption.startswith("Pari Chowk Gol Chakkar\n\nRoute timeline · IST"))
            self.assertIn("Jagat Farm",caption)
            self.assertIn("●  ",caption)
            self.assertIn("○  P3 Gol Chakkar\n     ~",caption)
            self.assertIn(" min",caption)
            self.assertEqual(row["likely_next_stop"],bus["likely_next_stop"])
            self.assertNotIn("likely_destination",row)

    def test_unassigned_card_shows_only_recorded_times(self):
        bus = dict(bus_id="UNMAPPED",gps_fix_time=NOW-10,speed_history=BUS["speed_history"])
        row = json.loads(format_response(json.dumps({"buses":[bus]}),NOW))["buses"][0]
        self.assertIn("GPS timeline · IST",row["likely_towards"])
        self.assertIn("Near Jagat Farm",row["likely_towards"])
        self.assertNotIn("~",row["likely_towards"])
        self.assertNotIn("likely_next_stop",row)

    def test_card_keeps_timeline_across_destination_and_freshness_changes(self):
        query = b"lat=28.526421&lon=77.443888&radius=5.0"
        with patch("services.android_timeline.time.time",return_value=NOW):
            for terminal in (None,"Kasna Village",None,"Botanical Garden"):
                for changes in ({},{"vehicle_status":"stationary"},{"is_stale":True},
                                {"enrichment_status":"pending"},{"gps_fix_time":None}):
                    bus=dict(BUS,likely_destination=terminal,**changes)
                    row,_=asyncio.run(request(APP,query=query,bus=bus))
                    caption=row.get("likely_destination") or row["likely_towards"]
                    self.assertEqual(caption.count("timeline"),1)
                    self.assertEqual(caption.splitlines()[0],terminal or BUS["likely_next_stop"])
                    self.assertEqual(row["likely_next_stop"],BUS["likely_next_stop"])

    def test_night_planner_keeps_exact_destination(self):
        bus=dict(BUS,likely_destination="Kasna Village")
        for radius in ("5.0","25"):
            query=("lat=28.52513&lon=77.44588&radius="+radius).encode()
            row,_=asyncio.run(request(APP,query=query,bus=bus))
            self.assertEqual(row["likely_destination"],"Kasna Village")
