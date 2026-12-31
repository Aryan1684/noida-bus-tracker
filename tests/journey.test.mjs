import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {journey,matchedDirection,roadLeg,roadPoint} from "../frontend/journey.mjs";
import {lines} from "../frontend/direct-trips.mjs?v=3";
import {poseAt,makeLeg} from "../frontend/fleet-motion.mjs";

const network=JSON.parse(readFileSync(new URL("../frontend/assets/noida-network.json",import.meta.url)));
const bus={gps_age_seconds:10,gps_fix_time:1000,matched_route_id:"N-R01-BOTANICAL-OUT",
    route_match_confidence:"high",enrichment_status:"complete",speed:24};
const dir=matchedDirection(network,bus);
function fixture(path) {
    const leg=makeLeg(path);
    const sample=time=>{
        const [longitude,latitude]=poseAt(leg,(2000+(time-1000)*6)/leg.length).point;
        return {longitude,latitude,time};
    };
    return {...bus,...sample(1000),speed_history:[820,880,940].map(sample)};
}
test("road distance estimates advance in stop order",()=>{
    const b=fixture(dir.path);
    const t=journey(network,dir,b);
    assert.ok(t.speed>20 && t.speed<25);
    assert.ok(t.next>0 && t.rows[t.next].eta.endsWith("min"));
    assert.ok(t.rows.slice(0,t.next).every(s=>!s.eta));
    assert.ok(journey(network,dir,{...b,speed_history:[]}).rows.every(s=>!s.eta));
});
test("stale, uncertain, conflicting or off-road data cannot create a timeline",()=>{
    const b=fixture(dir.path);
    assert.equal(journey(network,dir,{...b,gps_age_seconds:120}),null);
    assert.equal(journey(network,dir,{...b,latitude:29}),null);
    assert.equal(matchedDirection(network,{...b,route_match_confidence:"low"}),null);
    assert.equal(matchedDirection(network,{...b,route_id:"R2"}),null);
    assert.equal(matchedDirection(network,{...b,enrichment_status:"pending"}),null);
});
test("catalogue stops stay in direction order on all mapped paths",()=>{
    for(const line of lines(network)){
        const d={...line,routeId:line.id,confidence:"high"};
        const t=journey(network,d,{...fixture(line.path),speed_history:[]});
        assert.deepEqual(t.rows.map(r=>r.name),line.stops.map(s=>s.name));
    }
});
test("marker follows a bend, stops at the fix and rejects reverse or distant legs",()=>{
    const a=[77.4,28.5], corner=[77.401,28.5], b=[77.401,28.501];
    const d={path:[a,corner,b],confidence:"high"};
    const leg=roadLeg(a,b,d);
    assert.equal(roadPoint(leg,.5)[0],corner[0]);
    assert.deepEqual(roadPoint(leg,1),b);
    assert.equal(roadLeg(b,a,d),null);
    assert.equal(roadLeg([77,28],b,d),null);
});

test("passing times require GPS on both sides and an unbroken history",async()=>{
    const {project}=await import("../frontend/direct-trips.mjs?v=3");
    const {ist}=await import("../frontend/journey.mjs");
    const leg=makeLeg(dir.path);
    const km=project(dir.path,network.stops["Jagat Farm"]).km;
    function sample(time){
        const [longitude,latitude]=poseAt(leg,(km*1000+(time-970)*6)/leg.length).point;
        return {time,latitude,longitude};
    }
    const b={...bus,...sample(1000),speed_history:[820,880,940].map(sample)};
    const trip=journey(network,dir,b);
    assert.ok(Math.abs(trip.rows[trip.next-1].passed-970)<5);
    assert.ok(trip.rows[trip.next].arrival>1000);
    assert.equal(ist(0),"5:30 AM");
    const gap=journey(network,dir,{...b,speed_history:[sample(760)]});
    assert.equal(gap.rows[gap.next-1].passed,undefined);
});
