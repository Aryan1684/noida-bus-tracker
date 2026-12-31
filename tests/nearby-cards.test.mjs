import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const src=readFileSync(new URL('../frontend/app.js', import.meta.url),'utf8');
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

test('Nearby selection centres the bus, preserves closer zoom and keeps trip details in view',()=>{
    const select=src.slice(src.indexOf('function selectBus('),src.indexOf('function clearBusSelection('));
    const calls=[];
    const ctx={
        currentBuses:[sample], selectedBusId:null, followedBusId:null,
        document:{getElementById:id=>id==='nearby-map'?{scrollIntoView:()=>calls.push('scroll')}:null,
            querySelectorAll:()=>[]},
        displayBuses(){}, updateSelectedBusPanel(){},highlightSelectedRoute(){},
        getBusDisplayPosition:()=>({latitude:28.46,longitude:77.51}),
        map:{getZoom:()=>13,setView:([lat,lon],zoom)=>calls.push([lat,lon,zoom])},
        matchMedia:()=>({matches:true}),uxReducedMotion:()=>true
    };
    const focus=vm.runInNewContext(select+'\nselectBus',ctx);
    focus(sample.bus_id,'card');
    assert.equal(ctx.selectedBusId,sample.bus_id);
    assert.deepEqual(calls,[[28.46,77.51,15],'scroll']);
    calls.length=0;
    ctx.map.getZoom=()=>17;
    focus(sample.bus_id,'details');
    focus(sample.bus_id,'refresh');
    assert.deepEqual(calls,[[28.46,77.51,17]]);
});
