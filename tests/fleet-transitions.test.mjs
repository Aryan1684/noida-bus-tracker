import test from "node:test";
import assert from "node:assert/strict";
import {observation,nearbyPaths,transitionLeg,continueLeg,travelProgress,poseAt,distance} from "../frontend/fleet-motion.mjs";

const now=1800000000000;
const a=[77.4,28.5], bend=[77.401,28.5], b=[77.401,28.501];
const road=[a,bend,b];
function fix([longitude,latitude],seconds,heading=0) {
    return observation({bus_id:"TEST",depot_name:"NOIDA ELECTRIC",longitude,latitude,
        gps_fix_time:now/1000+seconds, speed:24,gps_heading:heading},now);
}

test("unassigned GPS-only buses can follow a mapped bend with GPS offset",()=>{
    const start=[a[0],a[1]+.00007],end=[b[0]+.00007,b[1]];
    const net={routes:[{paths:[road]},{aliasOf:"R1",paths:[road]}]};
    const paths=nearbyPaths(net,end);
    assert.deepEqual(paths,[road]);
    const leg=transitionLeg(fix(start,-30,90),fix(end,0),start,end,paths,[],now);
    assert.ok(leg.points.includes(bend));
    assert.deepEqual(leg.points[0],start);
    assert.deepEqual(leg.points.at(-1),end);
    assert.ok(distance(poseAt(leg,.5).point,bend)<15);
    assert.deepEqual(nearbyPaths(net,[77,28]),[]);
});

test("interrupted transitions keep the on-screen point and remaining bends",()=>{
    const first=transitionLeg(fix(a,-40),fix(b,-10),a,b,[road],[],now);
    const shown=poseAt(first,.2).point;
    const end=[77.401,28.5014];
    const next=transitionLeg(fix(b,-10),fix(end,0),b,end,[],[],now);
    const merged=continueLeg(first,.2,shown,next);
    assert.deepEqual(merged.points[0],shown);
    assert.ok(merged.points.includes(bend));
    assert.deepEqual(merged.points.at(-1),end);
    assert.ok(merged.duration<=30000);
    for (const rolling of [false,true]) {
        const steps=Array.from({length:101},(_,i)=>travelProgress(i/100,rolling));
        assert.equal(steps[0],0);
        assert.equal(steps.at(-1),1);
        assert.ok(steps.every((s,i)=>!i||s>=steps[i-1]));
    }
});

test("short GPS sections can bridge missing route data without inventing long crossings",()=>{
    const start=fix(a,-30),end=fix(b,0);
    const samples=[[77.4005,28.5],bend,[77.401,28.5005]].map(([longitude,latitude],i)=>({
        time:now/1000-22+i*7,longitude,latitude
    }));
    assert.equal(transitionLeg(start,end,a,b,[],[],now),null);
    const leg=transitionLeg(start,end,a,b,[],[null,...samples],now);
    assert.ok(leg.points.some(p=>distance(p,bend)<1));
    for (const patch of [{time:start.time},{stale:true},{parked:true},{time:null},{freshUntil:now-1}]) {
        assert.equal(transitionLeg(start,{...end,...patch},a,b,[road],samples,now),null);
    }
});
