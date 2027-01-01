import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { lines, direct, arrivals, fareFor } from "../frontend/direct-trips.mjs";

const network = JSON.parse(readFileSync(new URL("../frontend/assets/noida-network.json",import.meta.url)));
const all = lines(network);
const start = "Sector 52 Metro Station", end = "Pari Chowk Gol Chakkar";
const options = direct(all,start,end);
const bus = {route_id:"R1",route_path_id:"N-R01-BOTANICAL-OUT",speed:25,
    gps_age_seconds:10,route_confidence:"High",longitude:77.334834,latitude:28.564628};

test("matches directional stops across variants without duplicates",()=>{
    assert.equal(options.filter(l=>l.id==="R1").length,1);
    assert.equal(direct(all,end,start).find(l=>l.id==="R1").index,1);
    assert.equal(direct(all,start,start).length,0);
    assert.equal(direct(all,"Kasna Village","Anand Vihar Bus Station").length,0);
    assert.ok(direct(all,"Botanical Garden",end).some(l=>l.id==="Expressway"));
});
test("orders all approaching buses using along-road distance to start",()=>{
    const matches = arrivals(network,options,[bus,{...bus,speed:35}]);
    assert.deepEqual(matches.map(m=>m.speed),[35,25]);
    assert.match(matches[0].eta,/^~\d+ min$/);
});
test("rejects stale, stopped, ambiguous, reverse, off-route and already passed fixes",()=>{
    const [longitude,latitude] = network.stops["D-Mart Chowk"];
    for (const patch of [{longitude,latitude},{gps_age_seconds:120},{speed:0},{longitude:78},
        {route_path_id:"N-R01-KASNA-RETURN"},{snapshot_stale:true},{destination_confidence:"Unknown"},
        {route_confidence:"low"},{enrichment_status:"pending"},{speed_valid:false}]) {
        assert.deepEqual(arrivals(network,options,[{...bus,...patch}]),[],JSON.stringify(patch));
    }
});

test("Jagat Farm and fare bands use the passenger journey",()=>{
    const routes = direct(all,"Jagat Farm","Pari Chowk Gol Chakkar");
    assert.ok(routes.some(r=>r.id==="R1"));
    assert.deepEqual([0,0.1,5,5.001,15,15.001,25,25.001,35,35.001,60].map(fareFor),[null,10,10,20,20,30,30,40,40,50,50]);
    assert.ok(routes.every(r=>r.rideKm>0 && r.fare===fareFor(r.rideKm)));
});

test("90-minute GPS trail matches direction without a route tag and handles a short stop",()=>{
    const point = (time,x)=>({time,longitude:77+x/98,latitude:28});
    const mock = {stops:{A:[77,28],B:[77+2/98,28],C:[77+16/98,28]},
        routes:[{id:"R1",paths:[[[77,28],[77+16/98,28]],[[77+16/98,28],[77,28]]],
            directions:[{stops:["A","B","C"]},{stops:["C","B","A"]}]}]};
    const paths = lines(mock);
    const fix = {...point(4000,1.8),gps_age_seconds:15,gps_fix_time:4000,speed:0,
        vehicle_status:"stationary",speed_history:[point(3750,0.6),point(3820,1.3),point(3890,1.8)]};
    const match = (bus,start="B",end="C")=>arrivals(mock,direct(paths,start,end),[bus]);
    const [next] = match(fix);
    assert.equal(next.minutes,2);
    assert.equal(next.line.fare,20);
    assert.equal(next.historical,true);
    assert.equal(match(fix,"B","A").length,0);
    assert.equal(match({...fix,speed_history:fix.speed_history.map(p=>({...p,time:p.time-5400}))}).length,0);
    const long = {...mock,stops:{...mock.stops,B:[77+10/98,28]}};
    const [far] = arrivals(long,direct(lines(long),"B","C"),[{...fix,speed:50,vehicle_status:"moving"}]);
    assert.equal(far.minutes,29);
});

