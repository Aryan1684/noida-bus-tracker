import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { lines, direct, arrivals } from "../frontend/direct-trips.mjs";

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
