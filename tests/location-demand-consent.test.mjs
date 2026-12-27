import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const script=fs.readFileSync(new URL('../frontend/analytics.js',import.meta.url),'utf8');
function setup(initial = new Map()) {
  const events={}, requests=[], control={checked:false,addEventListener(name,cb){events[name]=cb;}};
  const storage={getItem:k=>initial.get(k)??null,setItem:(k,v)=>initial.set(k,v)};
  const navigator={userAgent:'Chrome',language:'en'};
  const location={hostname:'localhost',pathname:'/',search:'',origin:'https://localhost'};
  const window={navigator,innerWidth:400,innerHeight:800,addEventListener(){}};
  const document={readyState:'complete',title:'Tracker',referrer:'',documentElement:{dataset:{}},querySelectorAll:()=>[control],addEventListener(name,cb){events[name]=cb;}};
  vm.runInNewContext(script,{window,document,location,navigator,localStorage:storage,sessionStorage:storage,screen:{width:400,height:800},URLSearchParams,fetch:(url,options)=>{requests.push({url,body:JSON.parse(options.body)});return Promise.resolve({ok:true});},confirm(){throw Error('Unexpected confirm');},alert(){throw Error('Unexpected alert');}});
  return {control,requests,events,api:window.noidaBusAnalytics,change(value){control.checked=value;events.change();},share:(lat,lon)=>window.noidaBusAnalytics.shareDemandFromFix(lat,lon),reports:()=>requests.filter(r=>r.url.endsWith('/location-demand'))};
}
test('no location demand until explicit opt-in; sends only rounded area, and stops when disabled',()=>{
 const c=setup();
 c.share(28.53123,77.38123);assert.equal(c.reports().length,0);
 c.change(true);c.share(28.53123,77.38123);
 assert.equal(c.reports().length,1);
 assert.equal(c.reports()[0].body.latitude,28.55);
 assert.ok(Math.abs(c.reports()[0].body.longitude-77.4)<1e-9);
 assert.equal(c.reports()[0].body.consent,true);
 c.change(false);c.share(28.53123,77.38123);assert.equal(c.reports().length,1);
});
test('legacy consent does not enable broad area analytics; saved explicit choice does',()=>{
 const store=new Map([['noidaBusApproxLocationConsent','true']]);
 const a=setup(store);a.share(28.5,77.4);assert.equal(a.reports().length,0);
 a.change(true);const b=setup(store);assert.equal(b.control.checked,true);
 b.share(28.5,77.4);assert.equal(b.reports().length,1);
 b.share(NaN,77.4);assert.equal(b.reports().length,1);
});

test('legacy JS confirmation and alert paths are removed',()=>{
 assert.doesNotMatch(script,/\b(?:confirm|alert)\s*\(/);
 assert.doesNotMatch(script,/shareApproximateLocation|shareApproxLocationBtn/);
 const c=setup(); c.share(28.5,77.4); assert.equal(c.reports().length,0);
 c.change(true); c.share(28.5,77.4); assert.equal(c.reports().length,1);
});

test('a destination click sends only the coarse area without a second labelled event',()=>{
  const {requests,events,api}=setup();
  const result={textContent:'Example stop',matches:s=>s==='.search-result',
    closest:s=>s==='button, a'?result:null};
  requests.length=0;
  api.recordSearchArea(28.53123,77.38123);
  events.click({target:result});
  assert.equal(requests.length,1);
  assert.ok(requests[0].url.endsWith('/search-area'));
  assert.deepEqual(requests[0].body,{latitude:28.55,longitude:77.4,source:'web'});
});
