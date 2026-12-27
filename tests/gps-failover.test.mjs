import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
const script=fs.readFileSync(new URL('../frontend/api-config.js',import.meta.url),'utf8');
const backup='https://noida-bus-tracker.vercel.app/api/gps-backup';
const fix={gps_fix_time:Date.now()/1000-4,bus_id:'B',latitude:28.501,longitude:77.4};
const gps=()=>Response.json({mode:'gps-only',feed_state:'available',
    buses:[{...fix,bus_id:'Far',latitude:28.8},fix]});
function setup(send,fast=false){
    const window={},calls=[];
    vm.runInNewContext(script,{window,location:new URL('https://noidabus.netlify.app/'),
        Response,URL,AbortController,clearTimeout,setTimeout:fast?(fn=>setTimeout(fn,2)):setTimeout,
        fetch:(url,opts)=>{calls.push([url,opts]);return send(url,opts,calls.length);}});
    const api=window.NoidaApiConfig;
    return {calls,read:(path='/api/buses',opts={})=>api.fetchFleet(api.baseUrl+path,opts)};
}
test('outage, nearby on device, then automatic recovery',async()=>{
    for(const fault of [()=>{throw TypeError('offline')},()=>new Response('',{status:502}),
        ()=>Response.json({detail:{code:'expired'}},{status:503}),()=>new Response('invalid'),
        ()=>Response.json({buses:[{snapshot_stale:true}]})]){
        const {calls,read}=setup((url,opts,n)=>n===1?fault():url===backup?gps():Response.json({buses:[]}));
        const path='/api/buses/nearby?lat=28.5&lon=77.4&radius=5&_refresh=12';
        const data=await (await read(path)).json();
        assert.equal(data.count,1);assert.equal(data.buses[0].distance_km,0.11);
        assert.equal(calls[1][0],backup);assert.equal(calls[1][1].credentials,'omit');
        assert.equal(calls[1][1].referrerPolicy,'no-referrer');
        assert.deepEqual(await (await read(path)).json(),{buses:[]});
        assert.equal(calls.length,3);
    }
});
test('timeout switches to standby but a user cancellation never does',async()=>{
    const {calls,read}=setup((url,{signal})=>url===backup?gps():new Promise((_,reject)=>{
        signal.addEventListener('abort',()=>reject(signal.reason));
    }),true);
    assert.equal((await (await read()).json()).mode,'gps-only');
    const controller=new AbortController();
    const pending=read('/api/buses',{signal:controller.signal});
    controller.abort();await assert.rejects(pending);
    assert.equal(calls.length,3);
});
test('preserve maintenance, traffic limits, empty results, private requests and writes',async()=>{
    for(const [status,body,path,options] of [[503,{maintenance:true}],[503,{detail:{code:'traffic_busy'}}],
        [429,{}],[403,{}],[200,{feed_state:'empty',buses:[]}],[502,{},'/api/admin/fleet'],
        [502,{},'/api/buses',{method:'POST'}],[502,{},'/api/buses',{headers:{authorization:'example'}}]]){
        const {read,calls}=setup(()=>Response.json(body,{status}));
        assert.equal((await read(path,options)).status,status);assert.equal(calls.length,1);
    }
});
test('no invented positions when both sources are down or GPS is obsolete',async()=>{
    const {read}=setup(url=>url===backup?Response.json({mode:'gps-only',feed_state:'available',
        buses:[{...fix,gps_fix_time:Date.now()/1000-200}]}):new Response('',{status:502}));
    await assert.rejects(read(),/Expired GPS/);
});
