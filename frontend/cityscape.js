// A small illustrated streetscape. Cache the scenery on canvases and let
// the existing CSS timeline handle the vehicles, doors and passenger.
(() => {
  "use strict";
  const card = document.querySelector("#noidaWeather");
  if (!card || !window.ResizeObserver) return;
  const scene = card.querySelector(".weather-scene");
  const layers = ["sky", "towers", "lamps"].map(name => scene.querySelector(".city-" + name).getContext("2d"));
  if (layers.some(c => !c)) return;
  const button = card.querySelector("#viewCity");
  const hours = card.querySelector("#cityHours");
  const choices = [...hours.querySelectorAll("button")];
  // Only request the selected painting, leaving the SVG fallback in place
  // until it decodes. Weather updates can overtake a manual scene change.
  const TAU = Math.PI * 2;
  // Let the first weather response choose a painting before falling back to sunset.
  let waiting = true;
  setTimeout(() => {waiting = false; requestPaint();}, 1200);
  let pending, last = "", current, loading, failed;
  function requestPaint() {
    if (!pending) pending = requestAnimationFrame(paint);
  }
  function load(url) {
    if (url === loading || url === failed) return;
    const img = new Image();
    loading = url;
    img.decoding = "async";
    img.onload = () => {
      if (loading !== url) return;
      current = img;
      failed = loading = null;
      requestPaint();
    };
    img.onerror = () => {
      if (loading !== url) return;
      failed = url;
      loading = null;
      current = null;
      last = "";
      card.classList.remove("painted");
      for (const c of layers) c.canvas.width = 0;
    };
    img.src = url;
  }
  function paint() {
    pending = 0;
    const w = scene.clientWidth, h = scene.clientHeight;
    if (!w || !h) return;
    const {hour,sky,night,storm,rain,fog} = card.dataset;
    if (waiting && !hour && (!sky || sky==="neutral")) return;
    const wet = !hour && (storm==="true" || rain==="true");
    const mode = hour || (sky==="sunset" ? "sunset" : night==="true" ? "night" :
      sky && sky!=="neutral" ? "day" : "sunset");
    const rail = scene.querySelector(".viaduct").offsetHeight;
    const compact = rail < 90;
    const url = "assets/noida-" + mode + (w <= 600 ? "-small" : "") + ".webp";
    if (current?.getAttribute("src") !== url) {
      load(url);
      return;
    }
    // A fast second click may have restored the existing image.
    loading = null;
    const scale = Math.min(devicePixelRatio || 1, 2, Math.sqrt(1450000/(w*h)));
    const key = [mode,!!hour,wet,fog,sky,w,h,rail,scale].join();
    if (last === key) return;
    const track = h-rail;
    if (track < 2) return;
    const floor = h - (compact ? 11 : 16);
    const ink = mode==="day" && !wet ? "#164352" : "#121e39";
    const lit = mode!=="day" || wet;
    const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    scene.querySelector(".city-transition")?.remove();
    if (last && !reduced && layers[0].canvas.width===Math.round(w*scale) && layers[0].canvas.height===Math.round(h*scale)) {
      const old = document.createElement("canvas");
      old.className = "city-transition";
      old.width=layers[0].canvas.width;
      old.height=layers[0].canvas.height;
      const context=old.getContext("2d");
      if(context) {
        for (const c of layers.slice(0,2)) context.drawImage(c.canvas,0,0);
        scene.querySelector(".city-towers").after(old);
        old.animate([{opacity:1},{opacity:0}],{duration:560,easing:"ease-in-out",fill:"forwards"}).onfinish=()=>old.remove();
      }
    }
    let seed=1376;
    function rand() {
      seed = (Math.imul(1664525,seed) + 1013904223) >>> 0;
      return seed/4294967296;
    }
    function surface(i) {
      const c=layers[i];
      c.canvas.width=Math.round(w*scale);
      c.canvas.height=Math.round(h*scale);
      c.scale(scale,scale);
      return c;
    }
    let ctx=surface(0);
    function box(x,y,b,d,fill) {
      ctx.fillStyle=fill;
      ctx.fillRect(x,y,b,d);
    }
    function oval(x,y,rx,ry,fill) {
      ctx.fillStyle=fill;
      ctx.beginPath();
      ctx.ellipse(x,y,rx,ry,0,0,TAU);
      ctx.fill();
    }
    function path(points,fill) {
      ctx.fillStyle=fill;
      ctx.beginPath();
      for (let i=0;i<points.length;i+=2) ctx.lineTo(points[i],points[i+1]);
      ctx.fill();
    }
    function fade(y1,y2,...stops) {
      const g=ctx.createLinearGradient(0,y1,0,y2);
      stops.forEach((color,i)=>g.addColorStop(i/(stops.length-1),color));
      return g;
    }
    function halo(x,y,r,color) {
      const g=ctx.createRadialGradient(x,y,0,x,y,r);
      g.addColorStop(0,color);
      g.addColorStop(1,color.slice(0,7)+"00");
      box(x-r,y-r,2*r,2*r,g);
    }
    // Crop the artwork without stretching it. Leave the horizon visible
    // above the train, and let the foliage continue under the bridge.
    const ratio=current.naturalWidth/current.naturalHeight;
    const width=Math.max((track+rail*.44)*ratio, w*(hour ? 1 : .8));
    const height=width/ratio;
    const x=width<w ? w-width : (w-width)*(compact ? (hour ? .56 : .34) : .58);
    const y=Math.min(0, track-height*(mode==="night" ? .79 : .88));
    box(0,0,w,h,ink);
    ctx.save();
    if (wet) ctx.filter="saturate(.44) brightness(.64)";
    else if (!hour && (sky==="cloudy" || fog)) ctx.filter="saturate(.55) brightness(.94)";
    ctx.drawImage(current,x,y,width,height);
    ctx.restore();
    if (x>0) {
      const seam=ctx.createLinearGradient(x,0,x+w*.22,0);
      seam.addColorStop(0,ink);seam.addColorStop(1,ink+"00");
      box(x-1,0,w*.22+2,h,seam);
    }
    ctx=surface(1);
    box(0,track,w,rail,fade(track,floor,ink+"b8",ink+"55",ink));
    // A leafy verge with sunlit edges, under the viaduct.
    const leaves=lit ? ["#0a2031","#163648","#215051","#376451"] :
      ["#133b42","#16575a","#30846b","#8dad50"];
    for(let x=-15;x<w+20;x+=9+rand()*14) {
      const y=floor-rail*(.15+rand()*.37);
      oval(x,y+rail*.36,25,rail*.52,leaves[0]);
      for(let i=0;i<80;i++){
        const a=rand()*TAU,r=rand()*21;
        const dx=Math.cos(a)*r,dy=Math.sin(a)*r;
        const color=dy<-13 ? leaves[rand()>.5?2:3] : leaves[rand()>.47?1:0];
        oval(x+dx,y+13+dy,.6+rand()*4,.5+rand()*3,color);
      }
    }
    for(let i=0;i<w/8;i++){
      const x=rand()*w,y=floor-rand()*12,r=rand()*1.4;
      oval(x,y,r,r,rand()<.52?"#ffc771":"#ff7371");
    }
    box(0,floor,w,h-floor,fade(floor,h,"#50607c","#19192e","#090e24"));
    ctx=surface(2);
    // Lamps stand on the near side of the road. Keep the boarding bay clear.
    function lamp(x,dir) {
      const y=track+rail*.23, base=h-3;
      const bulb=x+dir*rail*.24;
      path([x-2,base,x-1,y+4,bulb,y-5,bulb,y-2,x+1.5,y+6,x+2.5,base],"#101a2c");
      box(x-4,base-7,8,8,"#11192d");
      box(x+1,y+7,.8,base-y-15,"#e9bd8177");
      box(bulb-7,y-6,14,4,"#0c2034");
      if(lit){
        path([bulb-5,y-2,bulb+5,y-2,bulb+29,base,bulb-29,base],fade(y,base,"#ffe4a755","#ffca6705"));
        halo(bulb,y,24,"#ffb9478f");halo(bulb,y,9,"#ffe889f9");
        oval(bulb,y-2,5,1.5,"#ffffde");
        for(let j=0;j<9;j++)oval(bulb+rand()*12-6,base-j,rand()*13,.6,"#ffbc6859");
      }
    }
    lamp(w*.064,1);lamp(w*.94,-1);
    if (w>780)lamp(w*.445,1);
    // Close foliage frames the street without covering the stop.
    for(const dir of [1,-1]){
      ctx.save();ctx.translate(dir===1?0:w,h);ctx.scale(dir,1);
      const width=Math.min(w*.14,146);
      for(let i=0;i<240;i++){
        const x=rand()*width,y=-((1-x/width)**2)*rand()*rail*.55;
        const a=rand()*1.7-1.55;
        ctx.beginPath();ctx.ellipse(x,y,6+rand()*6,2+rand()*2,a,0,TAU);
        ctx.fillStyle=rand()>.8?"#163544":"#081528";ctx.fill();
      }
      ctx.restore();
    }
    card.dataset.light=wet ? "rain" : mode;
    card.classList.add("painted");
    last=key;
  }

  function choose(hour) {
    const open = !!hour;
    if (open) card.dataset.hour=hour;
    else delete card.dataset.hour;
    button.setAttribute("aria-expanded",String(open));
    const label = open ? "Return to weather" : "Explore the illustrated city";
    button.setAttribute("aria-label",label);
    button.title=label;
    hours.hidden=!open;
    choices.forEach(b=>b.setAttribute("aria-pressed",String(b.dataset.hour===hour)));
    requestPaint();
  }
  button.addEventListener("click",()=>choose(card.dataset.hour ? null : "sunset"));
  choices.forEach(b=>b.addEventListener("click",()=>choose(b.dataset.hour)));
  card.addEventListener("keydown",e=>{
    if(e.key==="Escape" && card.dataset.hour) {choose(null);button.focus();}
  });
  // Direct review links may open the art without overriding source readings.
  card.classList.add("illustrated");
  button.hidden=false;
  const review = new URLSearchParams(location.search).get("city");
  if (choices.some(b=>b.dataset.hour===review)) choose(review);
  new ResizeObserver(requestPaint).observe(scene);
  new MutationObserver(requestPaint).observe(card,{attributes:true,
    attributeFilter:["data-sky","data-night","data-storm","data-rain","data-fog"]});
  requestPaint();
})();
