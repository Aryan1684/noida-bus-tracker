const displayStop = (name, direction = "UP") => {
    if (/^Pari Chowk(?: \([^)]*\))?$/.test(name)) return "Pari Chowk Gol Chakkar";
    if (/^(Sulabh Shauchalay \(Chaar Murti\)|Chaar Murti \/ Gaur Chowk)/.test(name)) return "Chaar Murti / Gaur Chowk — " + direction;
    for(const base of ["Ek Murti Chowk","Surajpur Gol Chakkar","LG Gol Chakkar","P3 Gol Chakkar"]) if(name.startsWith(base)) return base+" — "+direction;
    return name;
};
const visibleIds=["Ek Murti","Expressway","G-R14","G-R17","N-R2","N-R8","R1","R2","R3","R4","R5","Via Vijay Nagar","Y-R26"];
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
    eligibleBus,
    observation,
    canAnimate,
    shortestTurn,
    stateOf,
    movementPath,
    matchRoad,
    makeLeg,
    poseAt,
    distance,
} from "../frontend/fleet-motion.mjs";
const network = JSON.parse(readFileSync(new URL("../frontend/assets/noida-network.json", import.meta.url)));
const now = Date.parse("2026-11-26T09:00:00Z");
const raw = {
    bus_id: "BUS-A",
    latitude: 28.5641,
    longitude: 77.3358,
    depot_name: " Noida Electric ",
    speed: 20,
    timestamp: "2026-11-26 14:30:00",
    gps_age_seconds: 0,
};

test("both electric depots remain visible beyond city limits and other vehicles fail closed", () => {
    assert.ok(eligibleBus(raw, network));
    assert.ok(
        eligibleBus(
            { ...raw, latitude: 28.4652, longitude: 77.508, depot_name: " greater  noida electric " },
            network,
        ),
    );
    for (const [latitude, longitude] of [[28.17556,77.605],[28.67,77.416],[28.6469,77.3168]])
        assert.ok(eligibleBus({...raw,latitude,longitude}));
    for (const patch of [
        { depot_name: "NOIDA" },
        { depot_name: "AGRA ELECTRIC" },
        { depot_name: null },
        { fuel_type: "Diesel" },
        { latitude: 91 },
        { latitude: null },
    ])
        assert.equal(eligibleBus({ ...raw, ...patch }, network), false);
});
test("stopped, stale, unknown time and repeated fixes cannot animate", () => {
    const latest = observation(raw, now);
    const prev = { ...latest, point: [77.3348, 28.5641], time: now - 30000 };
    assert.equal(stateOf(latest, now), "Moving");
    assert.ok(canAnimate(prev, latest, now));
    for (const fix of [
        { ...latest, stale: true },
        { ...latest, time: null },
        { ...latest, parked: true },
        { ...latest, time: prev.time },
        { ...latest, freshUntil: now - 1 },
    ])
        assert.equal(canAnimate(prev, fix, now), false);
    assert.equal(stateOf(observation({ ...raw, snapshot_age_seconds: 180 }, now), now), "Last known");
    assert.equal(stateOf(latest, now + 121000), "Last known");
    assert.equal(observation({ ...raw, timestamp: "2026-11-26T14:30:00Z" }, now).time, now);
    assert.equal(canAnimate(prev, { ...latest, point: [77.53, 28.55] }, now), false);
});
test("street interpolation preserves bends, distance and endpoints in either direction", () => {
    const a = [77.3, 28.5],
        corner = [77.301, 28.5],
        b = [77.301, 28.501],
        route = { paths: [[a, corner, b]] };
    for (const [from, to] of [
        [a, b],
        [b, a],
    ]) {
        const path = movementPath(from, to, route);
        assert.ok(path.includes(corner));
        const leg = makeLeg(path);
        assert.ok(distance(poseAt(leg, 0).point, from) < 0.001);
        assert.ok(distance(poseAt(leg, 1).point, to) < 0.001);
        assert.ok(distance(poseAt(leg, 0.5).point, corner) < 12);
    }
    assert.equal(shortestTurn(359, 2), 3);
    assert.equal(shortestTurn(1079, 2), 3);
    assert.equal(movementPath(a, [77.32, 28.55], null), null);
});

