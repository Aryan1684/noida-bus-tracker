import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import vm from "node:vm";

const source = readFileSync(new URL("../frontend/card-snow.js", import.meta.url), "utf8");

// Run the browser script against a small DOM fixture and a controllable clock.
// Observe rendered positions and controls without exposing test hooks on window.
function fixture({mobile=false, reduced=false, fleet=false, width=320}={}) {
    let now=0, tick, mutation, nextTimer=0;
    const timers=new Map();
    class Element {
        dataset={};
        children=[];
        events={};
        classList=new Set();
        style={
            setProperty(key,value) { this[key]=value; },
            removeProperty(key) { delete this[key]; },
        };
        constructor() { this.classList.contains=this.classList.has; this.classList.remove=this.classList.delete; }
        setAttribute(k,v) { this[k]=v; }
        addEventListener(k,fn) { this.events[k]=fn; }
        append(el) { el.remove(); this.children.push(el); el.parentNode=this; }
        before(el) { this.rim=el; el.parentNode=this.parentNode; }
        get isConnected() { return !!this.parentNode; }
        remove() {
            if (!this.parentNode) return;
            this.parentNode.children=this.parentNode.children.filter(el=>el!==this);
            this.parentNode=null;
        }
        get clientWidth() { return width; }
        get clientHeight() {
            return 5+parseInt((this.style["--snow-space"] || this.parentNode?.style["--snow-space"] || "36"));
        }
        getBoundingClientRect() {
            const left=this.parentNode?.left||0;
            return {left, right:left+width, bottom:200, top:200-this.clientHeight};
        }
        getContext() {
            const el=this;
            const gradient={addColorStop(){}};
            const ctx={
                clearRect(){ el.scales=[]; el.shadows=[]; el.wipes=0; el.points=[]; },
                scale(x,y){ if (el.scales) el.scales.push([x,y]); },
                ellipse(x,y,r){ el.shadows.push({x,y,r}); },
                lineTo(x,y){ el.points.push([x,y]); },
                stroke(){ if (this.globalCompositeOperation==="destination-out") el.wipes++; },
                restore(){ this.globalCompositeOperation="source-over"; },
                createLinearGradient:()=>gradient, createRadialGradient:()=>gradient,
            };
            return new Proxy(ctx,{get:(o,k)=>o[k]??(()=>{})});
        }
    }
    const win=new Element(), doc=new Element(), list=new Element(), root=new Element();
    const guide=new Element(), summary=new Element();
    const createCard=(id,left)=>{
        const card=new Element();
        card.dataset={item:"bus-"+id,busId:id};
        card.left=left;
        return card;
    };
    const cards=[createCard("A",0),createCard("B",width+35)];
    list.querySelectorAll=()=>cards;
    doc.getElementById=id=>id===(fleet?"results":"busList")?list:null;
    doc.querySelectorAll=s=>fleet?[]:s.includes("guide")?[guide]:[summary];
    doc.createElement=()=>new Element();
    doc.documentElement=root;
    doc.body=new Element();
    root.classList.add("christmas-frost");
    class Observer {
        constructor(fn) { this.fn=fn; }
        observe(target) { if(target===root)mutation=this.fn; }
        unobserve() {}
    }
    class Intersection extends Observer {
        observe(target) { this.fn([{target,isIntersecting:true}]); }
    }
    win.ResizeObserver=Observer;
    win.IntersectionObserver=Intersection;
    const env={
        window:win, document:doc, Date:{now:()=>now}, performance:{now:()=>now},
        devicePixelRatio:1, MutationObserver:Observer, ResizeObserver:Observer,
        IntersectionObserver:Intersection, requestAnimationFrame:fn=>{tick=fn;return 1;},
        cancelAnimationFrame:()=>{tick=null;},
        matchMedia:s=>({matches:s.includes("coarse")?mobile:reduced,addEventListener(){}}),
        setTimeout(fn,delay){timers.set(++nextTimer,{fn,due:now+delay});return nextTimer;},
        clearTimeout(id){timers.delete(id);},
    };
    vm.runInNewContext(source,env);
    function advance(ms) {
        now+=ms;
        for(const [key,t] of timers) if(t.due<=now){timers.delete(key);t.fn();}
        const draw=tick;tick=null;draw?.(now);
    }
    const rim=()=>fleet?cards[0].rim:cards[0].children[0];
    const event=(x,y=188)=>({pointerId:1,button:0,clientX:x,clientY:y,
        pointerType:mobile?"touch":"mouse",preventDefault(){},stopPropagation(){}});
    const down=x=>rim().events.pointerdown(event(x));
    const move=(x,y)=>win.events.pointermove(event(x,y));
    const up=x=>win.events.pointerup(event(x));
    const roll=(from,to)=>{down(from);move(to);up(to);};
    const key=k=>rim().events.keydown({...event(0),key:k});
    const refresh=()=>{cards[0]=createCard("A",0);mutation();};
    const frostOff=()=>{root.classList.remove("christmas-frost");mutation();};
    return {rim,roll,down,move,up,key,advance,refresh,frostOff,cards,guide,summary,timers,win,doc};
}

