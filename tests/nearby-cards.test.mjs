import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const src=readFileSync(new URL('../frontend/app.js', import.meta.url),'utf8');
const catalogue=readFileSync(new URL('../frontend/fleet-routes.js',import.meta.url),'utf8');
const statusCode=src.slice(src.indexOf('function getBusFreshness('),src.indexOf('function getBusMovementState('));
const message=vm.runInNewContext(statusCode+'\nnearbyGpsMessage');
test('a single stale GPS fix cannot mark the whole area offline',()=>{
    const live={gps_age_seconds:30,vehicle_status:'stationary'};
    const stale={gps_age_seconds:20,data_stale:true};
    assert.equal(message([...Array(7).fill(live),stale],5),'8 buses within 5 km. Live GPS for 7 of 8.');
    assert.equal(message([live],3),'1 bus within 3 km.');
    assert.match(message([{...live,enrichment_status:'pending'}],3),/estimates are updating/);
});
test('only confirmed current positions contribute to the live count',()=>{
    const old=[{gps_age_seconds:121},{gps_age_seconds:10,snapshot_stale:true},
      {gps_age_seconds:20,vehicle_status:'no_signal'},{gps_age_seconds:10,is_stale:true},
      {gps_age_seconds:null},{gps_age_seconds:20,data_stale:true}];
    assert.match(message(old,5),/last known positions for 6 buses/);
    assert.match(message([...old,{gps_age_seconds:120}],5),/Live GPS for 1 of 7/);
});
function render(bus,expanded=false){
    const card={dataset:{},style:{},addEventListener(){},querySelector(){return null}};
    const ctx={
        document:{createElement:tag=>tag==="span" ? {
            classList:{add(){}},get outerHTML(){return "<span>"+this.textContent+"</span>"}
        } : card,getElementById:()=>({appendChild(){}})},
        currentBusPlace:b=>b.place,reportedRoute:b=>b.route,isFavoriteBus:()=>false,
        bus,expanded
    };
    const part=(from,to)=>src.slice(src.indexOf('function '+from+'('),src.indexOf('function '+to+'('));
    vm.runInNewContext(catalogue+'\n'+part('recentEstimate','isBusMoving')+part('createBusCard','selectBus')+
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

test("registration determines deck type even when parked or stale",()=>{
    const lookup=vm.runInNewContext(catalogue+'\nbusType');
    assert.deepEqual(vm.runInNewContext(catalogue+'\n[doubleDeckers.size,normalBuses.size,new Set([...doubleDeckers,...normalBuses]).size]').join(','),'11,96,107');
    for (const id of ['UP16ST7204','up 16 st-7210','UP21GT2143','UP21GT2145','UP70PT6855']) {
        assert.equal(lookup(id),'Double-decker');
        assert.match(render({...sample,bus_id:id,gps_age_seconds:150,speed:0}).innerHTML,/Double-decker/);
    }
    assert.match(render(sample).innerHTML,/Normal/);
    for(const id of ['UP16ST7211','UP21GT2146','UP70PT68550',null]) assert.equal(lookup(id),'Type unknown');
});