test("road matching accepts opposite travel, rejects cross streets, ambiguity and distant fixes", () => {
    const street=[[77.30,28.5],[77.31,28.5]],p=[77.305,28.50008];
    const hit=matchRoad(p,[street],270);
    assert.ok(distance(hit.point,[p[0],28.5])<0.1);
    assert.equal(Math.abs(shortestTurn(hit.heading,270)),0);
    assert.equal(matchRoad(p,[street],0),null);
    assert.equal(matchRoad([p[0],28.51],[street],90),null);
    assert.equal(matchRoad(p,[street,street.map(([x,y])=>[x,y+.00016])],90),null);
    assert.equal(movementPath(p,[77.3051,p[1]],null),null);
    assert.equal(movementPath(p,hit.point,{ paths: [street] }),null);
});

test("first observation prefers device north and accepts a saved travel bearing", () => {
    assert.equal(observation({ ...raw, gps_heading: 0, heading: 190 }, now).heading, 0);
    assert.equal(observation({ ...raw, gps_heading: 361, heading: "240" }, now).heading, 240);
    assert.equal(observation({ ...raw, heading: "   " }, now).heading, null);
});


test("Ek Murti display colour is consistent and distinct from D-Mart", async () => {
    const { EK_MURTI_COLOR, routeColors, selectedRouteColor } = await import("../frontend/route-colors.mjs");
    assert.equal(routeColors["Ek Murti"], EK_MURTI_COLOR);
    assert.equal(routeColors.R1, EK_MURTI_COLOR);
    assert.equal(selectedRouteColor("R1"), EK_MURTI_COLOR);
    assert.equal(selectedRouteColor("Ek Murti"), EK_MURTI_COLOR);
    assert.notEqual(routeColors["Via D-Mart"], EK_MURTI_COLOR);
    assert.equal(selectedRouteColor("R2"), "#f97316");
    assert.equal(routeColors.R2, "#f97316");
    assert.notEqual(routeColors.R2, routeColors.R1);
});


test("R1 and Ek Murti use the complete continuous 16-waypoint road-routed corridor", async () => {
    const { readFileSync } = await import("node:fs");
    const network = JSON.parse(readFileSync(new URL("../frontend/assets/noida-network.json", import.meta.url)));
    const geometry = JSON.parse(readFileSync(new URL("../Backend/services/ek_murti_route.json", import.meta.url)));
    const outbound = geometry.legs.flatMap((leg, i) => i ? leg.slice(1) : leg);
    assert.equal(geometry.waypoints.length, 16);
    assert.equal(geometry.legs.length, 15);
    assert.equal(geometry.return_geometry_verified, false);
    for (const id of ["R1", "Ek Murti"]) {
        const route = network.routes.find(r => r.id === id);
        assert.deepEqual(route.paths[0], outbound);
        assert.equal(route.paths.length, 2);
        assert.deepEqual(route.stops, geometry.waypoints.map(p => displayStop(p.name)));
        assert.equal(route.stops[0], "Botanical Garden (R1)");
        assert.equal(route.stops.at(-2), "P3 Gol Chakkar — UP");
        assert.equal(route.stops.at(-1), "Kasna Village (R1)");
    }
    geometry.legs.forEach((leg, i) => {
        assert.deepEqual(leg[0], geometry.waypoints[i].snapped);
        assert.deepEqual(leg.at(-1), geometry.waypoints[i+1].snapped);
    });
    assert.ok(outbound.length > 600);
    assert.ok(geometry.waypoints.every(p => p.offset_m <= 150));
});


test("screenshot refinements keep Sector 52 and Bisrakh on the through road", async () => {
    const g = JSON.parse(readFileSync(new URL("../Backend/services/ek_murti_route.json", import.meta.url)));
    const length = leg => leg.slice(1).reduce((n, p, i) => n + distance(leg[i], p), 0);
    assert.ok(length(g.legs[1]) < 1600, "no Sector 52 access U-turn");
    assert.ok(length(g.legs[2]) < 3400, "continue along Vikas Marg");
    assert.ok(length(g.legs[4]) > 2200, "preserve Ek Murti turnaround");
    assert.ok(g.confirmed_prefix_distance_m > 35000 && g.confirmed_prefix_distance_m < 39000);
    assert.deepEqual(g.legs[1].at(-1), g.legs[2][0]);
    assert.deepEqual(g.legs[6].at(-1), g.legs[7][0]);
});


