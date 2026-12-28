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
  const heading = card.querySelector("#cityHeading");
  // Only request the selected painting, leaving the SVG fallback in place
  // until it decodes. A resize or forecast can supersede an in-flight image.
  const TAU = Math.PI * 2;
  // Give the first forecast a chance to arrive before using the IST fallback.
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
  // Build two low-resolution, seamless strips only when we need weather.
  // Different scales of smooth noise break up the edges of the cloud banks.
  function bank(name, after, rgb, seed) {
    const canvas = document.createElement("canvas");
    canvas.className = name;
    const w=256, h=80;
    canvas.width=w*2;
    canvas.height=h;
    const c=canvas.getContext("2d");
    if (!c) return;
    const pixels=c.createImageData(w,h);
    const field=new Float32Array(w*h);
    const smooth=t=>t*t*(3-2*t);
    for (let n=4; n<=64; n*=2) {
      const grid=Float32Array.from({length:n*(n+1)},()=>{
        seed = (Math.imul(1664525,seed) + 1013904223) >>> 0;
        return seed/4294967296 - .5;
      });
      for(let y=0;y<h;y++) {
        const v=y*n/h, row=Math.floor(v)*n, fy=smooth(v%1);
        for(let x=0;x<w;x++) {
          const u=x*n/w, a=row+Math.floor(u), b=row+((Math.floor(u)+1)%n), fx=smooth(u%1);
          const top=grid[a]*(1-fx)+grid[b]*fx;
          const bottom=grid[a+n]*(1-fx)+grid[b+n]*fx;
          field[y*w+x]+=(top*(1-fy)+bottom*fy)*4/n;
        }
      }
    }
    for (let i=0;i<field.length;i++) {
      const k=i*4;
      pixels.data[k]=rgb[0];pixels.data[k+1]=rgb[1];pixels.data[k+2]=rgb[2];
      pixels.data[k+3]=255*(.46+field[i]*1.2);
    }
    c.putImageData(pixels,0,0);
    c.putImageData(pixels,w,0);
    scene.querySelector(after).after(canvas);
  }

  function paint() {
    pending = 0;
    const w = scene.clientWidth, h = scene.clientHeight;
    if (!w || !h) return;
    const {phase,sky,storm,rain,fog,crosswind} = card.dataset;
    const haze=Number(card.dataset.haze)||0;
    const cloud=(Number(card.dataset.cloud)||0)/100;
    if (waiting && !phase) return;
    const expanded = !heading.hidden;
    const wet = storm==="true" || rain==="true";
    const mode = phase || fallbackPhase();
    const rail = scene.querySelector(".viaduct").offsetHeight;
    const compact = rail < 90;
    const url = "assets/noida-" + mode + (w <= 600 ? "-small" : "") + ".webp";
    if (current?.getAttribute("src") !== url) {
      load(url);
      return;
    }
    // Ignore pending loads if the existing image fits again.
    loading = null;
    const scale = Math.min(devicePixelRatio || 1, 2, Math.sqrt(1450000/(w*h)));
    const key = [mode,expanded,wet,storm,fog,haze,cloud,crosswind,sky,w,h,rail,scale].join();
    if (last === key) return;
    const track = h-rail;
    if (track < 2) return;
    const floor = h - (compact ? 11 : 16);
    const ink = mode==="day" && !wet ? "#164352" : "#121e39";
    const lit = mode!=="day" || wet || !!fog;
    const night = mode==="night";
    const deck = wet ? 1 : cloud;
    const air = night ? "#94afc3" : "#dfe8e9";
    if ((fog || wet || cloud>.24) && !scene.querySelector(".cloud-bank")) {
      bank("cloud-bank",".city-sky",[211,222,230],187);
      bank("street-mist",".viaduct",[216,231,232],348);
    }
    scene.querySelector(".cloud-bank")?.toggleAttribute("hidden",!fog && deck<=.24);
    scene.style.setProperty("--cloud-opacity",fog ? .35 : Math.max(0,deck-.24)*.48);
    scene.style.setProperty("--drift-time", Math.max(22,85-2*Math.abs(crosswind||0))+"s");
    scene.style.setProperty("--drift-way", Number(crosswind)>0 ? "normal" : "reverse");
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
    const width=Math.max((track+rail*.44)*ratio, w*(expanded ? 1 : .8));
    const height=width/ratio;
    const x=width<w ? w-width : (w-width)*(compact ? (expanded ? .56 : .34) : .58);
    const y=Math.min(0, track-height*(mode==="night" ? .79 : .88));
    box(0,0,w,h,ink);
    ctx.save();
    if (fog) ctx.filter="saturate(.3) blur("+(haze*haze*3.5*scale)+"px)";
    else if (wet) ctx.filter="saturate(.48) brightness(.67)";
    else if (deck>=.8) ctx.filter="saturate(.47) brightness(.86)";
    ctx.drawImage(current,x,y,width,height);
    ctx.restore();
    if (x>0) {
      const seam=ctx.createLinearGradient(x,0,x+w*.22,0);
      seam.addColorStop(0,ink);seam.addColorStop(1,ink+"00");
      box(x-1,0,w*.22+2,h,seam);
    }
    if (deck>.24) {
      const grey = storm==="true" ? "#111a35" : night ? "#283749" : wet ? "#364962" : "#687e91";
      ctx.globalAlpha=deck;
      box(0,0,w,track,fade(0,track,grey+"fe",grey+"d9",grey+"20"));
      ctx.globalAlpha=1;
    }
    // Contrast drops first across the distant towers. Streetlights remain
    // visible through the shorter column of air between us and the kerb.
    if (haze) {
      ctx.globalAlpha=haze;
      box(0,0,w,track+12,fade(0,track,night?"#374962":"#9aaebb",air+"ce",air));
      if (fog) {
        for(let i=0;i<w/22;i++) {
          const cx=rand()*w, cy=track-5-rand()*rail*.44;
          halo(cx,cy,6+rand()*13,"#ffce8766");
          halo(cx,cy,2+rand()*4,"#fff1c4ab");
        }
      }
      ctx.globalAlpha=1;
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
    if (haze) {
      ctx.globalAlpha=haze;
      box(0,track,w,floor-track,fade(track,floor,air+"a0",air+"4a",air+"85"));
      ctx.globalAlpha=1;
    }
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
        if (fog || wet) {
          halo(bulb,y,rail*.71,"#ffc06c66");
          halo(bulb,y,rail*.41,"#ffe29c66");
          if (wet) {
            for(let j=0;j<14;j++) {
              oval(bulb+rand()*24-12,h-rand()*(h-floor),3+rand()*15,.6,"#ffcf7b80");
            }
          }
        }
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
    card.classList.add("painted");
    last=key;
  }

  // Only the clear strip of sky needs repainting. Keep the street and the
  // much larger panorama cached, including during a fireworks display.
  function skyLife() {
    const canvas = scene.querySelector(".sky-life");
    const c = canvas.getContext("2d");
    if (!c || !window.IntersectionObserver) return;
    const root = document.documentElement;
    const reduce = matchMedia("(prefers-reduced-motion: reduce)");
    let visible=false, frame=0, lastTime=0, t=0, w=0, h=0, showBirds=false, celebrate=false;
    const birds = [[0,0,1,0],[-38,-10,.82,2.1],[-73,5,.72,4.2],[-101,-3,.57,1.2]];
    function flight() {
      const small=w<600;
      const duration=small?17:25;
      const lead=(w+180)*((t/duration+.63)%1)-34;
      const scale=small ? .86 : 1.1;
      for(const [dx,dy,size,delay] of birds) {
        const x=lead+dx*scale;
        if(x<-24 || x>w+24) continue;
        const time=t+delay;
        const lift=Math.sin(time*1.04);
        const y=h*(.65-.22*x/w)+scale*(dy+4*lift+6*Math.sin(t*.65));
        c.save();
        c.translate(x,y);
        c.rotate(-.14+.13*Math.cos(time*.95));
        c.scale(scale*size,scale*size);
        // Broad, fingered wingtips bend behind the wrist. Short groups of
        // downstrokes alternate with long glides and a shallow bank.
        const beat=time%(4.6+size);
        const power=Math.max(0,Math.min(1,beat*4,(1.45-beat)*4));
        const a=beat*TAU*(2.7+.33/size);
        function wing(side) {
          const rise=-2.8+power*5.4*Math.sin(a)+side*lift*1.8;
          const tip=rise-1+power*3.7*Math.sin(a-.86);
          c.save(); c.scale(side,1);
          c.beginPath(); c.moveTo(-1,1);
          c.quadraticCurveTo(4,rise+3,9,tip+2);
          c.lineTo(12,tip+2);c.lineTo(10,tip+.9);c.lineTo(13.5,tip);
          c.lineTo(10,tip-.2);c.lineTo(13,tip-1);
          c.bezierCurveTo(8,tip-1.4,5,rise-2,0,-.9);
          c.closePath();c.fill();c.restore();
        }
        c.fillStyle="#344054";wing(-1);
        c.fillStyle="#142035";wing(1);
        c.beginPath();c.moveTo(-4,2.8);c.lineTo(-2,.6);
        c.bezierCurveTo(-1,-2,1,-2,3,-1.5);c.lineTo(4,-.6);
        c.lineTo(5.6,-.2);c.lineTo(3,.2);c.quadraticCurveTo(1,2,-1,1.5);
        c.lineTo(-3,3.6);c.closePath();c.fill();c.restore();
      }
    }
    const shells = [
      [.62,.47,0,"#ffda7f",1], [.8,.58,.94,"#ff91b3",.69],
      [.68,.41,2.66,"#99edff",.8],[.54,.44,4.34,"#ffd585",.94],
      [.45,.44,6.4,"#b6b5ff",.64],[.78,.52,7.25,"#ffc483",.82]
    ];
    function display() {
      c.save();
      const day=card.dataset.light==="day";
      if (!day) c.globalCompositeOperation="lighter";
      for(const [px,py,offset,color,size] of shells) {
        const age=(t+9.38-offset)%9;
        if(age>2.15) continue;
        // Leave the moon and the corner controls clear on narrow phones.
        const x=w*px, y=h*(py+(w<600 ? .08 : 0)), r=Math.min(w*.17,h*.34)*size;
        if(age<.33) {
          const top=y+(h-y)*(1-age/.33)**2;
          c.fillStyle=color;c.fillRect(x,top,1.6,14);
          continue;
        }
        const life=(age-.33)/1.82;
        const glow=c.createRadialGradient(x,y,0,x,y,r);
        glow.addColorStop(0,color+"80");glow.addColorStop(1,color+"00");
        c.globalAlpha=(1-life)**3;c.fillStyle=glow;c.fillRect(x-r,y-r,r*2,r*2);
        c.strokeStyle=day ? (offset%2<1 ? "#b13965" : "#dc6a22") : color;
        c.fillStyle="#fff3bf";c.lineWidth=1.35;
        function distance(u) {return 1-Math.exp(-3.8*u)}
        const d=distance(life),prev=Math.max(0,life-.145),tail=distance(prev);
        for(let j=0;j<84;j++){
          const a=j*2.4+offset, speed=r*(.27+.73*((j*37)%83)/83);
          const vx=speed*Math.cos(a),vy=speed*Math.sin(a);
          const endX=x+vx*d, endY=y+vy*d+r*.52*life*life;
          c.globalAlpha=(1-life*life)*(.72+.28*Math.sin(j+life*19));
          c.beginPath();c.moveTo(x+vx*tail,y+vy*tail+r*.52*prev*prev);
          c.lineTo(endX,endY);c.stroke();
          c.fillRect(endX-.92,endY-.92,1.85,1.85);
        }
      }
      c.restore();
    }
    function tick(now) {
      if(now-lastTime>=40) {
        t+=lastTime ? Math.min((now-lastTime)/1000,.1) : 0;
        lastTime=now;
        c.clearRect(0,0,w,h);
        if(showBirds) flight();
        if(celebrate) display();
      }
      frame=requestAnimationFrame(tick);
    }
    function sync() {
      const {light,rain,fog}=card.dataset;
      celebrate=card.classList.contains("newyear-stop") && !root.classList.contains("christmas-motion-off");
      showBirds=!!light && light!=="night" && rain!=="true" && !fog && !celebrate;
      const active=visible && !document.hidden && !reduce.matches && !root.hasAttribute("data-reveal");
      scene.classList.toggle("weather-moving", active);
      const flying=active && (showBirds || celebrate);
      canvas.hidden=!flying;
      if(!flying) {
        cancelAnimationFrame(frame);frame=lastTime=0;
        return;
      }
      w=scene.clientWidth;
      h=Math.max(1,scene.clientHeight-scene.querySelector(".viaduct").offsetHeight-26);
      const ratio=Math.min(devicePixelRatio||1,1.5);
      if(canvas.width!==Math.round(w*ratio)||canvas.height!==Math.round(h*ratio)) {
        canvas.width=Math.round(w*ratio);canvas.height=Math.round(h*ratio);
        canvas.style.height=h+"px";
        c.setTransform(ratio,0,0,ratio,0,0);
      }
      if(!frame)frame=requestAnimationFrame(tick);
    }
    new IntersectionObserver(([entry])=>{visible=entry.isIntersecting;sync()}).observe(scene);
    new ResizeObserver(sync).observe(scene);
    const changes=new MutationObserver(sync);
    changes.observe(root,{attributeFilter:["class","data-reveal"]});
    changes.observe(card,{attributeFilter:["class","data-light","data-fog","data-rain","data-city-open"]});
    reduce.addEventListener?.("change",sync);
    document.addEventListener("visibilitychange",sync);
  }
  skyLife();

  // Open-Meteo supplies the sunrise/sunset phase via noida-weather.js.
  // If no forecast is available, keep lighting on Noida time, even abroad.
  const ist = new Intl.DateTimeFormat("en-GB", {timeZone:"Asia/Kolkata",hour:"2-digit",hourCycle:"h23"});
  function fallbackPhase() {
    const hour = Number(ist.format(Date.now()));
    if (hour < 6 || hour >= 19) return "night";
    if (hour === 6) return "dawn";
    return hour >= 17 ? "sunset" : "day";
  }
  function checkClock() {
    if (!document.hidden && !card.dataset.phase && card.dataset.light !== fallbackPhase()) requestPaint();
  }
  setInterval(checkClock,60000);
  document.addEventListener("visibilitychange",checkClock);
  window.addEventListener("pageshow",checkClock);

  function expand(open) {
    heading.hidden=!open;
    card.toggleAttribute("data-city-open",open);
    button.setAttribute("aria-expanded",String(open));
    const label = open ? "Collapse city view" : "Expand city view";
    button.setAttribute("aria-label",label);
    button.title=label;
    requestPaint();
  }
  button.addEventListener("click",()=>expand(heading.hidden));
  card.addEventListener("keydown",e=>{
    if(e.key==="Escape" && !heading.hidden) {expand(false);button.focus();}
  });
  card.classList.add("illustrated");
  button.hidden=false;
  // Older city links still open the illustration, without locking its lighting.
  expand(new URLSearchParams(location.search).has("city"));
  new ResizeObserver(requestPaint).observe(scene);
  new MutationObserver(requestPaint).observe(card,{attributes:true,
    attributeFilter:["data-phase","data-sky","data-night","data-storm","data-rain","data-fog","data-haze","data-cloud","data-crosswind"]});
})();