test("direction view keeps a shared approach and distinguishes a bus past boarding",()=>{
    const point = (time,x)=>({time,longitude:77+x/98,latitude:28});
    const path = [[77,28],[77+7/98,28]];
    const mock = {stops:{A:path[0],B:[77+2/98,28],C:path[1],D:path[1]},
        routes:["C","D"].map(id=>({id,paths:[path.slice(),path.slice().reverse()],
            directions:[{stops:["A","B",id]},{stops:[id,"B","A"]}]}))};
    const paths = lines(mock);
    const fix = x=>({...point(4000,x),gps_age_seconds:15,gps_fix_time:4000,speed:22,
        speed_history:[point(3880,x-0.8),point(3940,x-0.4)]});
    const buses = [fix(3),fix(1),{...fix(1),gps_age_seconds:180},fix(7)];
    const find = (from,to)=>arrivals(mock,direct(paths,from,to),buses,{includeDirection:true});
    const result = find("B","C");
    assert.equal(result.length,2);
    assert.ok(result[0].uncertain && !result[0].passed && result[0].minutes>0);
    assert.ok(result[1].passed && result[1].minutes===null);
    assert.deepEqual(find("C","B"),[]);
    assert.ok(find("A","C").every(b=>b.passed));
});

test("ranks the mapped ride in either direction and clips paths at both stops",()=>{
    for (const [a,b] of [["Botanical Garden","Pari Chowk Gol Chakkar"],["Pari Chowk Gol Chakkar","Botanical Garden"]]) {
        const rides = direct(all,a,b);
        assert.deepEqual(rides.slice(0,3).map(r=>r.via),["Phase 2","Expressway","4 Murti"]);
        for (const [i,r] of rides.entries()) {
            if (i) assert.ok(r.rideKm>=rides[i-1].rideKm);
            const km = r.ridePath.slice(1).reduce((sum,[x,y],j)=>sum+Math.hypot(
                98*(x-r.ridePath[j][0]),111*(y-r.ridePath[j][1])),0);
            assert.ok(Math.abs(km-r.rideKm)<0.001);
        }
    }
    const [short] = direct(all,"Jagat Farm","Pari Chowk Gol Chakkar");
    assert.ok(short.ridePath.length < short.path.length/2);
    const [part] = direct([{path:[[77,28],[77.5,28]],stops:[{name:"A",point:[77.1,28]},{name:"B",point:[77.2,28]}]}],"A","B");
    assert.deepEqual(part.ridePath,[[77.1,28],[77.2,28]]);
});

test("Expressway remains preferred and follows distance slabs in both directions",()=>{
    for (const [a,b] of [["Botanical Garden","Pari Chowk Gol Chakkar"],["Pari Chowk Gol Chakkar","Botanical Garden"]]) {
        const rides = direct(all,a,b);
        assert.deepEqual(rides.filter(r=>r.preferred).map(r=>[r.id,r.fare]),[["Expressway",40]]);
        assert.ok(rides.filter(r=>!r.preferred).every(r=>r.fare===fareFor(r.rideKm)));
    }
    const partial = direct(all,"Advant Sector 142","Pari Chowk Gol Chakkar").find(r=>r.id==="Expressway");
    assert.ok(!partial.preferred && partial.fare===fareFor(partial.rideKm));
});

test("arrival radius is 50 m on either side of A, independent of speed and ETA",()=>{
    const mock = {stops:{A:[77,28],B:[77,28.5],C:[77,28.7]},
        routes:[{id:"R1",paths:[[[77,28],[77,28.7]],[[77,28.7],[77,28]]],
            directions:[{stops:["A","B","C"]},{stops:["C","B","A"]}]}]};
    const routes = direct(lines(mock),"B","C");
    const at = (m,patch={})=>arrivals(mock,routes,[{...bus,longitude:77,
        latitude:28.5+m*180/(6371000*Math.PI),...patch}],{includeDirection:true})[0];
    for (const m of [-49.99,0,49.99]) {
        const result = at(m,{speed:0,vehicle_status:"stationary"});
        assert.equal(result.eta,"Arrived");
        assert.equal(result.minutes,0);
        assert.equal(result.passed,false);
    }
    assert.equal(at(50.01).eta,"Passed");
    assert.equal(at(-50.01).eta,"~2 min");
    assert.ok(at(-50000,{speed:10}).minutes>240);
    assert.equal(at(0,{gps_age_seconds:120}),undefined);
    assert.equal(at(0,{route_path_id:"N-R01-KASNA-RETURN"}),undefined);
});