for (const mobile of [false,true]) {
    test((mobile?"touch":"mouse")+" stacks two, grows at three, needs another ball to burst",()=>{
        const t=fixture({mobile});
        const rim=t.rim();
        t.roll(20,120);
        const one=rim.clientHeight;
        assert.equal(rim.shadows.length,1);
        t.roll(280,120);
        const two=rim.clientHeight;
        assert.ok(two>one);
        assert.equal(rim.shadows.length,1);
        t.roll(15,120);
        const three=rim.clientHeight;
        assert.ok(three>two);
        t.roll(120,120); // Just tapping a large figure must never burst it.
        t.advance(30000);
        assert.equal(rim.shadows.length,1);
        assert.equal(t.timers.size,0);
        t.refresh();
        assert.equal(t.rim(),rim);
        t.roll(280,120);
        assert.equal(rim.shadows.length,0);
        assert.equal(t.timers.size,1);
        const at=x=>Math.min(...rim.points.filter(([px,y])=>px===x && y>=0).map(([,y])=>y));
        assert.ok(at(120)<at(282)-20);
        t.advance(149999);
        assert.ok(at(120)<at(282)-20);
        t.advance(1);
        assert.equal(t.timers.size,0);
        assert.ok(Math.abs(at(120)-at(282))<20);
    });
}
test("cursor moves a snowman along its own rim, then stops while aiming",()=>{
    const t=fixture();
    t.key("Enter");t.key("Enter");
    t.move(280,40);t.advance(55);
    const x=t.rim().shadows[0].x;
    assert.ok(x>160 && x<280);
    t.down(20);t.move(90);t.advance(60);
    assert.equal(t.rim().shadows[0].x,x);
    t.win.events.pointercancel({pointerId:1});
    assert.equal(t.doc.body.children.length,1);
});
test("the touch plough reverses with the swipe, mouse carries only a ball",()=>{
    for (const mobile of [true,false]) {
        const t=fixture({mobile});
        t.down(60);
        const carried=t.doc.body.children.at(-1);
        t.move(180);
        assert.equal(carried.scales.some(([x,y])=>x===1 && y===1), mobile);
        t.move(100);
        assert.equal(carried.scales.some(([x,y])=>x===-1 && y===1), mobile);
        t.up(100);
        assert.equal(t.doc.body.children.length,1);
    }
});
test("touch wipes the mist locally, then the mist returns",()=>{
    const t=fixture({mobile:true,width:240});
    t.roll(20,120);
    assert.ok(t.rim().wipes>0);
    t.advance(4100);
    assert.equal(t.rim().wipes,0);
});
test("every card works, repeated updates reuse rims and Frost off clears timers",()=>{
    const t=fixture({reduced:true});
    for(const host of [...t.cards,t.guide,t.summary])assert.equal(host.children.length,1);
    for(let i=0;i<4;i++)t.key("Enter");
    assert.equal(t.timers.size,1);
    t.refresh();t.refresh();
    assert.equal(t.cards[0].children.length,1);
    t.frostOff();
    assert.equal(t.timers.size,0);
    for(const host of [...t.cards,t.guide,t.summary])assert.equal(host.children.length,0);
});
test("fleet snow is outside the row button; keyboard reset works",()=>{
    const t=fixture({fleet:true});
    assert.equal(t.cards[0].children.length,0);
    t.key(" ");t.key(" ");
    assert.equal(t.rim().shadows.length,1);
    t.key("Delete");
    assert.equal(t.rim().shadows.length,0);
});
