import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const script=fs.readFileSync(new URL('../frontend/android-update.js',import.meta.url),'utf8');
const ready={version:'2.1.16',bytes:56000000,sha256:'a'.repeat(64),apk_path:'/downloads/noida-bus-tracker-install.apk',signing_migration_from:'2.1.15',signer_sha256:'b'.repeat(64)};
async function run(manifest,{size=ready.bytes,type='application/vnd.android.package-archive',ok=true}={}){
 const nodes={},calls=[];
 const node=id=>nodes[id]??=( {hidden:false,textContent:'',addEventListener(){},removeAttribute(key){delete this[key]}} );
 vm.runInNewContext(script,{document:{getElementById:node},fetch:async(url,opts)=>{calls.push({url,opts});return calls.length===1?{ok:true,json:async()=>manifest}:{ok,headers:{get:key=>key==='content-length'?String(size):type}}}});
 await new Promise(r=>setImmediate(r));
 return {nodes,calls};
}
test('old release never asks users to uninstall',async()=>{
 const r=await run({version:'2.1.15',bytes:ready.bytes,sha256:ready.sha256});
 assert.equal(r.nodes.ready.hidden,true);assert.equal(r.nodes.pending.hidden,false);assert.equal(r.nodes.apkLink.href,undefined);assert.equal(r.calls.length,1);
});
test('verified migrated release enables guide and direct file',async()=>{
 const r=await run(ready);
 assert.equal(r.nodes.ready.hidden,false);assert.equal(r.nodes.pending.hidden,true);assert.equal(r.nodes.migration.hidden,false);
 assert.match(r.nodes.apkLink.href,/^\/downloads\/noida-bus-tracker-install\.apk\?v=2\.1\.16/);
 assert.equal(r.calls[1].opts.method,'HEAD');
});
test('wrong size or HTML redirect keeps uninstall instructions hidden',async()=>{
 for(const opts of [{size:1},{type:'text/html'},{ok:false}]){
 const r=await run(ready,opts);assert.equal(r.nodes.ready.hidden,true);assert.equal(r.nodes.apkLink.href,undefined);
 }
});