test("only reviewed corridors have published geometry", () => {
    const network=JSON.parse(readFileSync(new URL("../frontend/assets/noida-network.json",import.meta.url)));
    const archive=JSON.parse(readFileSync(new URL("../docs/unverified-route-archive.json",import.meta.url)));
    assert.deepEqual(network.routes.filter(r=>r.paths.length>0).map(r=>r.id).sort(),visibleIds);
    assert.deepEqual(network.routes.find(r=>r.id==="R1").paths,network.routes.find(r=>r.id==="Ek Murti").paths);
    for(const route of archive.routes){
        const published=network.routes.find(r=>r.id===route.id);
        assert.ok(published);
        if(["R2","Expressway","R3","R4","R5","N-R8","Y-R26","G-R14","G-R17","N-R2"].includes(route.id)) {
            assert.equal(published.geometryStatus,"provisional_up_down");
            assert.equal(published.paths.length,2);
        } else if(route.id==="N-R9"){
            assert.equal(published.aliasOf,"G-R17");
        } else {
            assert.deepEqual(published.paths,[]);
            assert.equal(published.geometryStatus,"awaiting_confirmation");
        }
    }
    assert.equal(archive.routes.length,13);
});


test("R1 publishes separate UP and DOWN geometry without restoring unverified routes", () => {
    const down=JSON.parse(readFileSync(new URL("../Backend/services/ek_murti_down_route.json",import.meta.url)));
    const path=down.legs.flatMap((leg,i)=>i?leg.slice(1):leg);
    const route=network.routes.find(r=>r.id==="R1");
    assert.deepEqual(route.paths[1],path);
    assert.equal(down.geometry_verified,false);
    const names=down.waypoints.map(p=>p.display_name);
    assert.equal(names[0],"Kasna Village");
    assert.equal(names.at(-1),"Botanical Garden");
    assert.ok(names.indexOf("D-Mart Chowk")<names.indexOf("Ek Murti Chowk"));
    assert.ok(names.indexOf("Ek Murti Chowk")<names.indexOf("Chaar Murti after Ek Murti"));
    assert.ok(names.indexOf("Chaar Murti after Ek Murti")<names.indexOf("Sector 52 Metro Station"));
    for(let i=0;i<down.legs.length;i++){
        assert.deepEqual(down.legs[i][0],down.waypoints[i].snapped);
        assert.deepEqual(down.legs[i].at(-1),down.waypoints[i+1].snapped);
    }
    assert.equal(route.directions.length,2);
    assert.deepEqual(network.routes.filter(r=>r.paths.length>0).map(r=>r.id).sort(),visibleIds);
});


test("R1 centre-reference stops are shared by both directions and do not define route legs", () => {
    const up=JSON.parse(readFileSync(new URL("../Backend/services/ek_murti_route.json",import.meta.url)));
    const down=JSON.parse(readFileSync(new URL("../Backend/services/ek_murti_down_route.json",import.meta.url)));
    const refs=network.routeReferenceStops.R1;
    const r=network.routes.find(x=>x.id==="R1");
    assert.ok(Object.keys(refs).length>=21);
    assert.ok(r.directions.every(d=>d.stops.every(name=>refs[name])));
    assert.ok(down.distance_m < down.previous_distance_m - 3000);
    assert.equal(up.confirmed_prefix_coordinate_count,642);
    assert.equal(r.paths[0].length,715);
    for(const [name,ref] of Object.entries(refs)) {
        assert.deepEqual(network.stops[name],ref.coordinates);
        if(ref.method==="midpoint_of_directional_road_references") assert.ok(ref.direction_separation_m <= 120);
    }
    const u=up.waypoints.find(p=>p.name==="Sector 52 Metro Station").snapped;
    const d=down.waypoints.find(p=>p.display_name==="Sector 52 Metro Station").snapped;
    assert.deepEqual(refs["Sector 52 Metro Station"].coordinates,u.map((v,i)=>+((v+d[i])/2).toFixed(6)));
    assert.notDeepEqual(refs["Sector 52 Metro Station"].coordinates,u);
    assert.notDeepEqual(refs["Sector 52 Metro Station"].coordinates,d);
    assert.ok(down.legs.flat().some(p=>p[0]===77.43511&&p[1]===28.592572),"D-Mart turnaround control point preserved");
    assert.ok(!down.legs.flat().some(p=>p[0]===77.452938&&p[1]===28.599615),"Unwanted Ek Murti DOWN turnaround removed");
    assert.ok(down.ek_murti_correction.removed_distance_m>1000);
});


