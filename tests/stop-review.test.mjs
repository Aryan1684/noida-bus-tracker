import test from "node:test";
import assert from "node:assert/strict";
import {parseOsm,reviewStops,addGpsEvidence,previewAllowed} from "../frontend/fleet-stop-review.mjs";
import {parseCsv,parseGtfs,readGtfsZip} from "../frontend/fleet-stop-gtfs.mjs";
const p=[77.4,28.5],q=[77.4,28.50025];
const node=(id,point,tags={highway:"bus_stop"})=>({type:"node",id,lon:point[0],lat:point[1],tags});
const network={routes:[{id:"R1",paths:[[[77.39,28.5],[77.41,28.5]]]}],stops:{Old:p}};
const candidates=()=>reviewStops(parseOsm({elements:[node(1,p),node(2,q)]}),network);
const fix=(id,t,point=p,speed=0)=>({bus_id:id,event_time:t,longitude:point[0],latitude:point[1],speed});
test("OSM deduplicates IDs but keeps opposite-side stops and excludes rail, disused and invalid locations",()=>{
 const stops=parseOsm({elements:[node(1,p),node(1,p),node(2,q),node(3,p,{public_transport:"platform",train:"yes"}),node(4,p,{highway:"bus_stop",disused:"yes"}),node(5,[0,0]),node(6,p,{public_transport:"stop_position",bus:"yes"})]});
 assert.equal(stops.length,2);assert.notEqual(stops[0].id,stops[1].id);
 assert.throws(()=>parseOsm({elements:[],remark:"timeout"}));
});
test("corridor match uses segments, rejects far-away candidates and does not mutate network",()=>{
 const before=JSON.stringify(network);
 const stops=reviewStops(parseOsm({elements:[node(1,p),node(2,q),node(3,[77.4,28.52])]}),network);
 assert.equal(stops.length,2);assert.equal(stops[0].routes[0].metres,0);assert.ok(stops[1].routes[0].metres>=27);assert.equal(JSON.stringify(network),before);
});
test("GPS dwell counts distinct buses, ignores moving or duplicate fixes and separates road sides",()=>{
 const stops=addGpsEvidence(candidates(),[fix("a",100),fix("a",100),fix("a",115),fix("b",200),fix("b",216),fix("c",300,p,45),fix("c",330,p,45)]);
 assert.deepEqual(stops[0].gps,{visits:2,buses:2});assert.deepEqual(stops[1].gps,{visits:0,buses:0});
});
test("ambiguous midpoint and isolated stationary samples are not boarding evidence",()=>{
 const mid=[77.4,28.500125];const stops=addGpsEvidence(candidates(),[fix("a",100,mid),fix("a",115,mid),fix("b",200,p),fix("b",400,p)]);
 assert.ok(stops.every(s=>s.gps.visits===0));
});
test("production host cannot activate experimental mode",()=>{
 assert.equal(previewAllowed("noidabus.netlify.app","?stop-review=1"),false);
 assert.equal(previewAllowed("deploy-preview-23--noidabus.netlify.app","?stop-review=1"),true);
 assert.equal(previewAllowed("localhost","?stop-review=0"),false);
});
const files={
 "stops.txt":"stop_id,stop_name,stop_lat,stop_lon,location_type\na,\"Sector 37, stop\",28.5,77.4,0\nb,Other,28.50025,77.4,0\nc,Rail,28.5,77.4,0\nd,Invalid,0,0,0",
 "routes.txt":"route_id,route_type,route_short_name\nr,3,R1\nx,2,Rail",
 "trips.txt":"route_id,trip_id\nr,t\nr,u\nx,v",
 "stop_times.txt":"trip_id,stop_id,stop_sequence\nt,b,2\nt,a,1\nu,a,1\nu,b,2\nv,c,1"
};
test("GTFS parser retains bus-only routes and ordered unique trip patterns",()=>{
 const data=parseGtfs(files);assert.equal(data.stops.length,2);assert.equal(data.stops[0].name,"Sector 37, stop");
 assert.equal(data.patterns.length,1);assert.deepEqual(data.patterns[0].stopIds,["gtfs/a","gtfs/b"]);
});
test("CSV parser handles escaped quotes and rejects malformed rows",()=>{
 assert.deepEqual(parseCsv('a,b\r\n"x""y",z\r\n'),[{a:'x"y',b:"z"}]);assert.throws(()=>parseCsv("a,b\n1"));assert.throws(()=>parseCsv('a,b\n"1,2'));
});
test("invalid ZIP is rejected",async()=>{await assert.rejects(readGtfsZip(new ArrayBuffer(22)));});
