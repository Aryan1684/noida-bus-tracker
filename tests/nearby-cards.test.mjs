import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const src=readFileSync(new URL('../frontend/app.js', import.meta.url),'utf8');
function render(bus,expanded=false){
    const card={dataset:{},style:{},addEventListener(){},querySelector(){return null}};
    const ctx={
        document:{createElement:()=>card,getElementById:()=>({appendChild(){}})},
        currentBusPlace:b=>b.place,reportedRoute:b=>b.route,isFavoriteBus:()=>false,
        bus,expanded
    };
    const part=(from,to)=>src.slice(src.indexOf('function '+from+'('),src.indexOf('function '+to+'('));
    vm.runInNewContext(part('recentEstimate','isBusMoving')+part('createBusCard','selectBus')+
        part('escapeHtml','showAddress').split('async function')[0].replace(/async\s*$/,'')+
        '\ncreateBusCard(bus,0,expanded)',ctx);
    return card;
}
const sample={bus_id:"UP21GT2021",place:"Near Pari Chowk, Noida / Greater Noida",speed:10.4,
    distance_km:.18,gps_age_seconds:24,likely_towards:"GIMS",eta_minutes:null};
test("moving bus, single location, metres and no invented ETA",()=>{
    const card=render(sample,true);
    assert.equal(card.dataset.state,'moving');
    assert.equal(card.innerHTML.match(/Pari Chowk/g).length,1);
    assert.match(card.innerHTML,/180 m/);
    assert.match(card.innerHTML,/10.4 km\/h/);
    assert.match(card.innerHTML,/Likely towards/);
    assert.match(card.innerHTML,/ride-details" open/);
    assert.doesNotMatch(card.innerHTML,/arrival ~0/);
});
test("offline and delayed positions do not advertise a forecast",()=>{
    for(const extra of [{gps_age_seconds:121},{vehicle_status:"no_signal"},{snapshot_stale:true}]){
        const html=render({...sample,...extra,eta_minutes:5}).innerHTML;
        assert.match(html,/Last known location/);
        assert.doesNotMatch(html,/GIMS|arrival ~5|Live GPS/);
    }
});
test("missing values, stationary speed and escaping",()=>{
    const card=render({...sample,speed:0,distance_km:null,route:"<script>",place:"<img>"});
    assert.equal(card.dataset.state,'stationary');
    assert.match(card.innerHTML,/0 km\/h/);
    assert.doesNotMatch(card.innerHTML,/<script>|<img>|>0 m</);
    assert.match(card.innerHTML,/&lt;img&gt;/);
});
