"""Fetch independently routed OSM road geometry through the user-confirmed waypoints.
Read-only; does not alter production files. Reject far snaps and invalid routes.
"""
import json, math, urllib.request, urllib.parse, pathlib

root=pathlib.Path(__file__).resolve().parents[1]
points=json.loads((root/"frontend/assets/ek-murti-waypoints.json").read_text())["waypoints"]

def gap(a,b):
    return math.hypot((a[0]-b[0])*97780,(a[1]-b[1])*111190)

def route(waypoints, continue_straight=False, min_lat=28.2):
    coords=";".join(",".join(map(str,p["coordinates"])) for p in waypoints)
    query=urllib.parse.urlencode({"overview":"full","geometries":"geojson","steps":"false","alternatives":"false","continue_straight":"true" if continue_straight else "false"})
    for server in ("https://routing.openstreetmap.de/routed-car","https://router.project-osrm.org"):
        try:
            request=urllib.request.Request(server+"/route/v1/driving/"+coords+"?"+query,headers={"User-Agent":"NoidaBusTracker/1.0 route verification"})
            with urllib.request.urlopen(request,timeout=25) as response:
                result=json.load(response)
            if result.get("code")!="Ok":raise ValueError("Routing response not OK")
            r=result["routes"][0]
            snapped=result["waypoints"]
            if len(snapped)!=len(waypoints):raise ValueError("Waypoint count")
            offsets=[round(gap(a["coordinates"],b["location"]),1) for a,b in zip(waypoints,snapped)]
            if max(offsets)>150:raise ValueError("A waypoint snaps over 150m away")
            path=r["geometry"]["coordinates"]
            if len(path)<len(waypoints) or any(not(77.2<x<77.8 and min_lat<y<28.9) for x,y in path):raise ValueError("Invalid geometry")
            if len(r["legs"])!=len(waypoints)-1:raise ValueError("Unexpected leg count")
            if any(gap(a,b)>1800 for a,b in zip(path,path[1:])):raise ValueError("Discontinuous route")
            return {"provider":server,"distance_m":r["distance"],"offsets_m":offsets,"path":path,"snapped":[w["location"] for w in snapped]}
        except Exception as e:
            print("Routing attempt failed:",server,type(e).__name__,str(e)[:180],flush=True)
    raise RuntimeError("No road geometry could be validated")

if __name__=="__main__":
    # Ordinary stop pins are not routing constraints. These are road vertices on
    # the previously obtained DOWN corridor. The two turnaround regions are
    # explicitly retained, while other stops will be projected afterwards.
    anchors = [
        ("Kasna", [77.513178,28.429209]),
        ("P3 approach", [77.523621,28.454205]),
        ("Pari through road", [77.508339,28.468303]),
        ("LG approach", [77.489235,28.493399]),
        ("Surajpur through road", [77.470227,28.515616]),
        ("Sarin corridor", [77.472298,28.526572]),
        ("Ace City through road", [77.454206,28.560483]),
        ("Bisrakh through road", [77.440123,28.584867]),
        ("D-Mart northbound approach", [77.435247,28.591801]),
        ("D-Mart turnaround reference", [77.43511,28.592572]),
        ("D-Mart southbound departure", [77.436545,28.590644]),
        ("Ek Murti approach", [77.450393,28.602643]),
        ("Ek Murti turnaround", [77.452938,28.599615]),
        ("Ek Murti westbound departure", [77.44703,28.604484]),
        ("Chaar Murti westbound", [77.426553,28.604013]),
        ("Parthala corridor", [77.400696,28.597575]),
        ("Sector 52 through road", [77.371988,28.586547]),
        ("Sector 34 through road", [77.362807,28.579587]),
        ("Botanical Garden", [77.3347,28.564491]),
    ]
    points = [{"name":name,"coordinates":coord} for name,coord in anchors]
    # Route only the new UP extension; never recalculate the approved UP prefix.
    up=json.loads((root/"Backend/services/ek_murti_route.json").read_text())
    down=json.loads((root/"Backend/services/ek_murti_down_route.json").read_text())
    extension=[
        {"name":"Existing UP P3 endpoint","coordinates":up["waypoints"][up.get("confirmed_prefix_waypoints",len(up["waypoints"]))-1]["snapped"]},
        {"name":"Kasna common terminal","coordinates":down["waypoints"][0]["snapped"]},
    ]
    result=route(extension, continue_straight=True)
    print("EK_MURTI_EXTENSION_RESULT="+json.dumps(result,separators=(",",":")),flush=True)
