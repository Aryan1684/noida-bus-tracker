"""Resolve Jewar UP road alignment for preview; no production writes."""
import json
from verify_ek_murti_route import route, root

source=json.loads((root/"frontend/assets/jewar-route-waypoints.json").read_text())
points=source["waypoints"]
# Keep stop reference locations independent from route selection. Use known
# through-road controls from the approved R1 corridor instead of POI pins.
controls=[
    points[0],points[1],points[2],points[3],
    {"name":"Chaar Murti through junction","coordinates":[77.427793,28.604045]},
    {"name":"D-Mart through road","coordinates":[77.436545,28.590644]},
    {"name":"Bisrakh through road","coordinates":[77.441297,28.583312]},
    points[7],points[8],points[9],points[10],points[11],points[12],
    points[13],points[14],
]
result=route(controls,continue_straight=True,min_lat=28.1)
print("JEWAR_ROUTE_RESULT="+json.dumps(result,separators=(",",":")),flush=True)
