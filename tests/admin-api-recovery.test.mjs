import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
const src=fs.readFileSync(new URL('../frontend/admin-api.js',import.meta.url),'utf8');
const module={exports:{}};
vm.runInNewContext(src,{module,AbortController,setTimeout,clearTimeout,fetch:globalThis.fetch});
const {get}=module.exports;
test('network and temporary server failures recover without changing auth',async()=>{
 let calls=0,retries=0;const headers={'X-Admin-Token':'test-fixture'};
 const data=await get('https://example.test/api/admin/maintenance',headers,{recovery:true,wait:async()=>{},onRetry:()=>retries++,fetcher:async(_,options)=>{
  assert.equal(options.method,'GET');assert.equal(options.headers,headers);
  calls++;if(calls===1)throw Error('offline');if(calls===2)return {ok:false,status:503};return {ok:true,status:200,json:async()=>({enabled:false})};
 }});
 assert.equal(data.enabled,false);assert.equal(calls,3);assert.equal(retries,2);
});
test('invalid token never retries',async()=>{
 let calls=0;await assert.rejects(get('https://example.test/api/admin/maintenance',{}, {recovery:true,wait:async()=>{},fetcher:async()=>{calls++;return {ok:false,status:401};}}),e=>e.status===401);assert.equal(calls,1);
});
test('persistent failure is bounded',async()=>{
 let calls=0;await assert.rejects(get('https://example.test/api/admin/analytics',{}, {wait:async()=>{},fetcher:async()=>{calls++;throw Error('offline');}}),/temporarily unavailable/);assert.equal(calls,3);
});