test("G-R17 and N-R9 share one airport line without duplicating short Expressway rides", async()=>{
    const {mappedRoute,mappedRoutes}=await import("../frontend/fleet-catalogue.mjs");
    const shared=mappedRoute(network,"G-R17");
    assert.equal(mappedRoute(network,"N-R9"),shared);
    assert.equal(mappedRoutes(network).filter(r=>r.name.includes("N-R9")).length,1);
    assert.deepEqual(shared.departures["N-R9 · Airport → City Centre"],["19:30"]);
    assert.deepEqual(shared.departures["N-R9 · Airport → Botanical Garden"],["22:00"]);
    for(const i of [0,1]){
        const express=mappedRoute(network,"Expressway").paths[i];
        const trunk=mappedRoute(network,"N-R8").paths[i];
        const join=express[i?0:express.length-1];
        const j=trunk.findIndex(p=>p.every((c,k)=>c===join[k]));
        assert.ok(j>0);
        assert.deepEqual(shared.paths[i],i?[...trunk.slice(0,j),...express]:[...express,...trunk.slice(j+1)]);
        const pair=["Botanical Garden","Pari Chowk Gol Chakkar"];
        const short=direct(all,pair[i],pair[1-i]);
        assert.ok(!short.some(r=>r.id==="G-R17"));
        assert.equal(short.find(r=>r.id==="Expressway").alternate.path,shared.paths[i]);
        pair[1]="Noida International Airport";
        assert.equal(direct(all,pair[i],pair[1-i]).find(r=>r.id==="G-R17").index,i);
    }
});

test("N-R2 has separate road previews and eight departures each way without invented live stops",async()=>{
    const {mappedRoute,visibleStopEntries}=await import("../frontend/fleet-catalogue.mjs");
    const route=mappedRoute(network,"N-R2");
    assert.equal(route.previewOnly,true);
    assert.equal(route.directions,undefined); // Legacy Android trip planner
    assert.deepEqual(Object.values(route.departures).map(times=>times.length),[8,8]);
    assert.ok(!all.some(l=>l.id==="N-R2"));
    assert.ok(!visibleStopEntries(network).some(([name])=>["Dankaur","Dankaur (Yamuna Expressway)","Rabupura"].includes(name)));
    assert.notDeepEqual(route.paths[0],route.paths[1].slice().reverse());
    for(const [i,path] of route.paths.entries()){
        assert.deepEqual(path[i?0:path.length-1],network.stops["Noida International Airport"]);
        const refs=route.previewDirections[i].stops;
        assert.ok(!refs.includes("Dankaur"));
        assert.ok(refs.includes("Dankaur (Yamuna Expressway)") && refs.includes("Rabupura"));
        const crossings=[];
        const [lon,lat]=network.stops["Dankaur (Yamuna Expressway)"];
        for(let j=1;j<path.length;j++){
            const [a,b]=path[j-1], [x,y]=path[j];
            if ((b>lat)!==(y>lat)) {
                assert.ok(Math.abs(a+(x-a)*(lat-b)/(y-b)-lon)*98000<15);
                crossings.push(j);
            }
        }
        assert.equal(crossings.length,1);
        const entry=path.findIndex(([x,y])=>x===77.596846 && y===28.254753);
        assert.ok(entry>0 && (i?entry<crossings[0]:entry>crossings[0]));
        assert.ok(path.every(([x,y])=>y<28.24 || y>28.26 || x<=77.59685));
    }
});