test("UP extends the unchanged confirmed P3 prefix to the exact DOWN Kasna terminal",()=>{
    const up=JSON.parse(readFileSync(new URL("../Backend/services/ek_murti_route.json",import.meta.url)));
    const down=JSON.parse(readFileSync(new URL("../Backend/services/ek_murti_down_route.json",import.meta.url)));
    const route=network.routes.find(r=>r.id==="R1");
    const terminal=network.stops["Kasna Village (R1)"];
    assert.equal(up.confirmed_prefix_waypoints,15);
    assert.equal(up.confirmed_prefix_coordinate_count,642);
    assert.deepEqual(route.paths[0][641],up.waypoints[14].snapped);
    assert.deepEqual(route.paths[0].at(-1),terminal);
    assert.deepEqual(route.paths[1][0],terminal);
    assert.deepEqual(up.legs.at(-1)[0],up.legs.at(-2).at(-1));
    assert.deepEqual(up.legs.at(-1).at(-1),down.legs[0][0]);
    assert.equal(route.directions[0].stops.at(-1),"Kasna Village (R1)");
    assert.equal(route.directions[1].stops[0],"Kasna Village (R1)");
    assert.ok(up.extension.distance_m>4000&&up.extension.distance_m<5000);
    assert.equal(up.extension.geometry_verified,false);
});


test("orange Jewar uses the user-specified corridor without the Ek Murti loop",()=>{
    const route=network.routes.find(r=>r.id==="R2");
    const g=JSON.parse(readFileSync(new URL("../Backend/services/jewar_route.json",import.meta.url)));
    assert.deepEqual(route.paths[0],g.legs.flatMap((leg,i)=>i?leg.slice(1):leg));
    assert.equal(route.stops.at(-1),"Noida International Airport");
    assert.ok(route.stops.includes("Chaar Murti / Gaur Chowk — UP"));
    assert.ok(!route.stops.includes("Ek Murti Chowk"));
    assert.equal(g.geometry_verified,false);
    for(const stop of route.stops) assert.ok(network.stops[stop]);
    assert.ok(g.waypoints.at(-1).offset_m<150);
});


test("Jewar DOWN uses ordered reverse stops, independent road legs and identical airport endpoint",()=>{
    const route=network.routes.find(r=>r.id==="R2");
    const up=JSON.parse(readFileSync(new URL("../Backend/services/jewar_route.json",import.meta.url)));
    const down=JSON.parse(readFileSync(new URL("../Backend/services/jewar_down_route.json",import.meta.url)));
    assert.equal(route.paths.length,2);
    assert.deepEqual(route.paths[1],down.legs.flatMap((leg,i)=>i?leg.slice(1):leg));
    assert.deepEqual(route.paths[0].at(-1),route.paths[1][0]);
    assert.deepEqual(network.stops["Noida International Airport"],route.paths[1][0]);
    assert.deepEqual(down.waypoints.map(w=>w.display_name),[...up.waypoints].reverse().map(w=>w.display_name));
    assert.deepEqual(route.directions[1].stops,[...route.stops].reverse().map(name=>displayStop(name,"DOWN")));
    assert.equal(down.geometry_verified,false);
    assert.ok(down.distance_m<75000 && down.distance_m>60000);
    assert.ok(down.previous_candidate_distance_m-down.distance_m>25000);
    for(let i=0;i<down.legs.length;i++) {
        assert.deepEqual(down.legs[i][0],down.waypoints[i].snapped);
        assert.deepEqual(down.legs[i].at(-1),down.waypoints[i+1].snapped);
    }
});


test("direct Expressway uses independent road legs and shared midpoint references",()=>{
    const route=network.routes.find(r=>r.id==="Expressway");
    const g=JSON.parse(readFileSync(new URL("../Backend/services/expressway_route.json",import.meta.url)));
    assert.deepEqual(route.paths,[g.up,g.down].map(d=>d.legs.flatMap((leg,i)=>i?leg.slice(1):leg)));
    assert.deepEqual(route.paths[0].at(-1),route.paths[1][0]);
    assert.deepEqual(route.paths[0][0],route.paths[1].at(-1));
    assert.ok(route.stops.includes("Advant Sector 142"));
    assert.ok(!route.stops.some(s=>/Ek Murti|D-Mart/.test(s)));
    assert.deepEqual(route.directions[1].stops,[...route.stops].reverse().map(name=>displayStop(name,"DOWN")));
    for(const d of [g.up,g.down]) {
        assert.ok(d.distance_m>20000&&d.distance_m<30000);
        assert.equal(d.geometry_verified,false);
        d.legs.forEach((leg,i)=>{
            assert.deepEqual(leg[0],d.waypoints[i].snapped);
            assert.deepEqual(leg.at(-1),d.waypoints[i+1].snapped);
        });
    }
    route.stops.forEach((name,i)=>{
        const a=g.up.waypoints[i].snapped,b=g.down.waypoints.at(-1-i).snapped;
        if(name!=="Pari Chowk Gol Chakkar") assert.deepEqual(network.stops[name],a.map((v,j)=>+((v+b[j])/2).toFixed(7)));
    });
});

