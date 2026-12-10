import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {directionOption,busDirection,routeArrows,directionIsFresh,routeArrowSpacing,visibleRouteArrows} from "../frontend/fleet-direction.mjs";
const network=JSON.parse(fs.readFileSync(new URL("../frontend/assets/noida-network.json",import.meta.url),"utf8"));
const evidence={fresh:true,moving:true,confidence:"Low",pathId:"N-R01-KASNA-RETURN"};
test("all mapped two-direction corridors keep independent exact geometry",()=>{
 for(const route of network.routes.filter(r=>r.paths.length===2)){
  const up=directionOption(network,route.id,0),down=directionOption(network,route.id,1);
  assert.ok(up&&down);assert.deepEqual(up.path,route.paths[0]);assert.deepEqual(down.path,route.paths[1]);assert.notDeepEqual(up.path,down.path);
 }
});
test("exact backend path selects direction and never guesses on shared corridors",()=>{
 assert.equal(busDirection(network,"R1",evidence).index,1);
 assert.equal(busDirection(network,"Ek Murti",{...evidence,pathId:"N-R01-BOTANICAL-OUT"}).index,0);
 assert.equal(busDirection(network,"R2",{...evidence,pathId:"R2-JEWAR-RETURN"}).index,1);
 for(const invalid of [{fresh:false},{moving:false},{ambiguous:true},{pending:true},{confidence:"Unknown"},{pathId:"unknown-RETURN"}])assert.equal(busDirection(network,"R1",{...evidence,...invalid}),null);
 assert.equal(busDirection(network,"R3",evidence),null);
 assert.equal(directionOption(network,"GR01",0),null);
 assert.equal(directionOption(network,"R1",null),null);
});
test("arrow orientation follows real path, duplicates skipped, spacing bounded",()=>{
 const east=routeArrows([[77,28],[77,28],[77.03,28]],300);
 const west=routeArrows([[77.03,28],[77,28]],300);
 assert.ok(east.length>1);assert.ok(east.every(a=>Math.abs(a.heading-90)<.01));assert.ok(west.every(a=>Math.abs(a.heading-270)<.01));
 assert.ok(east.every(a=>a.point[0]>77&&a.point[0]<77.03));
 assert.equal(routeArrows([[77,28],[77,28]]).length,0);
 assert.equal(routeArrows([[77,28],[78,28]],1,7).length,7);
 assert.equal(routeArrows([[77,28],[77.0001,28]]).length,1);
});

test("direction expires at two minutes independently of the one-hour visibility cutoff",()=>{const fix=1700000000000,deadline=fix+3600000;assert.equal(directionIsFresh(deadline,fix+119999),true);assert.equal(directionIsFresh(deadline,fix+120000),false);assert.equal(directionIsFresh(Infinity,fix),false);});

test("arrow density follows zoom and viewport without exceeding visible marker budget",()=>{assert.ok(routeArrowSpacing(11,256,28)>routeArrowSpacing(17,256,28));assert.equal(routeArrowSpacing(12,512,28),routeArrowSpacing(13,256,28));const arrows=visibleRouteArrows([[77,28],[77.5,28]],30,p=>p[0]>=77.2&&p[0]<=77.3,12);assert.equal(arrows.length,12);assert.ok(arrows.every(a=>a.point[0]>=77.2&&a.point[0]<=77.3));});
