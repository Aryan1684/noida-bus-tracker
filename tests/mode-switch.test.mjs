import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const source = readFileSync(new URL('../frontend/mode-switch.js', import.meta.url),'utf8');
function page(path, storage, reduced=false, noCanvas=false) {
    const events = {}, root = {dataset:{}, append(el){this.sheet=el}};
    const destinations = [];
    let raf, now=0, timer;
    const strokes=[];
    const ctx={fillRect(){},setTransform(){},setLineDash(){},clearRect(){},stroke(){
        strokes.push({width:this.lineWidth,offset:this.lineDashOffset});
    }};
    const canvas={getContext:()=>noCanvas ? null : ctx};
    const listen = (type,fn)=>events[type]=fn;
    const location = new URL(path,'https://tracker.test');
    location.assign = url=>destinations.push(url);
    const document = {documentElement:root,addEventListener:listen,createElement(){
        const el = {clientWidth:390,clientHeight:844,querySelector:()=>canvas,setAttribute(){},addEventListener:listen,remove(){delete root.sheet}};
        el.classList = {
            add:name=>el.className+=' '+name,
            contains:name=>el.className.split(' ').includes(name),
            replace:(a,b)=>el.className=el.className.replace(a,b)
        };
        return el;
    }};
    runInNewContext(source,{performance:{now:()=>now},Path2D:class {},document,location,URL,window:{addEventListener:listen},
        matchMedia:()=>({matches:reduced}),sessionStorage:storage,
        requestAnimationFrame:fn=>{raf=fn},cancelAnimationFrame(){},setTimeout(fn){timer=fn},clearTimeout(){timer=null}});
    function click() {
        let prevented=false;
        const link={href:new URL(path==='/'?'/simple.html':'/',location).href,hasAttribute:()=>false};
        events.click({target:{closest:()=>link},button:0,preventDefault(){prevented=true}});
        return prevented;
    }
    return {root,events,destinations,click,strokes,expire:()=>timer(),tick:t=>raf(now=t)};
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
    start.tick(65);start.tick(150);start.tick(370);start.tick(550);
    assert.ok(start.strokes[1].width<start.strokes[2].width);
    assert.ok(start.strokes[1].offset>start.strokes[2].offset);
    assert.ok(start.root.sheet.classList.contains('covered'));
    start.events.animationend({animationName:'dock-bus'});
    assert.equal(start.destinations.length,0);
    start.events.animationend({animationName:'snap-roof'});
    assert.equal(start.root.sheet.className,'mode-wipe hold');
    assert.equal(start.destinations.length,1);
    const next=page(path==='/'?'/simple':'/',storage);
    assert.equal(value,null);
    next.events.DOMContentLoaded();
    for(const t of [10,160,180]) next.tick(t);
    assert.equal(next.root.sheet.className,'mode-wipe hold');
    next.tick(197);next.tick(214);next.tick(231);
    assert.equal(next.root.sheet.className,'mode-wipe unwind');
    next.tick(340);
    assert.equal(next.strokes.length,0);
    next.tick(400);next.tick(450);next.tick(665);
    assert.ok(next.strokes[1].width>next.strokes[2].width);
    assert.ok(next.strokes[2].offset<next.strokes[1].offset);
    next.tick(880);
    assert.equal(next.root.sheet,undefined);
    start.events.pageshow({persisted:true});
    assert.equal(start.root.sheet,undefined);
});
test('storage denied or reduced motion keeps native links',()=>{
    assert.equal(page('/',undefined).click(),false);
    assert.equal(page('/',{setItem(){}},true).click(),false);
});

test('no canvas still assembles and separates before removing the overlay',()=>{
    let value=null;
    const storage={getItem:()=>value,removeItem:()=>{value=null},setItem:(_,v)=>{value=v}};
    const start=page('/',storage,false,true);
    start.click();start.tick(16);start.tick(32);
    assert.equal(start.root.sheet.className,'mode-wipe assemble covered');
    start.events.animationend({animationName:'snap-roof'});
    const next=page('/simple',storage,false,true);
    next.events.DOMContentLoaded();
    for (const t of [16,32,48,64,80]) next.tick(t);
    assert.equal(next.root.sheet.className,'mode-wipe unwind covered');
    next.expire();
    assert.equal(next.root.sheet,undefined);
});