test("Expressway green differs from R1 and R2 in both palettes",async()=>{
    const {routeColors,selectedRouteColor}=await import("../frontend/route-colors.mjs");
    assert.equal(routeColors.Expressway,"#16a34a");
    assert.equal(selectedRouteColor("Expressway"),routeColors.Expressway);
    assert.notEqual(routeColors.Expressway,routeColors.R1);
    assert.notEqual(routeColors.Expressway,routeColors.R2);
});


test("Phase 2 UP/DOWN use continuous road geometry and shared reference stops",async()=>{
    const route=network.routes.find(r=>r.id==="R3");
    const g=JSON.parse(readFileSync(new URL("../Backend/services/phase2_route.json",import.meta.url)));
    assert.deepEqual(route.paths,[g.up,g.down].map(d=>d.legs.flatMap((leg,i)=>i?leg.slice(1):leg)));
    assert.deepEqual(route.paths[0].at(-1),route.paths[1][0]);
    assert.deepEqual(route.paths[0][0],route.paths[1].at(-1));
    assert.deepEqual(route.directions[1].stops,[...route.stops].reverse().map(name=>displayStop(name,"DOWN")));
    for(const d of [g.up,g.down]) {
        assert.ok(d.distance_m>20000&&d.distance_m<30000);
        assert.equal(d.geometry_verified,false);
        d.legs.forEach((leg,i)=>{
            assert.deepEqual(leg[0],d.waypoints[i].snapped);
            assert.deepEqual(leg.at(-1),d.waypoints[i+1].snapped);
        });
    }
    assert.ok(route.stops.includes("Noida Phase 2"));
    const {routeColors,selectedRouteColor}=await import("../frontend/route-colors.mjs");
    assert.equal(selectedRouteColor("R3"),"#0891b2");
    assert.equal(new Set(["R1","R2","Expressway","R3"].map(id=>routeColors[id])).size,4);
});


test("R3 bypasses the lower Vishwakarma Road loops at the confirmed flyover",()=>{
    const g=JSON.parse(readFileSync(new URL("../Backend/services/phase2_route.json",import.meta.url)));
    for(const d of [g.up,g.down]) {
        const c=d.flyover_correction;
        assert.ok(c.removed_distance_m>700);
        assert.ok(d.legs.some(leg=>leg.some((p,i)=>i+1<leg.length&&JSON.stringify(p)===JSON.stringify(c.from)&&JSON.stringify(leg[i+1])===JSON.stringify(c.to))));
    }
});

test("Vijay Nagar highway route has independent continuous paths and distinct colour",async()=>{
    const r=network.routes.find(r=>r.id==="Via Vijay Nagar");
    const g=JSON.parse(readFileSync(new URL("../Backend/services/vijay_route.json",import.meta.url)));
    assert.deepEqual(r.paths,[g.up,g.down].map(d=>d.legs.flatMap((leg,i)=>i?leg.slice(1):leg)));
    assert.deepEqual(r.paths[0].at(-1),r.paths[1][0]);
    assert.deepEqual(r.directions[1].stops,[...r.stops].reverse().map(name=>displayStop(name,"DOWN")));
    assert.ok(r.stops.includes("Vijay Nagar (NE-3 / NH-9)"));
    assert.ok(!r.stops.includes("Ek Murti Chowk"));
    for(const d of [g.up,g.down]) {
        assert.equal(d.geometry_verified,false);
        d.legs.forEach((leg,i)=>{
            assert.deepEqual(leg[0],d.waypoints[i].snapped);
            assert.deepEqual(leg.at(-1),d.waypoints[i+1].snapped);
        });
    }
    const {routeColors,selectedRouteColor}=await import("../frontend/route-colors.mjs");
    assert.equal(selectedRouteColor("Via Vijay Nagar"),"#dc2626");
    assert.equal(new Set(["R1","R2","Expressway","R3","Via Vijay Nagar"].map(id=>routeColors[id])).size,5);
});


