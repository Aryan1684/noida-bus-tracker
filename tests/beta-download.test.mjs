import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const script=fs.readFileSync(new URL('../frontend/beta-download.js',import.meta.url),'utf8');
const html=fs.readFileSync(new URL('../frontend/index.html',import.meta.url),'utf8');
const release={version:'2.1.8',bytes:55210770,sha256:'a'.repeat(64)};
function setup() {
  const links=[{},{}].map(()=>({removeAttribute(){},href:'',textContent:''}));
  const statuses=[{},{}],hashes=[{},{}],calls=[],events=[],listeners={};
  let next=release,refresh;
  vm.runInNewContext(script,{
    document:{hidden:false,createElement:()=>({dataset:{},style:{},setAttribute(){}}),querySelectorAll:s=>s==='[data-beta-download]'?links:s==='[data-beta-sha]'?hashes:statuses,addEventListener:(name,fn)=>listeners[name]=fn},
    window:{addEventListener(){},noidaBusAnalytics:{track:(name,meta)=>events.push({name,meta})}},setInterval:f=>refresh=f,
    fetch:async(url,options)=>{calls.push({url,options});if(next instanceof Error)throw next;return {ok:true,json:async()=>next};}
  });
  return {links,statuses,hashes,calls,events,click:ev=>listeners.click(ev),set:v=>next=v,refresh:()=>refresh()};
}
const settle=()=>new Promise(resolve=>setImmediate(resolve));
test('both HTML download links work before JS loads',()=>{
  const matches=html.match(/<a[^>]*data-beta-download[^>]*>/g);
  assert.equal(matches.length,2);
  for(const link of matches){assert.match(link,/href="\/downloads\/noida-bus-tracker\.apk"/);assert.doesNotMatch(link,/aria-disabled/);}
});
test('manifest updates both links without HEAD request',async()=>{
  const c=setup();await settle();
  assert.equal(c.calls.length,1);
  assert.ok(c.calls[0].url.startsWith('/downloads/android.json?'));
  assert.equal(c.calls[0].options.method,undefined);
  for(const link of c.links)assert.match(link.href,/v=2\.1\.8/);
  for(const status of c.statuses)assert.match(status.textContent,/2\.1\.8 · 55\.2 MB/);
});
test('refresh error retains downloads and last known version',async()=>{
  const c=setup();await settle();c.set(new Error('offline'));c.refresh();await settle();
  for(const link of c.links)assert.match(link.href,/v=2\.1\.8/);
  for(const status of c.statuses)assert.match(status.textContent,/Last checked/);
});
test('initial metadata failure keeps direct download available',async()=>{
  const c=setup();c.set(null);await settle();
  for(const link of c.links)assert.equal(link.href,'/downloads/noida-bus-tracker.apk');
  for(const status of c.statuses)assert.match(status.textContent,/Version check unavailable/);
});
test('stale manifest cannot downgrade active release',async()=>{
  const c=setup();await settle();c.set({...release,version:'2.1.2'});c.refresh();await settle();
  for(const link of c.links)assert.match(link.href,/v=2\.1\.8/);
});

test("checksum displayed from manifest, not hardcoded",async()=>{const c=setup();await settle();for(const hash of c.hashes)assert.equal(hash.textContent,release.sha256);c.set(new Error("offline"));c.refresh();await settle();for(const hash of c.hashes)assert.match(hash.textContent,/Last checked/);});

test("download clicks are tracked once without cancelling the direct link",async()=>{
  const c=setup();await settle();
  const link={closest:()=>null};
  c.click({target:{closest:()=>link},defaultPrevented:false});
  assert.equal(c.events.length,1);
  assert.equal(c.events[0].name,"apk_download_clicked");
  assert.equal(c.events[0].meta.app_version,"2.1.8");
  c.click({target:{closest:()=>null}});
  c.click({target:{closest:()=>link},defaultPrevented:true});
  assert.equal(c.events.length,1);
  assert.match(c.links[0].href,/v=2\.1\.8/);
});

test("download handoff announces request, not completion",async()=>{
  const c=setup();await settle();
  let message;
  const link={closest:()=>null,parentElement:{querySelector:()=>message},insertAdjacentElement:(_where,node)=>{message=node;}};
  c.click({target:{closest:()=>link},defaultPrevented:false});
  assert.match(message.textContent,/Download requested/);
  assert.match(message.textContent,/Check your browser downloads/);
  assert.doesNotMatch(message.textContent,/download complete|100%/i);
  assert.equal(c.events.length,1);
  c.click({target:{closest:()=>link},defaultPrevented:false});
  assert.equal(c.events.length,2);
});
