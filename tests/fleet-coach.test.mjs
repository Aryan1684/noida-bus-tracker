import test from "node:test";
import assert from "node:assert/strict";
import {drawCoach} from "../frontend/coach-model.mjs";

function canvas() {
    const calls = [];
    const ctx = new Proxy({}, {get:(_,key)=>(...args)=>calls.push([key,...args])});
    const classes = new Set();
    return {calls,classes,dataset:{},parentElement:{classList:{contains:c=>classes.has(c)}},getContext:()=>ctx};
}

test("city buses share painted frames and only redraw on visible changes",t=>{
    const original=globalThis.document;
    t.after(()=>{ if(original)globalThis.document=original;else delete globalThis.document; });
    let allocations=0;
    globalThis.document={createElement(){ allocations++; return canvas(); }};
    const a=canvas(),b=canvas();
    drawCoach(a,359,45,11);
    drawCoach(b,0,45,12);
    assert.equal(allocations,1);
    const count=a.calls.length;
    drawCoach(a,360,46,11);
    assert.equal(a.calls.length,count);
    a.classes.add("has-direction");
    drawCoach(a,0,45,11);
    assert.equal(allocations,2);
    a.classes.delete("has-direction");
    a.classes.add("stationary");
    drawCoach(a,0,45,11);
    assert.equal(allocations,3);
    a.classes.add("stale");
    drawCoach(a,0,45,11);
    assert.equal(allocations,4);
    assert.equal(a.width,96);
    drawCoach(a,0,65,19);
    assert.equal(a.width,384);
    assert.equal(allocations,4);
    drawCoach(a,0,45,11);
    assert.equal(a.width,96);
    assert.equal(allocations,4);
});

test("a second window row is drawn independently of movement status",()=>{
    const normal=canvas(), double=canvas();
    double.classes.add("double-decker");
    for (const el of [normal,double]) {
        el.classes.add("stationary");
        drawCoach(el,45,55,19);
    }
    assert.notEqual(normal.dataset.frame,double.dataset.frame);
    assert.ok(double.calls.length>normal.calls.length);
});