test("single Pari Chowk roundabout pin and two directional Chaar Murti reference pins",()=>{
    const n=JSON.parse(readFileSync(new URL("../frontend/assets/noida-network.json",import.meta.url)));
    assert.deepEqual(Object.keys(n.stops).filter(k=>/^Pari Chowk/.test(k)),["Pari Chowk Gol Chakkar"]);
    const sides=["Chaar Murti / Gaur Chowk — UP","Chaar Murti / Gaur Chowk — DOWN"];
    assert.equal(Object.keys(n.stops).filter(k=>/Chaar Murti/.test(k)).length,4);
    assert.ok(sides.every(name=>n.stops[name]));
    assert.notDeepEqual(n.stops[sides[0]],n.stops[sides[1]]);
    for(const id of ["R1","R2","Ek Murti","Via Vijay Nagar"]){
        const r=n.routes.find(r=>r.id===id);
        for(let i=0;i<2;i++){
            assert.ok(r.directions[i].stops.includes(sides[i]));
            assert.ok(r.directions[i].stops.includes("Pari Chowk Gol Chakkar"));
        }
    }
    const v=n.routes.find(r=>r.id==="Via Vijay Nagar");
    assert.ok(v.stops.includes("Gaur City 2 (Taj Highway)"));
    assert.ok(v.paths.flat().some(([x,y])=>x<77.417 && y>28.62 && y<28.635));
    assert.ok(!v.paths.flat().some(([x,y])=>x>77.44 && y>28.61));
});


test("roundabout terminal paths share the exact mapped ring and no terminal local-street spur",()=>{
    const pin=network.stops["Pari Chowk Gol Chakkar"];
    assert.deepEqual(pin,[77.510913,28.465218]);
    for(const id of ["Via Vijay Nagar","R3","Expressway"]){
        const r=network.routes.find(r=>r.id===id);
        assert.deepEqual(r.paths[0].at(-1),pin);
        assert.deepEqual(r.paths[1][0],pin);
        assert.ok(!r.paths.flat().some(([x,y])=>x===77.507563&&y===28.465359));
    }
    for(const [name,g] of Object.entries(network.roundaboutApproaches)){
        assert.equal(g.pins.length,name==="Pari Chowk Gol Chakkar"?1:4);
        assert.ok(g.pins.every(p=>network.stops[p]));
        assert.equal(new Set(g.pins.map(p=>JSON.stringify(network.stops[p]))).size,g.pins.length);
    }
});

test("new public corridor previews use continuous independently routed road legs",()=>{
    for(const [id,file] of [["R4","ghaziabad_route"],["R5","anand_vihar_route"],["N-R8","airport_city_centre_route"],["Y-R26","airport_city_centre_route"]]){
        const r=network.routes.find(r=>r.id===id);
        const g=JSON.parse(readFileSync(new URL("../Backend/services/"+file+".json",import.meta.url)));
        assert.deepEqual(r.paths,[g.up,g.down].map(d=>d.legs.flatMap((leg,i)=>i?leg.slice(1):leg)));
        for(const d of [g.up,g.down]) d.legs.forEach((leg,i)=>{
            assert.deepEqual(leg[0],d.waypoints[i].snapped);
            assert.deepEqual(leg.at(-1),d.waypoints[i+1].snapped);
        });
        assert.ok(r.directions.every(d=>d.stops.every(name=>network.stops[name])));
    }
    assert.equal(network.routes.find(r=>r.id==="Y-R26").aliasOf,"N-R8");
});


test("R3 Surajpur UP shares R1 main-road bypass rather than the town spur",()=>{
    const g=JSON.parse(readFileSync(new URL("../Backend/services/phase2_route.json",import.meta.url)));
    const r1=JSON.parse(readFileSync(new URL("../Backend/services/ek_murti_route.json",import.meta.url)));
    const a=g.up.legs[6],b=g.up.legs[7],c=r1.legs[9],d=r1.legs[10];
    const joinA=g.up.surajpur_correction.from,joinB=g.up.surajpur_correction.to;
    const index=(p,q)=>p.findIndex(v=>JSON.stringify(v)===JSON.stringify(q));
    assert.deepEqual(a.slice(index(a,joinA)),c.slice(index(c,joinA)));
    assert.deepEqual(b.slice(0,index(b,joinB)+1),d.slice(0,index(d,joinB)+1));
    assert.deepEqual(g.up.waypoints[7].snapped,c.at(-1));
    assert.ok(g.up.surajpur_correction.removed_distance_m>0);
    assert.deepEqual(g.down.legs[1].slice(-15),r1Down().legs[4].slice(-15));
    function r1Down(){return JSON.parse(readFileSync(new URL("../Backend/services/ek_murti_down_route.json",import.meta.url)));}
});

