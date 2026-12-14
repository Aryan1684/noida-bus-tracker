import unittest
from unittest.mock import patch
from services import direction_service as ds

from services.direction_service import (
    LANDMARKS,
    ROUTES,
    calculate_bearing,
    get_route_prediction,
    update_bus_history,
    moving_packet_heading,
)


def midpoint(first, second):
    a = LANDMARKS[first]
    b = LANDMARKS[second]
    return (a[0] + b[0]) / 2, (a[1] + b[1]) / 2


def predict_on_segment(bus_id, route_id, segment_index):
    route = next(route for route in ROUTES if route["id"] == route_id)
    first = route["points"][segment_index]
    second = route["points"][segment_index + 1]
    if route.get("road_legs"):
        leg = route["road_legs"][segment_index]
        a, b = max(zip(leg, leg[1:]), key=lambda pair: (pair[0][0]-pair[1][0])**2+(pair[0][1]-pair[1][1])**2)
        latitude, longitude = (a[1]+b[1])/2, (a[0]+b[0])/2
        bearing = calculate_bearing(a[1], a[0], b[1], b[0])
    else:
        latitude, longitude = midpoint(first, second)
        bearing = calculate_bearing(*LANDMARKS[first], *LANDMARKS[second])
    return get_route_prediction(bus_id, latitude, longitude, bearing)



class RoutePredictionTests(unittest.TestCase):
    def test_single_packet_selects_the_forward_or_reverse_segment(self):
        routes = [r for r in ROUTES if r["catalog_id"] == "Expressway"]
        for route in routes:
            i = 2
            leg = route["road_legs"][i]
            a, b = max(zip(leg, leg[1:]), key=lambda pair: (pair[0][0]-pair[1][0])**2+(pair[0][1]-pair[1][1])**2)
            lat, lon = (a[1]+b[1])/2, (a[0]+b[0])/2
            bus = dict(bus_id="UP80KT3703", latitude=lat, longitude=lon, speed=28,
                       vehicle_status="live", gps_age_seconds=4,
                       gps_heading=calculate_bearing(a[1], a[0], b[1], b[0]))
            point = dict(time=100, latitude=lat, longitude=lon, speed=28)
            with patch.object(ds, "ROUTES", routes):
                result = update_bus_history(bus, [point])
            self.assertEqual(result["route_path_id"], route["id"])
            self.assertEqual(result["likely_next_stop"], ds.display_route_stop(route["points"][i+1], route["id"]))
            self.assertEqual(result["heading_source"], "gps_packet")

    def test_packet_heading_handles_north_staleness_and_history_fallback(self):
        bus = dict(bus_id="TEST", speed=20, latitude=28.5, longitude=77.401,
                   gps_heading="0", gps_age_seconds=5)
        for patch in [{}, {"gps_heading": 360}]:
            self.assertEqual(moving_packet_heading(dict(bus, **patch)), 0)
        for patch in [{"gps_heading": 999}, {"gps_heading": None}, {"gps_heading": "nan"},
                      {"speed": 0}, {"vehicle_status": "no_signal"}, {"snapshot_age_seconds": 116}]:
            self.assertIsNone(moving_packet_heading(dict(bus, **patch)))
        history = [dict(latitude=28.5, longitude=lon, time=t, speed=20)
                   for lon, t in [(77.40, 100), (77.401, 120)]]
        self.assertEqual(update_bus_history(bus, history)["heading"], 0)
        fallback = update_bus_history(dict(bus, gps_heading=None), history)
        self.assertAlmostEqual(fallback["heading"], 90, delta=1)
        self.assertEqual(fallback["heading_source"], "position_history")

    def test_advant_is_at_sector_142_not_the_sector_62_area(self):
        latitude, longitude = LANDMARKS["Advant"]
        self.assertGreater(latitude, 28.49)
        self.assertLess(latitude, 28.51)
        self.assertGreater(longitude, 77.40)
        self.assertLess(longitude, 77.42)

    def test_botanical_to_pari_via_advant_predicts_advant_corridor(self):
        result = predict_on_segment("UP80KT3703", "N-R02-ADVANT-OUT", 3)
        self.assertIsNotNone(result)
        self.assertEqual(result["route_path_id"], "N-R02-ADVANT-OUT")
        self.assertEqual(result["likely_destination"], "Pari Chowk Gol Chakkar")

    def test_airport_route_predicts_airport_after_branch(self):
        result = predict_on_segment("UP14ST3546", "R2-JEWAR-OUT", 13)
        self.assertIsNotNone(result)
        self.assertEqual(result["route_path_id"], "R2-JEWAR-OUT")
        self.assertEqual(result["likely_destination"], "Noida Airport Bus Stop (Jewar)")

    def test_chaar_murti_corridor_is_separate_from_jewar(self):
        result = predict_on_segment("UP14ST3546", "GR01-LOOP", 1)
        self.assertEqual(result["route_id"], "GR01")
        self.assertEqual(result["likely_next_stop"], "Surajpur")
        self.assertNotEqual(result["likely_destination"], "Noida Airport Bus Stop (Jewar)")


    def test_four_hour_context_uses_old_fixes_with_recency_decay(self):
        history = [dict(time=t, latitude=28.5, longitude=lon, speed=20)
                   for t,lon in [(0,77.4),(7200,77.4),(13800,77.5),(14400,77.5)]]
        def distance(lat,lon,index):
            return {"OLD": (5,False)} if lon < 77.45 else {"NEW": (5,False)}
        with patch("services.route_observations.catalogue", return_value=("v",{},[])), patch("services.route_observations.distances", side_effect=distance):
            support,recent = ds._route_context(history)
        self.assertGreater(support["OLD"],0)
        self.assertGreater(support["NEW"],support["OLD"])
        self.assertEqual(recent,{"NEW":2})

    def test_current_heading_does_not_reuse_old_trip_across_gap(self):
        history = [dict(time=t,latitude=28.5,longitude=lon,speed=s)
                   for t,lon,s in [(0,77.4,20),(60,77.401,20),(14400,77.41,0)]]
        bus=dict(bus_id="TEST",latitude=28.5,longitude=77.41,speed=0,vehicle_status="stationary",gps_age_seconds=4)
        result=update_bus_history(bus,history)
        self.assertIsNone(result["likely_towards"])
        self.assertIsNone(result["heading"])
        self.assertEqual(result["movement_status"],"stationary")
        self.assertEqual(result["history_minutes"],240)

    def test_return_direction_uses_latest_motion_not_four_hour_net_displacement(self):
        history=[dict(time=t,latitude=28.5,longitude=lon,speed=20)
                 for t,lon in [(0,77.40),(13800,77.42),(14340,77.421),(14400,77.420)]]
        bus=dict(bus_id="TEST",latitude=28.5,longitude=77.420,speed=20,vehicle_status="live",gps_age_seconds=4)
        result=update_bus_history(bus,history)
        self.assertAlmostEqual(result["heading"],270,delta=1)
        self.assertEqual(result["history_minutes"],240)


if __name__ == "__main__":
    unittest.main()
