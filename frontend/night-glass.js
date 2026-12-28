(() => {
    "use strict";
    const el = id => document.getElementById(id);
    const pane = el("mistPane"), note = el("nightNote"), tools = el("paneTools");
    if (!pane || !window.ResizeObserver || /;\s*wv\b|Version\/4\.0.*Mobile Safari/i.test(navigator.userAgent)) return;
    const ctx = pane.getContext("2d");
    if (!ctx) return;
    const texture = document.createElement("canvas"), mask = document.createElement("canvas");
    const mist = texture.getContext("2d"), ink = mask.getContext("2d");
    const reduced = matchMedia("(prefers-reduced-motion: reduce)");
    const messages = {
        christmas: [
            "Santa took the last bus. His sleigh is charging at Pari Chowk.",
            "May your bus arrive just as you finish your chai.",
            "A window seat and a little winter sun. That’s my wish for you.",
            "Someone saved you a seat all the way to Botanical Garden.",
            "Even the reindeer deserve a night off. Take the electric bus."
        ],
        newyear: [
            "Next stop, 2027. Leave a little room for new adventures.",
            "May the next bus be yours and the seat by the window be empty.",
            "New year’s wish? One green light at every crossing in Noida.",
            "Here’s to more reunions at Sector 52 and fewer missed connections.",
            "A fresh start can be as small as taking a different route home."
        ]
    };
    const root = document.documentElement;
    let w, h, index = 0, season, pen = false, clear = true, reading = false;
    let lastPoint, touched = 0, frame = 0, last = 0, visible = true, drops = [];
    const random = Math.random;

    function drop(c,x,y,r) {
        c.fillStyle = "rgba(32,70,94,.29)";
        c.beginPath(); c.ellipse(x,y,r,r*1.3,0,0,Math.PI*2); c.fill();
        c.fillStyle = "#ffffffaf";
        c.beginPath(); c.arc(x-r*.26,y-r*.49,r*.39,0,Math.PI*2); c.fill();
    }

    function resize() {
        w = pane.parentElement.clientWidth; h = pane.parentElement.clientHeight;
        if (!w || !h) return;
        const d = Math.min(devicePixelRatio || 1, 1.5);
        for (const layer of [pane,texture,mask]) {
            layer.width = Math.round(w*d); layer.height = Math.round(h*d);
            layer.getContext("2d").scale(d,d);
        }
        const tint = mist.createLinearGradient(0,0,w,h);
        tint.addColorStop(0,"#adcbd1");
        tint.addColorStop(.53,season==="newyear"?"#777ba1":"#668897");
        tint.addColorStop(1,"#b6d0de");
        mist.fillStyle = tint; mist.fillRect(0,0,w,h);
        for (let i=0; i<95; i++) {
            const x=random()*w, y=random()*h, r=20+random()*125;
            const cloud = mist.createRadialGradient(x,y,0,x,y,r);
            cloud.addColorStop(0,i%2?"#f4fcff24":"#15456222");
            cloud.addColorStop(1,"transparent");
            mist.fillStyle=cloud; mist.fillRect(x-r,y-r,2*r,2*r);
        }
        for (let i=0; i<w*h/9; i++) {
            mist.fillStyle=i%2?"#ffffff16":"#0a334e14";
            mist.fillRect(random()*w,random()*h,1.3,1.3);
        }
        for (let i=0; i<w*h/220; i++) drop(mist,random()*w,random()*h,.4+3*random()**4);
        drops=Array.from({length:10},()=>({x:random()*w,y:random()*h,v:5+random()*16}));
        reset();
    }

    function reset() {
        touched=0; lastPoint=null;
        ink.globalCompositeOperation="source-over";
        ink.fillStyle="white"; ink.fillRect(0,0,w,h);
        pane.hidden=clear;
        tools.classList.toggle("open",!clear || reading);
        const label=reading ? "Close note" : clear ? "Draw on misted glass" : "Clear glass";
        el("wipeAll").querySelector("span").textContent=label;
        el("wipeAll").title=label;
        el("penMode").setAttribute("aria-pressed",String(pen));
        el("penMode").textContent=pen?"Wipe":"Write";
        el("penMode").hidden=clear;
        el("nextNote").hidden=!season;
        el("nextNote").querySelector("span").textContent=reading?"Next note":"Read note";
        el("nextNote").title=reading?"Next note":"Read note";
        note.hidden=!season || (clear && !reading);
        note.setAttribute("aria-hidden",String(!reading));
        if (season) {
            note.querySelector("strong").textContent=season==="christmas"?"Merry Christmas, Noida!":"Next stop, 2027!";
            note.querySelector("span").textContent=messages[season][index];
        }
        paint(0); schedule();
    }

    function paint(dt) {
        ctx.clearRect(0,0,w,h);
        if (clear) return;
        if (touched && performance.now()-touched>(pen?6500:3500) && !reduced.matches) {
            ink.globalCompositeOperation="source-over";
            ink.fillStyle="rgba(255,255,255,"+(1-Math.exp(-dt/2.6))+")";
            ink.fillRect(0,0,w,h);
        }
        ctx.globalAlpha=season?1:.67;
        ctx.drawImage(texture,0,0,w,h);
        ctx.globalAlpha=1;
        for (const d of drops) {
            d.y+=dt*d.v;
            if (d.y>h+8) {d.y=-6;d.x=random()*w;}
            const trail=ctx.createLinearGradient(0,d.y-38,0,d.y);
            trail.addColorStop(0,"transparent"); trail.addColorStop(1,"#f2fcff69");
            ctx.fillStyle=trail; ctx.fillRect(d.x-1,d.y-38,2,38);
            drop(ctx,d.x,d.y,2.6);
        }
        ctx.globalCompositeOperation="destination-in";
        ctx.drawImage(mask,0,0,w,h);
        ctx.globalCompositeOperation="source-over";
        if (!touched) {
            ctx.textAlign="center"; ctx.fillStyle="#102c40";
            ctx.font="600 15px system-ui";
            ctx.fillText(pen?"Write on the glass":season?"Wipe to find a hidden note":"Wipe to see Noida at night",w/2,h/2+15,w-18);
        }
    }

    function schedule() {
        if (frame || clear || !visible || document.hidden || reduced.matches) return;
        frame=requestAnimationFrame(time=>{
            frame=0;
            if (time-last>=50) {
                paint(Math.min(.1,(time-last)/1000)); last=time;
            }
            schedule();
        });
    }
    function wipe(e) {
        if (clear || !e.isPrimary || (pen && !e.buttons)) return;
        const bounds=pane.getBoundingClientRect();
        const x=e.clientX-bounds.left, y=e.clientY-bounds.top;
        const radius=pen?7:e.pointerType==="touch"?45:36;
        const start=lastPoint || {x,y};
        const steps=Math.max(1,Math.ceil(Math.hypot(x-start.x,y-start.y)/(radius*.4)));
        ink.globalCompositeOperation="destination-out";
        for (let i=1;i<=steps;i++) {
            const a=start.x+(x-start.x)*i/steps, b=start.y+(y-start.y)*i/steps;
            const brush=ink.createRadialGradient(a,b,0,a,b,radius);
            brush.addColorStop(0,"black");brush.addColorStop(.65,"black");brush.addColorStop(1,"transparent");
            ink.fillStyle=brush; ink.fillRect(a-radius,b-radius,2*radius,2*radius);
        }
        lastPoint={x,y}; touched=performance.now();
        if (reduced.matches) paint(0);
    }
    pane.onpointerdown=e=>{lastPoint=null; pane.setPointerCapture(e.pointerId); wipe(e);};
    pane.onpointermove=wipe;
    pane.onpointerleave=pane.onpointercancel=pane.onpointerup=()=>{lastPoint=null;};
    el("wipeAll").onclick=()=>{
        clear=reading || !clear;reading=pen=false;reset();
    };
    el("penMode").onclick=()=>{pen=!pen;clear=false;reset();};
    el("nextNote").onclick=()=>{
        if (reading) index=(index+1)%messages[season].length;
        reading=clear=true;pen=false;reset();
    };
    function close(){
        if(clear && !reading) return;
        clear=true;reading=pen=false;reset();
    }
    el("pickup").addEventListener("click",close);
    document.addEventListener("keydown",e=>{
        if (e.key==="Escape" && (!clear || reading)) {
            close();
            el("wipeAll").focus();
        }
    });
    function sync() {
        const kind=root.dataset.winterNote;
        season=Object.hasOwn(messages,kind)?kind:null;
        index=0;pen=reading=false;clear=true;
        el("nextNote").hidden=!season;
        resize();
    }
    tools.hidden=false;
    new ResizeObserver(resize).observe(pane.parentElement);
    new MutationObserver(sync).observe(root,{attributes:true,attributeFilter:["data-winter-note"]});
    if (window.IntersectionObserver) new IntersectionObserver(([entry])=>{
        visible=entry.isIntersecting; schedule();
    }).observe(pane);
    document.addEventListener("visibilitychange",schedule);
    reduced.addEventListener("change",schedule);
    sync();
})();