test("map and search exclude inactive and off-corridor pins but retain served stops",async()=>{
    const {visibleStopEntries}=await import("../frontend/fleet-view.mjs");
    const visible=new Map(visibleStopEntries(network));
    for(const name of ["Galgotias University","Dankaur","Surajpur Collectorate","Surajpur Gol Chakkar — East approach"]) assert.ok(!visible.has(name),name);
    for(const name of ["Pari Chowk Gol Chakkar","Surajpur Gol Chakkar — UP","Surajpur Gol Chakkar — DOWN","Advant Sector 142","Noida International Airport"]) assert.ok(visible.has(name),name);
    assert.ok(visible.size<Object.keys(network.stops).length);
    const synthetic={routes:[{paths:[[[77,28],[77.01,28]]],stops:["near","far"]},{paths:[],stops:["inactive"]}],stops:{near:[77.005,28.0001],far:[77.005,28.001],inactive:[77.005,28],approach:[77.006,28]},roundaboutApproaches:{test:{pins:["approach"]}}};
    assert.deepEqual(visibleStopEntries(synthetic).map(([name])=>name),["near"]);
    const served = new Set(network.routes.filter(r=>r.paths.some(p=>p.length>1)).flatMap(r=>[...r.stops,...(r.directions||[]).flatMap(d=>d.stops)]));
    assert.ok([...visible.keys()].every(name=>served.has(name)));
    for (const group of Object.values(network.roundaboutApproaches)) {
        for (const name of group.pins) if (!served.has(name)) assert.ok(!visible.has(name),name);
    }
    for (const side of ["UP","DOWN"]) assert.ok(visible.has("Ek Murti Chowk — "+side));
});


test("all route consumers share current mapped geometry, palette, aliases and stops",async()=>{
    const {mappedRoutes,mappedRoute,routeColor,visibleStopEntries}=await import("../frontend/fleet-catalogue.mjs");
    const {routeColors}=await import("../frontend/route-colors.mjs");
    assert.deepEqual(mappedRoutes(network).map(r=>r.id).sort(),["Expressway","G-R14","G-R17","N-R2","N-R8","R1","R2","R3","R4","R5","Via Vijay Nagar"]);
    assert.equal(mappedRoute(network,"Ek Murti").id,"R1");
    assert.equal(mappedRoute(network,"Y-R26").id,"N-R8");
    assert.equal(mappedRoute(network,"GR01"),null);
    assert.equal(mappedRoute(network,"unknown"),null);
    for (const r of mappedRoutes(network)) {
        assert.equal(routeColor(r),routeColors[r.id]);
        assert.equal(r.paths.length,2);
    }
    assert.equal(visibleStopEntries(network).length,49);
    assert.ok(visibleStopEntries(network).every(([name])=>!name.endsWith("North approach")&&!name.endsWith("East approach")));
    const page=readFileSync(new URL("../frontend/index.html",import.meta.url),"utf8");
    assert.match(page,/id="nearbyRoutesBtn"/);
    assert.match(page,/id="nearbyRouteSelect"/);
    assert.match(page,/fleet.html\?tab=routes/);
});

test("Nearby tracking takes precedence over optional app poster and download stays accessible",()=>{
    const page=readFileSync(new URL("../frontend/index.html",import.meta.url),"utf8");
    const css=readFileSync(new URL("../frontend/departure.css",import.meta.url),"utf8");
    const tracker=page.indexOf('id="busMap"'), guide=page.indexOf('class="info-grid finder-guide"');
    const poster=page.indexOf('class="beta-launch beta-launch-bottom"');
    assert.ok(tracker>0 && guide>tracker && poster>guide && poster<page.indexOf("</main>"));
    assert.equal((page.match(/class="beta-launch beta-launch-bottom"/g)||[]).length,1);
    assert.match(page,/id="appComingSoonBtn"[^>]*aria-haspopup="dialog"/);
    assert.match(page,/class="beta-nav-label">Download app/);
    assert.match(page,/<details class="beta-verification">/);
    const manifest=JSON.parse(readFileSync(new URL("../frontend/downloads/android.json",import.meta.url),"utf8"));
    const direct=manifest.apk_path||"/downloads/noida-bus-tracker.apk";
    const links=Array.from(page.matchAll(/data-beta-download href="([^"]+)"/g),m=>m[1]);
    assert.deepEqual(links,[direct,direct]);
    assert.match(css,/@media \(max-width: 700px\)/);
    assert.match(css,/\.beta-launch\.beta-launch-bottom/);
});

