import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {airportNetwork,serviceRoutes,timetable} from "../frontend/fleet-airport-services.mjs";
import {mappedRoutes,visibleStopEntries} from "../frontend/fleet-catalogue.mjs";
import {directionOption} from "../frontend/fleet-direction.mjs";

const base=JSON.parse(readFileSync(new URL("../frontend/assets/noida-network.json",import.meta.url)));
const network=airportNetwork(base);
const get=id=>network.routes.find(r=>r.id===id);

test("airport services reuse existing directed segments without POI shortcuts",()=>{
    const edges=new Set();
    for(const r of base.routes) for(const path of r.paths)
        path.slice(1).forEach((p,i)=>edges.add(path[i]+"|"+p));
    for(const r of network.routes.filter(r=>r.trips)) {
        for(const [i,path] of r.paths.entries()){
            path.slice(1).forEach((p,j)=>assert.ok(edges.has(path[j]+"|"+p),r.id));
            const stops=r.directions[i].stops;
            assert.ok(stops.every(s=>network.stops[s]));
            assert.equal(stops.filter(s=>s==="Pari Chowk Gol Chakkar").length,1);
            assert.equal(path.filter(p=>String(p)==="77.510913,28.465218").length,1);
            assert.deepEqual(directionOption(network,r.id,i).path,path);
        }
    }
    for(const r of base.routes.filter(r=>r.paths.length && !["N-R8","Y-R26"].includes(r.id))) assert.deepEqual(get(r.id).paths,r.paths);
    assert.deepEqual(network.stops["Sector 37 (Phase 2)"],base.stops["Sector 37 (Phase 2)"]);
});

test("service codes remain selectable without duplicating shared corridors",()=>{
    assert.equal(Object.values(timetable).flat().length,25);
    assert.deepEqual(serviceRoutes(network).filter(r=>r.trips).map(r=>r.id).sort(),["G-R14","G-R17","N-R8","N-R9","Y-R26"]);
    assert.deepEqual(mappedRoutes(network).filter(r=>r.trips).map(r=>r.id).sort(),["G-R14","G-R17","N-R8"]);
    assert.equal(get("N-R2").paths.length,0);
    assert.equal(get("N-R2").timetableOnly,true);
    assert.ok(get("R2").paths.length);
    assert.ok(!get("G-R17").stops.some(s=>s.includes("62")));
    assert.ok(get("G-R14").stops[0].startsWith("Vijay Nagar"));
    assert.ok(get("G-R14").stops.some(s=>s.includes("Surajpur")));
    assert.deepEqual(get("G-R17").paths,get("N-R9").paths.slice(0,2));
    assert.equal(directionOption(network,"N-R9",2).routeId,"N-R8");
    assert.match(directionOption(network,"N-R9",2).label,/19:30.*City Centre/);
    assert.match(directionOption(network,"N-R9",1).label,/22:00.*Botanical/);
});

test("City Centre services pass Sector 37 and Botanical Garden once on each carriageway",()=>{
    const names=["Sector 37","Botanical Garden Bus Stop"];
    for (const name of names) assert.equal(visibleStopEntries(network).filter(([key])=>key===name).length,1);
    for(const id of ["N-R8","Y-R26"]) {
        const r=get(id);
        for(const [i,path] of r.paths.entries()){
            const stops=r.directions[i].stops;
            assert.deepEqual(stops.filter(s=>names.includes(s)),i?[...names].reverse():names);
            assert.ok(!stops.includes("Sector 37 (Phase 2)"));
            assert.ok(!path.some(([x,y])=>x>77.345 && x<77.348 && y>28.5605 && y<28.5615));
            assert.ok(!path.some(([x,y])=>x===77.336732 && y===28.561003));
            for(const name of names){
                const [lon,lat]=network.stops[name];
                const offset=Math.min(...path.slice(1).map(([x,y],j)=>{
                    const a=(path[j][0]-lon)*98000,b=(path[j][1]-lat)*111300;
                    const dx=(x-lon)*98000-a,dy=(y-lat)*111300-b;
                    const t=Math.max(0,Math.min(1,-(a*dx+b*dy)/(dx*dx+dy*dy||1)));
                    return Math.hypot(a+dx*t,b+dy*t);
                }));
                assert.ok(offset<22,name+" offset "+offset);
            }
        }
    }
    assert.deepEqual(get("N-R9").directions[2].stops,get("N-R8").directions[1].stops);
});
