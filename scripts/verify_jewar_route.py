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

# DOWN: route independently along the reverse corridor, using the already
# road-aligned R1 westbound references rather than forcing POI-side U-turns.
# Airport access and the exact bus return alignment require preview review.
down_controls=[
    ("Airport shared road endpoint",[77.597214,28.171085]),
    ("Akash northbound expressway",[77.537916,28.364977]),
    ("Pari Chowk northbound through road",[77.508339,28.468303]),
    ("Knowledge Park through road",[77.498568,28.480698]),
    ("LG approach",[77.489235,28.493399]),
    ("Surajpur through road",[77.470227,28.515616]),
    ("Sarin corridor",[77.472298,28.526572]),
    ("Ace City through road",[77.454206,28.560483]),
    ("Bisrakh through road",[77.440123,28.584867]),
    ("D-Mart northbound through road",[77.435247,28.591801]),
    ("Chaar Murti westbound",[77.426553,28.604013]),
    ("Parthala corridor",[77.400696,28.597575]),
    ("Sector 52 through road",[77.371988,28.586547]),
    ("Sector 34 through road",[77.362807,28.579587]),
    ("Botanical Garden road endpoint",[77.3347,28.564491]),
]
down=route([{"name":name,"coordinates":coord} for name,coord in down_controls],continue_straight=True,min_lat=28.1)
print("JEWAR_DOWN_RESULT="+json.dumps(down,separators=(",",":")),flush=True)