test("place search uses mapped stops and regional ranking without route suggestions",async()=>{
    const {localSearch,mergeSearch,normalizeSearch}=await import("../frontend/place-search.mjs");
    assert.equal(normalizeSearch("char murti chok"),"char murti chowk");
    assert.ok(localSearch(network,"R1").every(r=>r.kind!=="route"));
    assert.ok(localSearch(network,"Y-R26").every(r=>r.kind!=="route"));
    assert.ok(localSearch(network,"char murti chok").some(r=>r.kind==="stop"&&r.name.includes("Chaar Murti")));
    assert.ok(localSearch(network,"Botanical Garden").every(r=>r.kind!=="route"));
    assert.ok(localSearch(network,"Botanical Garden").some(r=>r.kind==="stop"));
    assert.equal(localSearch(network,"GR01").filter(r=>r.kind==="route").length,0);
    const remote=[{name:"Char Murti, Rajasthan",latitude:25.1,longitude:76.4},{name:"Mohan Nagar, Ghaziabad",latitude:28.67,longitude:77.4},{name:"Sector 62, Noida",latitude:28.62,longitude:77.37}];
    assert.deepEqual(mergeSearch([],remote,"sector 62").map(r=>r.name),["Sector 62, Noida","Mohan Nagar, Ghaziabad"]);
});

test("misspelled places return close matches without guessing sector or route numbers",async()=>{
    const {localSearch,searchScore,editDistance}=await import("../frontend/place-search.mjs");
    for(const [query,expected] of [["botenical garden","Botanical Garden"],["botnical garden","Botanical Garden"],["botanical gardn","Botanical Garden"],["parri chowk","Pari Chowk"],["surajpr","Surajpur"],["kasna vilage","Kasna Village"]]){
        const results=localSearch(network,query);
        assert.ok(results.some(r=>r.kind==="stop"&&r.name.includes(expected)),query);
        assert.ok(results.every(r=>r.kind!=="route"),query);
        assert.ok(results.some(r=>r.subtitle.includes("Closest match")),query);
    }
    assert.equal(editDistance("gardne","garden"),1);
    assert.equal(searchScore("sector 6",["Sector 62"]),Infinity);
    assert.equal(searchScore("sector 62",["Sector 52"]),Infinity);
    assert.equal(searchScore("R9",["R1"]),Infinity);
    assert.equal(localSearch(network,"zzzzq").length,0);
    assert.ok(localSearch(network,"R1").every(r=>r.kind!=="route"));
});

test("G-R14 serves Gaur Yamuna City on both expressway carriageways without a diversion",async()=>{
    const {visibleStopEntries,mappedRoute}=await import("../frontend/fleet-catalogue.mjs");
    const route=mappedRoute(network,"G-R14");
    const stop="Gaur Yamuna City";
    const [lon,lat]=network.stops[stop];
    assert.ok(visibleStopEntries(network).some(([name])=>name===stop));
    assert.ok(lat<network.stops.Dankaur[1] && lat>28.299 && lat<28.313);
    for(const i of [0,1]){
        const stops=route.directions[i].stops;
        const ordered=["Vijay Nagar","Chaar Murti","Ace City","Sarin Farm","Surajpur","Jagat Farm",
            "Pari Chowk Gol Chakkar","Galgotia University",stop,"Noida International Airport"];
        if(i) ordered.reverse();
        assert.deepEqual(stops.filter(s=>ordered.some(prefix=>s.startsWith(prefix)))
            .map(s=>ordered.find(prefix=>s.startsWith(prefix))),ordered);
        const approach=mappedRoute(network,"Via Vijay Nagar").paths[i];
        const trunk=mappedRoute(network,"N-R8").paths[i];
        const pin=approach[i?0:approach.length-1];
        const j=trunk.findIndex(([x,y])=>x===pin[0]&&y===pin[1]);
        assert.ok(j>0);
        const path=route.paths[i];
        const n=path.length-(i?j:trunk.length-j-1);
        assert.deepEqual(path,i?[...trunk.slice(0,j),...approach.slice(0,n)]
            :[...approach.slice(-n),...trunk.slice(j+1)]);
        assert.ok(path.some(([x,y],k)=>{
            if(!k) return false;
            const [a,b]=path[k-1];
            return (y-lat)*(b-lat)<=0 && Math.abs(a+(x-a)*(lat-b)/(y-b)-lon)*98000<15;
        }));
    }
});
