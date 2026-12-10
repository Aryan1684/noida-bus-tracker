import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
const script=fs.readFileSync(new URL('../frontend/api-config.js',import.meta.url),'utf8');
function resolve(hostname,configured='') {
  const window={}; vm.runInNewContext(script.replace('const API_BASE_URL = "";','const API_BASE_URL = '+JSON.stringify(configured)+';'),{window,location:{hostname,search:'?api=https://bad.example'},URL});
  return window.NoidaApiConfig.baseUrl;
}
test('production, preview and localhost use the intended backend',()=>{
 assert.equal(resolve('noidabus.netlify.app'),'https://noida-bus-tracker.onrender.com');
 assert.equal(resolve('deploy-preview-12--noidabus.netlify.app'),'/fleet-data');
 assert.equal(resolve('localhost'),'http://127.0.0.1:8000');
});
test('trusted deployment override; no query-parameter override',()=>{
 assert.equal(resolve('example.com','https://api.example.com/'),'https://api.example.com');
 assert.equal(resolve('example.com','/custom-proxy/'),'/custom-proxy');
 assert.throws(()=>resolve('example.com','//bad.example'));
 assert.throws(()=>resolve('example.com','http://bad.example'));
 assert.throws(()=>resolve('example.com','https://user:pass@example.com'));
});

function failoverHarness(fetcher,now=Date.now()) {
  const window={};vm.runInNewContext(script,{window,location:{hostname:"noidabus.netlify.app"},URL,Response,AbortSignal,Date});
  return window.NoidaApiConfig.createFleetReader(fetcher,()=>now,()=>0);
}
test("fails over only fleet reads, marks snapshot stale, and avoids retrying writes",async()=>{
  const now=Date.now(),calls=[];
  const read=failoverHarness(async(url,opts)=>{calls.push([url,opts.method]);return url.includes("vercel.app")?new Response(JSON.stringify({snapshot_age_seconds:30,buses:[{bus_id:"BUS",gps_fix_time:now/1000,latitude:28.5,longitude:77.4}]})):new Response("{}",{status:503});},now);
  const r=await read("https://noida-bus-tracker.onrender.com/api/buses");const b=await r.json();
  assert.equal(b.standby,true);assert.equal(b.buses[0].data_stale,true);
  await read("https://noida-bus-tracker.onrender.com/api/analytics/event",{method:"POST",body:"{}"});
  assert.equal(calls.length,3);assert.equal(calls[2][1],"POST");
});
test("maintenance and expired backup never become successful fleet responses",async()=>{
  let calls=0;const read=failoverHarness(async url=>{calls++;return url.includes("vercel.app")?new Response(JSON.stringify({snapshot_age_seconds:901,buses:[]})):new Response(JSON.stringify({maintenance:true}),{status:503});});
  assert.equal((await read("https://noida-bus-tracker.onrender.com/api/buses")).status,503);assert.equal(calls,1);
  const expired=failoverHarness(async url=>url.includes("vercel.app")?new Response(JSON.stringify({snapshot_age_seconds:901,buses:[]})):new Response("{}",{status:503}));
  assert.equal((await expired("https://noida-bus-tracker.onrender.com/api/buses")).status,503);
});
