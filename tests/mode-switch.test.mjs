import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const source = readFileSync(new URL('../frontend/mode-switch.js', import.meta.url),'utf8');
function page(path, storage, reduced=false) {
    const events = {}, root = {dataset:{}, append(el){this.sheet=el}};
    const destinations = [];
    let raf;
    const listen = (type,fn)=>events[type]=fn;
    const location = new URL(path,'https://tracker.test');
    location.assign = url=>destinations.push(url);
    const document = {documentElement:root,addEventListener:listen,createElement(){
        const el = {setAttribute(){},addEventListener:listen,remove(){delete root.sheet}};
        el.classList = {
            contains:name=>el.className.split(' ').includes(name),
            replace:(a,b)=>el.className=el.className.replace(a,b)
        };
        return el;
    }};
    runInNewContext(source,{document,location,URL,window:{addEventListener:listen},
        matchMedia:()=>({matches:reduced}),sessionStorage:storage,
        requestAnimationFrame:fn=>{raf=fn},cancelAnimationFrame(){},setTimeout(){},clearTimeout(){}});
    function click() {
        let prevented=false;
        const link={href:new URL(path==='/'?'/simple.html':'/',location).href,hasAttribute:()=>false};
        events.click({target:{closest:()=>link},button:0,preventDefault(){prevented=true}});
        return prevented;
    }
    return {root,events,destinations,click,tick:t=>raf(t)};
}
for (const path of ['/','/simple']) test('switch from '+path,()=>{
    let value=null;
    const storage={getItem:()=>value,removeItem:()=>{value=null},setItem:(_,v)=>{value=v}};
    const start=page(path,storage);
    assert.ok(start.click());
    assert.ok(start.click());
    assert.equal(start.root.sheet.className,'mode-wipe prepare');
    start.tick(17);start.tick(34);
    assert.equal(start.root.sheet.className,'mode-wipe assemble');
    assert.equal(start.destinations.length,0);
    start.events.animationend({animationName:'snap-roof'});
    assert.equal(start.destinations.length,1);
    const next=page(path==='/'?'/simple':'/',storage);
    assert.equal(value,null);
    next.events.DOMContentLoaded();
    for(const t of [10,160,180]) next.tick(t);
    assert.equal(next.root.sheet.className,'mode-wipe hold');
    next.tick(197);next.tick(214);next.tick(231);
    assert.equal(next.root.sheet.className,'mode-wipe unwind');
    next.events.animationend({target:next.root.sheet});
    assert.equal(next.root.sheet,undefined);
    start.events.pageshow({persisted:true});
    assert.equal(start.root.sheet,undefined);
});
test('storage denied or reduced motion keeps native links',()=>{
    assert.equal(page('/',undefined).click(),false);
    assert.equal(page('/',{setItem(){}},true).click(),false);
});
