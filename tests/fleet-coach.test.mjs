import test from "node:test";
import assert from "node:assert/strict";
import {coachSprite} from "../frontend/coach-model.mjs";

function mockCanvas(t) {
    const original=globalThis.document;
    t.after(()=>{ if(original)globalThis.document=original;else delete globalThis.document; });
    globalThis.document={createElement(){
        const calls=[];
        const ctx=new Proxy({}, {get:(_,key)=>(...args)=>calls.push([key,...args])});
        return {calls,getContext:()=>ctx};
    }};
}

test("same fleet camera and state reuse sprites at both overview and street scale",t=>{
    mockCanvas(t);
    const classes=new Set();
    const get=(angle=0,tilt=45,zoom=11)=>coachSprite({contains:c=>classes.has(c)},angle,tilt,zoom);
    const city=get(359);
    assert.equal(city.width,96);
    assert.equal(get(0,46,12),city);
    classes.add("has-direction");
    const moving=get();
    assert.notEqual(moving,city);
    classes.delete("has-direction");
    classes.add("stationary");
    const parked=get();
    assert.notEqual(parked,moving);
    assert.notEqual(parked,city);
    classes.add("stale");
    const stale=get();
    assert.notEqual(stale,parked);
    const street=get(0,65,19);
    assert.equal(street.width,384);
    assert.equal(get(0,65,19),street);
    assert.equal(get(),stale);
});

test("a second window row is drawn independently of movement status",t=>{
    mockCanvas(t);
    const normal=coachSprite({contains:c=>c==="stationary"},45,55,19);
    const double=coachSprite({contains:c=>c==="stationary" || c==="double-decker"},45,55,19);
    assert.notEqual(normal,double);
    assert.ok(double.calls.length>normal.calls.length);
});
