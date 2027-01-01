import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {busTimeline,journey,matchedDirection,roadLeg,roadPoint} from "../frontend/journey.mjs";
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
test("uncertain, conflicting or off-road data cannot create a timeline",()=>{
    const b=fixture(dir.path);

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

test("stops persist while parked or delayed and estimates resume on a fresh fix",()=>{
    const b={...fixture(dir.path),bus_id:"TEST"};
    const live=busTimeline(network,b,"Moving");
    assert.ok(live.rows.some(row=>row.arrival));
    for (const [status,change] of [["Stationary",{speed:0}],["Last known",{}],
        ["Moving",{gps_age_seconds:120}],["Moving",{snapshot_stale:true}],
        ["Last known",{matched_route_id:null,enrichment_status:"pending"}]]) {
        const trip=busTimeline(network,{...b,...change},status);
        assert.deepEqual(trip.rows.map(s=>s.name),live.rows.map(s=>s.name));
        assert.ok(trip.rows.slice(trip.next).every(s=>s.arrival && s.eta.endsWith(" min")));
        assert.ok(trip.state);
    }
    assert.ok(busTimeline(network,b,"Moving").speed);
    assert.equal(busTimeline(network,{...b,route_id:"R4",matched_route_id:null,speed_history:[]},"Stationary").next,-1);
});

test("unmapped bus keeps a GPS timeline bounded to 90 minutes",()=>{
    const b={...fixture(dir.path),matched_route_id:null,gps_fix_time:10000,gps_age_seconds:120};
    b.speed_history=[4719,4720,6200,10001].map(time=>({time,latitude:28.5,longitude:77.3}));
    const trip=busTimeline(network,b,"Last known");
    assert.equal(trip.next,-1);
    assert.deepEqual(trip.points.map(p=>p.time),[6200,4720]);
    assert.deepEqual(busTimeline(null,{...b,speed_history:null},"Last known").points,[]);
});

test("a stopped bus counts down two minutes across polls and extends until movement",()=>{
    const b={...fixture(dir.path),bus_id:"ROLL",vehicle_status:"stationary",speed:0};
    const at=(t)=>busTimeline(network,b,"Stationary",true,t);
    const first=at(1000);
    const next=first.next;
    assert.equal(at(1060).rows[next].arrival,first.rows[next].arrival);
    assert.equal(at(1120).rows[next].arrival,first.rows[next].arrival+120);
    assert.equal(at(1360).rows[next].arrival,first.rows[next].arrival+360);
    const live=busTimeline(network,{...b,vehicle_status:"live",speed:24},"Moving",true,1361);
    assert.ok(live.speed);
    assert.equal(at(1362).rows[next].model.stopStart,1362);
});

test("delayed clocks keep rolling even without newer GPS readings",()=>{
    const bus={...fixture(dir.path),bus_id:"DELAY",gps_age_seconds:240,is_stale:true,speed_history:[]};
    const first=busTimeline(network,bus,"Last known",true,1240);
    const later=busTimeline(network,bus,"Last known",true,1300);
    assert.ok(first.next>=0);
    for (let i=first.next;i<first.rows.length;i++)
        assert.equal(later.rows[i].arrival,first.rows[i].arrival+60);
    assert.equal(busTimeline(network,{...bus,route_id:"R5"},"Last known").next,-1);
});

test("a known next stop can have a clock before the full route is matched",()=>{
    const b={...fixture(dir.path),bus_id:"PARTIAL",matched_route_id:null, speed_history:[],
        likely_next_stop:"Lotus Valley",eta_status:"estimated",eta_minutes:3,
        eta_arrival_time:1180,enrichment_status:"pending"};
    const trip=busTimeline(network,b,"Moving");
    assert.equal(trip.next,-1);
    assert.equal(trip.approach.arrival,1180);
    const lost={...b,gps_age_seconds:200,eta_minutes:null,eta_status:"unavailable"};
    assert.ok(busTimeline(network,lost,"Last known",true,1200).approach.arrival>1200);
    assert.equal(busTimeline(network,{...lost,gps_fix_time:1200,likely_next_stop:null},"Last known").approach,null);
    assert.equal(busTimeline(network,{...b,gps_anomaly:true},"Moving").approach,null);
});

test("next-stop-only estimates keep dwell across different stationary GPS fixes",()=>{
    const bus={bus_id:"DWELL",latitude:28.5,longitude:77.4,speed:0,vehicle_status:"stationary",
        stop_gap_km:1.5,likely_next_stop:"Example",gps_age_seconds:0};
    const poll=t=>busTimeline(network,{...bus,gps_fix_time:t},"Stationary",true,t).approach;
    assert.equal(poll(1000).eta,"7 min");
    assert.equal(poll(1060).eta,"6 min");
    assert.equal(poll(1120).eta,"7 min");
});
