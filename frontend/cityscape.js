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
  // Zenith, low sky, horizon, shadow, window reflection and haze.
  const colors = {
    sunset:["#372653","#f46964","#ffe694","#141c35","#ffb466","#9e425f"],
    dawn:  ["#264879","#b9a3d6","#ffe7b4","#282f56","#ffa69e","#76688d"],
    day:   ["#10529c","#58bded","#ffecc5","#103057","#92dfff","#5aa2bf"],
    night: ["#030c24","#145080","#8ddad8","#06152e","#59d6ef","#224374"],
    rain:  ["#162647","#477da0","#a2bfc7","#091834","#80cced","#386080"],
    storm: ["#0b102d","#413d74","#8388af","#090e23","#878fe6","#323552"],
    fog:   ["#385275","#95adc8","#ffdcbe","#1e2e4b","#b7dae1","#778ba6"]
  };
  const TAU = Math.PI * 2;
  let pending, last = "";
  function requestPaint() {
    if (!pending) pending = requestAnimationFrame(paint);
  }
  function paint() {
    pending = 0;
    const w = scene.clientWidth, h = scene.clientHeight;
    if (!w || !h) return;
    const {hour,sky,night,storm,rain,fog} = card.dataset;
    const mode = hour || (storm==="true" ? "storm" : rain==="true" ? "rain" :
      fog ? "fog" : sky==="sunset" ? "sunset" : night==="true" ? "night" :
      sky==="day" ? "day" : sky==="cloudy" || sky==="cold" ? "fog" : "sunset");
    const rail = scene.querySelector(".viaduct").offsetHeight;
    const scale = Math.min(devicePixelRatio || 1, 2, Math.sqrt(1450000/(w*h)));
    const key = [mode,!!hour,w,h,rail,scale].join();
    if (last === key) return;
    const [zenith,low,horizon,ink,glass,haze] = colors[mode];
    const dark = ["rain","night","storm"].includes(mode);
    const moon = mode==="night", wet = mode==="storm" || mode==="rain";
    const compact = rail < 90;
    const track = h-rail;
    if (track < 2) return;
    const xSun = w * (compact && !hour ? .746 : .68);
    const offset = compact && !hour ? Math.max(0,track-174) : 0;
    const height = Math.max(1,track-offset);
    const shore = offset + height*.80;
    const ySun = offset + height * (moon ? .31 : .47);
    const radius = Math.min(w*.088,height*.204,78);
    const floor = h - (rail>75 ? 16 : 11);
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
    box(0,0,w,h,fade(offset*.64,shore,zenith,low,horizon));
    if (moon) {
      for (let i=0;i<w*.32;i++) {
        const x=rand()*w,y=rand()*track*.72,r=.22+rand()**5*1.05;
        oval(x,y,r,r,"#fff6dfc0");
        if (r>1) {
          box(x-.35,y-3,.7,6,"#fff8daac");
          box(x-2.8,y-.35,5.6,.7,"#fff8daac");
          halo(x,y,8,"#80cdff66");
        }
      }
    }
    if (!wet && mode!=="fog") {
      halo(xSun,ySun,radius*4.8,moon?"#589fffaa":"#ffb068de");
      halo(xSun,ySun,radius*2.2,moon?"#86e3f9bf":"#fffab6bb");
      oval(xSun,ySun,radius,radius,moon?"#fbfaff":fade(ySun-radius,ySun+radius,"#fffff1","#ffe789"));
      if (moon) {
        for(let i=0;i<25;i++) {
          const a=rand()*TAU,d=rand()*radius*.79;
          oval(xSun+Math.sin(a)*d,ySun+Math.cos(a)*d,radius*(.03+rand()*.12),radius*.06,"#91c3eb26");
        }
      }
    }
    // Layered cloud banks with a narrow sunlight rim along the high edges.
    function bank(x,y,size) {
      const lobes=[];
      for(let i=0;i<36;i++){
        const u=rand()*2-1;
        const r=(1-Math.abs(u))*(.18+rand()*.43)+.04;
        lobes.push([x+u*size,y-size*(.09+.23*rand())*r,size*r*.65,size*r*.45]);
      }
      const light=moon?"#b5baf8":dark?"#91bdd8":mode==="day"?"#fff7eb":"#ffda8b";
      const fill=fade(y-size*.28,y+size*.14,mode==="day"?"#fffdec":haze,mode==="day"?"#9ac9eb":low);
      for (const p of lobes) oval(...p,light);
      for (const [a,b,c,d] of lobes) oval(a,b+1.3,c,d,fill);
      for(let i=0;i<13;i++){
        const a=x+(rand()-.5)*size*2.8;
        oval(a,y+size*(rand()*.19-.04),size*(.08+.24*rand()),.4+rand()*1.4,light);
      }
    }
    seed=248;
    ctx.globalAlpha=moon ? .36 : .7;
    bank(xSun-radius*3.9,offset+height*.47,radius*2.6);
    bank(xSun+radius*3.7,offset+height*.4,radius*2.5);
    ctx.globalAlpha=.46;
    bank(xSun+radius*.95,ySun+radius*.84,radius*1.4);
    if(wet) bank(xSun,offset+height*.28,radius*4);
    ctx.globalAlpha=1;
    for(let i=0;i<4;i++){
      const x=xSun-radius*(1.32+i*.29),y=ySun-radius*(.32+Math.sin(i*3.9)*.29);
      const b=2+rand()*3;
      if(!dark) path([x-b,y-b*.55,x-1,y-b*.37,x,y,x+2,y-b*.7,x+b,y-b*.8,x,y+1.4],ink);
    }
    // Riverfront silhouette. Light changes never reseed the architecture.
    seed=684;
    ctx=surface(1);
    const u = Math.max(.25,Math.min(height/205,w/500));
    const day = mode==="day";
    const edge = moon ? "#abf8ff" : day ? "#fffdf1" : "#ffdf91";
    const lit = day ? "#e1faff" : "#ffce85";
    // Hazy residential sectors, then the glass towers on the riverbank.
    for(let row=0;row<3;row++){
      ctx.globalAlpha=.28+row*.17;
      for(let x=-1;x<w;){
        const b=(6+rand()*18)*u;
        const y=shore-(9+row*6+rand()*26)*u;
        box(x,y,b,shore-y,row===2?ink:haze);
        box(x+b*.21,y-3*u,b*.56,4*u,haze);
        x+=b+rand()*3*u;
      }
    }
    ctx.globalAlpha=1;
    function block(x,b,rise,crown=false) {
      const y=shore-rise, side=x<xSun?1:-1;
      ctx.save();
      ctx.translate(side===1?x:x+b,y);
      ctx.scale(side,1);
      const slope=crown?b*.44:0;
      path([0,0,b*.71,-slope,b,0,b,rise,0,rise],fade(-slope,rise,ink,haze,ink));
      path([b*.71,-slope,b,0,b,rise,b*.71,rise],fade(0,rise,glass,haze,ink));
      for(let j=3*u;j<rise;j+=4*u) {
        box(0,j,b,.9*u,ink);
        for(let k=2*u;k<b-2*u;k+=4*u){
          const chance=rand();
          if(chance>.54)box(k,j+u,2.2*u,1.45*u,chance>.84?lit:glass+"85");
        }
      }
      box(0,0,1.5*u,rise,ink);
      box(b-u,0,u,rise,edge);
      if(crown){
        path([0,0,b*.71,-slope,b*.71,-slope+2*u,0,2*u],edge);
        box(b*.7,-slope,u,rise+slope,edge);
        for(let i=1;i<5;i++)box(i*b*.135,-slope*i*.18,u,rise+slope*i*.18,ink);
        box(b*.7,-slope-10*u,u,10*u,ink);
        oval(b*.7,-slope-10*u,1.4,1.4,"#ff6356");
      }
      ctx.restore();
    }
    for(let x=-10;x<w;){
      const b=(13+rand()*25)*u;
      const rise=(26+rand()*54)*u;
      if(x+b<xSun-radius*1.55 || x>xSun+radius*1.55)block(x,b,rise);
      x+=b+rand()*19*u;
    }
    const cluster=xSun-radius*1.55;
    block(cluster-82*u,29*u,89*u);
    block(cluster-52*u,32*u,116*u,true);
    block(cluster-19*u,21*u,71*u);
    block(xSun+radius*1.23,25*u,85*u,true);
    block(xSun+radius*1.23+27*u,29*u,59*u);
    if(!dark)halo(xSun,shore-radius*.43,radius*2.3,"#ffaf5680");

    // Mirror this exact skyline into the Yamuna before adding broken light.
    const depth=track-shore;
    box(0,shore,w,depth,fade(shore,track,haze,ink));
    ctx.save();
    ctx.translate(0,shore);
    ctx.scale(1,-1);
    ctx.globalAlpha=.57;
    ctx.drawImage(ctx.canvas,0,(shore-depth)*scale,w*scale,depth*scale,0,-depth,w,depth);
    ctx.restore();
    box(0,shore-2,w,3,ink);
    for(let i=0;i<w/3;i++){
      const x=rand()*w;
      box(x,shore-2,rand()*3+1,1,lit);
      box(x,shore+1,1,rand()*depth,glass+"3d");
    }
    for(let i=0;i<w*1.4;i++){
      const x=rand()*w,y=shore+rand()*depth;
      box(x,y,rand()*14,.75,rand()>.5?ink+"60":glass+"40");
    }
    if(!wet && mode!=="fog"){
      halo(xSun,shore,radius*1.8,edge+"66");
      for(let i=0;i<135;i++){
        const t=rand(),dx=(rand()-rand())*radius*(1.3-t*.7);
        box(xSun+dx,shore+t*depth,rand()*12+1,.6+rand(),edge+"bf");
      }
    }
    if(mode==="fog")box(0,offset,w,track-offset,fade(offset,track,horizon+"00",low+"bb"));
    box(0,track,w,rail,fade(track,floor,"#0b132bc4",ink+"50",ink));
    // Lit tree line and distant headlights below the elevated track.
    for(let x=0;x<w;x+=7+rand()*14){
      const y=floor-rand()*rail*.39;
      for(let i=0;i<16;i++){
        const r=2+rand()*8;
        oval(x+rand()*19-10,y+rand()*14,r,r,rand()<.35?"#17445a":ink);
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
      if(mode!=="day"){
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
    card.dataset.light=mode;
    card.classList.add("illustrated");
    button.hidden=false;
    last=key;
  }

  function choose(hour) {
    const open = !!hour;
    if (open && card.dataset.hour && card.dataset.hour!==hour && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
      const old = document.createElement("canvas");
      old.className = "city-transition";
      old.width=layers[0].canvas.width;
      old.height=layers[0].canvas.height;
      const ctx=old.getContext("2d");
      if(ctx){
        for (const c of layers.slice(0,2)) ctx.drawImage(c.canvas,0,0);
        scene.querySelector(".city-transition")?.remove();
        scene.querySelector(".city-towers").after(old);
        old.animate([{opacity:1},{opacity:0}],{duration:480,easing:"ease-in-out",fill:"forwards"}).onfinish=()=>old.remove();
      }
    }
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
  button.addEventListener("click",()=>{
    const current=choices.find(b=>b.dataset.hour===card.dataset.light);
    choose(card.dataset.hour ? null : current?.dataset.hour || "sunset");
  });
  choices.forEach(b=>b.addEventListener("click",()=>choose(b.dataset.hour)));
  card.addEventListener("keydown",e=>{
    if(e.key==="Escape" && card.dataset.hour) {choose(null);button.focus();}
  });
  // Direct review links may open the art without overriding source readings.
  const review = new URLSearchParams(location.search).get("city");
  if (choices.some(b=>b.dataset.hour===review)) choose(review);
  new ResizeObserver(requestPaint).observe(scene);
  new MutationObserver(requestPaint).observe(card,{attributes:true,
    attributeFilter:["data-sky","data-night","data-storm","data-rain","data-fog"]});
  requestPaint();
})();
