import test from "node:test";
import assert from "node:assert/strict";
import {fleetCanvas} from "../frontend/fleet-canvas.mjs";
import {preferLite} from "../frontend/fleet-view.mjs";

function stub(t,name,value) {
    const original = Object.getOwnPropertyDescriptor(globalThis,name);
    Object.defineProperty(globalThis,name,{configurable:true,value});
    t.after(()=>{
        if (original) Object.defineProperty(globalThis,name,original);
        else delete globalThis[name];
    });
}

test("mobile defaults to Lite and explicit mode choices win",t=>{
    stub(t,"location",{search:""});
    stub(t,"matchMedia",()=>({matches:true}));
    assert.equal(preferLite(),true);
    location.search="?map=3d";
    assert.equal(preferLite(),false);
    location.search="?map=lite";
    assert.equal(preferLite(),true);
});

test("the fleet schedules one frame, hit-tests last paint and skips hidden buses",t=>{
    const frames=[], events={}, hits=[], draws=[];
    const ctx = new Proxy({}, {get:(_,key)=> (...args)=>{if(key==="drawImage") draws.push(args)}});
    const canvas = {style:{},getContext:()=>ctx,append(){},addEventListener(){},
        getBoundingClientRect:()=>({left:0,top:0,width:360,height:640})};
    const root = {clientWidth:360,clientHeight:640,append(){},addEventListener:(name,fn)=>events[name]=fn};
    const map = {getContainer:()=>root,getZoom:()=>12,getPitch:()=>0,getBearing:()=>0,
        getCenter:()=>({lat:28}),project:([x,y])=>({x,y}),on:(name,fn)=>events[name]=fn};
    stub(t,"document",{createElement:()=>({...canvas})});
    stub(t,"devicePixelRatio",1);
    stub(t,"requestAnimationFrame",fn=>frames.push(fn));
    const add = fleetCanvas(map,true,()=>1);
    const button = id=>({classList:{contains:c=>c==="vehicle"},click:()=>hits.push(id)});
    const el=button(1);
    const pin=add(el,[75,75],90);
    for(let i=2;i<=107;i++) add(button(i),[400+i,100],90);
    assert.equal(frames.length,1);
    frames.shift()(10);
    assert.equal(draws.length,1);
    pin.move([200,50],90);
    function tap(x,y) {
        events.pointerdown({isPrimary:true,clientX:x,clientY:y});
        events.click({clientX:x,clientY:y,target:{closest:()=>null},stopPropagation(){}});
    }
    tap(75,75);
    frames.shift()(20);
    tap(75,75);
    tap(200,50);
    el.hidden=true;
    tap(200,50);
    assert.deepEqual(hits,[1,1]);
});
