// Small snowfields on top of the bus cards. No polling or location dependencies.
(()=>{
"use strict";
const list = document.getElementById("busList");
const fleet = document.getElementById("results");
if ((!list && !fleet) || !window.ResizeObserver || !window.IntersectionObserver) return;

const root = document.documentElement;
const reduce = matchMedia("(prefers-reduced-motion: reduce)");
const coarse = matchMedia("(pointer: coarse)");
const DRIFT_MS = 150_000;
const fields = new Map();
const visible = new Set();
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const random = Math.random;
let active = false, drag = null, frame = 0, prev = 0, ghost = null;
const status = document.createElement("span");
status.className = "snow-announcement";
status.setAttribute("role", "status");
function say(message) { status.textContent = message; }

function circle(c,x,y,r,color){
  c.fillStyle=color;c.beginPath();c.arc(x,y,r,0,Math.PI*2);c.fill();
}
function stroke(c,pts,width,color){
  c.strokeStyle=color;c.lineWidth=width;c.lineCap="round";c.beginPath();
  pts.forEach(([x,y])=>c.lineTo(x,y));c.stroke();
}
function ball(c,x,y,r,angle=0){
  c.save();c.translate(x,y);
  const grad=c.createRadialGradient(-r*.38,-r*.5,0,0,0,r);
  grad.addColorStop(0,"#fff");grad.addColorStop(.61,"#edf8ff");grad.addColorStop(1,"#adcfe9");
  circle(c,0,0,r+.8,"#759bbbc9");circle(c,0,0,r,grad);
  c.rotate(angle);
  for(let i=0;i<33;i++){
    const d=r*.86*Math.sqrt(i/33),t=i*2.4;
    circle(c,d*Math.cos(t),d*Math.sin(t),.35+i%3*.16,i%2?"#fff9":"#82b0cd55");
  }
  c.restore();
}
// Draw two distinct silhouettes. The third ball adds a torso and raises the head.
function stack(c, x, y, p, angle = 0) {
  if (p.n === 1) {
    ball(c, x, y - p.r, p.r, angle);
    return;
  }
  const big = p.n === 3;
  const head = big ? -65 : -42;
  const color = big ? "#d74040" : "#147b77";
  const look = p.look || 0;
  c.save();
  c.translate(x, y);
  c.scale(p.r / 18, p.r / 18);
  for (const sign of [-1, 1]) {
    c.save();
    c.scale(sign, 1);
    c.translate(0, big ? 0 : 20);
    stroke(c, [[7,-41],[20,-46],[28,-56]], 2.6, "#714330");
    stroke(c, [[23,-50],[30,-51]], 2, "#714330");
    c.restore();
  }
  ball(c, 0, -18, 18);
  if (big) ball(c, 0, -44, 14.3);
  for (let i = 0; i < (big ? 3 : 2); i++) {
    circle(c, 0, (big ? -24 : -13) - 9 * i, 2.05, "#193448");
  }
  c.translate(0, head);
  ball(c, 0, 0, 11.8);
  stroke(c, [[7,12],[11,24],[16,28]], 6, color);
  stroke(c, [[-10,11],[-3,13],[9,12]], 6, color);
  stroke(c, [[9,25],[13,22]], 2, "#fff5d1");
  c.save();
  c.translate(look * 2, 0);
  if (look < 0) c.scale(-1, 1);
  for (const side of [-1,1]) {
    circle(c, side*4, -1, 1.55, "#142739");
    circle(c, side*7, 3, 1.65, "#ffa699");
  }
  for (let i=-2; i<=2; i++) circle(c, i*1.8, 6-.45*i*i, .85, "#2e4556");
  c.fillStyle = "#f58221";
  c.beginPath();
  c.moveTo(-1,0); c.lineTo(9,2); c.lineTo(-1,4); c.fill();
  c.restore();
  c.translate(0,-6);
  c.rotate(-.095);
  c.beginPath(); c.arc(0,0,11.8,Math.PI,2*Math.PI);
  c.fillStyle = color; c.fill();
  for (let i=-7; i<=7; i+=4) stroke(c, [[i,-2],[i*.74,-8]],1.3,"#ffffff61");
  stroke(c, [[-11,0],[11,0]],4.6,color);
  circle(c,0,-14,4.4,"#fff8e4");
  c.restore();
}
function fit(el,w,h){
  const d=Math.min(devicePixelRatio||1,2);
  el.width=Math.round(w*d);el.height=Math.round(h*d);
  const c=el.getContext("2d");c.scale(d,d);return c;
}
function layout(f) {
  // Only reserve extra space on a card that actually has a ball or drift.
  const top = Math.max(0, ...f.piles.map(p => p.n));
  const room = [36, 58, 79, 105][top] + (f.drifts.length ? 38 : 0);
  const host = f.row ? f.el : f.card;
  host.style.setProperty("--snow-space", room + "px");
}
function fresh(f) {
  f.piles = [];
  f.bits = [];
  f.flakes = [];
  f.seed = random()*100;
  f.ice = null;
  f.drifts = [];
  f.trail = [];
  f.touch = false;
  f.pointer = undefined;
  clearTimeout(f.timer);
  layout(f);
  if (f.visible) size(f);
}
function expire(f) {
  clearTimeout(f.timer);
  const now = Date.now();
  f.drifts = f.drifts.filter(d => d.until > now);
  if (f.drifts.length) {
    const wait = Math.min(...f.drifts.map(d => d.until)) - now;
    f.timer = setTimeout(() => expire(f), wait);
  }
  layout(f);
  if (f.visible) { size(f); draw(f); }
}
function breakApart(f,p) {
  const x = center(f,p);
  scatter(f,x,base(f,x)-34,48);
  // Store the impact relative to the card, so it survives rotation and GPS redraws.
  f.drifts.push({u:p.u, until:Date.now()+DRIFT_MS});
  if (f.drifts.length > 12) f.drifts.shift();
  expire(f);
  say("Snowman burst! Extra snow stays here for two and a half minutes.");
}
function depth(f,x) {
  let extra = 0;
  for (const d of f.drifts) {
    const t = (x-d.u*f.w) / Math.min(95, f.w*.43);
    if (Math.abs(t)<1) extra += 36*(1-t*t)**2;
  }
  return Math.min(38,extra);
}
function size(f){
  const w=f.el.clientWidth,h=f.el.clientHeight;
  if(w<30||h<10)return;
  if(w===f.w&&h===f.h&&f.ice)return;
  f.w=w;f.h=h;f.c=fit(f.el,w,h);
  const old=f.ice,n=Math.ceil(w/3)+1;
  f.ice=Array.from({length:n},(_,i)=>old?old[Math.round(i*(old.length-1)/(n-1))]:
    12+Math.sin(f.seed+i*.18)*2.4+Math.sin(i*.42)*1.5+random()*1.2);
  f.flakes=Array.from({length:Math.ceil(w*h/1600)},()=>flake(f,random()*h));
  draw(f);
}
function flake(f,y){return {x:random()*f.w,y,r:.65+random()*1.4,v:18+random()*24}}
function level(f,x){return f.ice[clamp(Math.round(x/3),0,f.ice.length-1)]+depth(f,x)}
function base(f,x){return f.h-5-Math.min(12,level(f,x)*.65)-depth(f,x)}
// The touch handle is a tiny electric bus pushing the ball. Its blade always
// points toward the fingertip, so reversing a swipe also reverses the plough.
function plough(c,x,y,direction,spin,scale=1) {
  c.save();
  c.translate(x,y);
  c.scale(direction*scale,scale);
  c.lineJoin = "round";
  c.beginPath();
  c.moveTo(-58,-8);
  c.lineTo(-58,-24);
  c.quadraticCurveTo(-58,-28,-53,-28);
  c.lineTo(-21,-28);
  c.quadraticCurveTo(-16,-28,-15,-24);
  c.lineTo(-10,-15);
  c.lineTo(-10,-6);
  c.lineTo(-58,-6);
  c.closePath();
  c.fillStyle="#4aceb2";
  c.fill();
  c.strokeStyle="#193e54";
  c.lineWidth=1.7;
  c.stroke();
  for (let i=0;i<4;i++) {
    c.fillStyle=i===3?"#ffd27d":"#23475e";
    c.fillRect(-55+i*9,-24,7,9);
  }
  c.fillStyle="#244762";
  c.fillRect(-57,-12,46,3);
  c.fillStyle="#ffde7c";
  c.fillRect(-14,-11,4,3);
  c.fillStyle="#ad4033";
  c.fillRect(-58,-12,3,5);
  stroke(c,[[-54,-28],[-46,-29],[-37,-28],[-21,-28]],3.2,"#effaff");
  circle(c,-24,-31,2.3,"#ffac33");
  for(const wheel of [-48,-20]) {
    circle(c,wheel,-5,5,"#142f43");
    circle(c,wheel,-5,2.6,"#b5d8e7");
    circle(c,wheel+1.5*Math.cos(spin),-5+1.5*Math.sin(spin),1,"#254665");
  }
  stroke(c,[[-11,-7],[-6,-7]],3,"#294961");
  stroke(c,[[-7,-14],[-5,-6],[-1,-2]],4,"#a94629");
  stroke(c,[[-6,-14],[-4,-7],[0,-3]],2.6,"#ffab57");
  c.restore();
}

function tracks(f) {
  const {c,w,h} = f;
  const now = performance.now();
  c.save();
  c.setLineDash([3,3]);
  for (const mark of f.trail) {
    c.globalAlpha = clamp(1-(now-mark.time)/4000,0,1);
    for (const y of [h-4,h-7]) {
      stroke(c,[[mark.start*w,y],[mark.end*w,y]],1.5,"#4e7894");
    }
  }
  c.restore();
  if (!f.piles.length && !f.drifts.length && drag?.target!==f) {
    plough(c,53,h-13,1,0,.72);
  }
}

// The mist is painted first, behind the snowman and entirely outside card text.
// Erase only that layer under a fingertip. Each stroke closes over four seconds.
function drawFog(f) {
  const {c, w, h} = f;
  c.save();
  const phase = reduce.matches ? 0 : prev / 2100;
  const band = Math.min(45, h*.7);
  for (let i=0; i<7; i++) {
    const x = w*i/6 + 8*Math.sin(phase+i);
    const y = h-band*(.55+.17*Math.cos(phase+i*3));
    const r = w*.21;
    c.save();
    c.translate(x,y);
    c.scale(1,band/r);
    const mist = c.createRadialGradient(0,0,0,0,0,r);
    mist.addColorStop(0,"rgba(169,206,227,.68)");
    mist.addColorStop(.48,"rgba(215,237,252,.46)");
    mist.addColorStop(1,"rgba(207,232,249,0)");
    circle(c,0,0,r,mist);
    c.restore();
  }
  c.globalCompositeOperation = "destination-out";
  const now = performance.now();
  f.trail = f.trail.filter(mark=>now-mark.time<4000);
  for (const mark of f.trail) {
    c.globalAlpha = Math.min(1, (4000-now+mark.time)/3200);
    stroke(c,[[mark.start*w,h-19],[mark.end*w,h-19]],50,"#fff");
  }
  c.restore();
}
function wipe(f, start, end) {
  f.touch = true;
  f.pointer = undefined;
  if (reduce.matches) return;
  f.trail.push({start:start/f.w, end:end/f.w, time:performance.now()});
  if (f.trail.length>36) f.trail.shift();
}
function draw(f){
  if(!f.ice || !f.c)return;
  const {w,h,c,ice}=f;
  c.clearRect(0,0,w,h);
  if (coarse.matches || f.touch) drawFog(f);
  if(!reduce.matches)for(const a of f.flakes)circle(c,a.x,a.y,a.r,"#f2fbffcc");
  // Drifts follow the sampled surface. A short lip hangs over the rim.
  const snow=c.createLinearGradient(0,h-23-(f.drifts.length?30:0),0,h);
  snow.addColorStop(0,"#fff");snow.addColorStop(.6,"#ecf9ff");snow.addColorStop(1,"#a4cbe5");
  c.fillStyle=snow;c.beginPath();c.moveTo(0,h-4);
  for(let i=0;i<ice.length;i++){
    const x=Math.min(w,i*3),d=Math.min(1,x/12,(w-x)/12);
    c.lineTo(x,h-4-(ice[i]+depth(f,x))*d);
  }
  for(let x=w;x>0;x-=3)c.lineTo(x,h-3+1.55*Math.sin(x*.13+f.seed));
  c.closePath();c.fill();c.strokeStyle="#89afcbad";c.lineWidth=1;c.stroke();
  if (coarse.matches || f.touch) tracks(f);
  for(const p of f.piles){
    const x=p.u*w,y=base(f,x);
    c.fillStyle="#5286a64d";c.beginPath();c.ellipse(x,y,p.r*.86,3,0,0,Math.PI*2);c.fill();
    stack(c,x,y,p,p.spin);
  }
  if(drag?.target===f&&drag.snap){
    const x=drag.snap.u*w;
    c.save();c.setLineDash([3,3]);c.lineWidth=2;c.strokeStyle="#ffc874";
    c.beginPath();c.arc(x,Math.max(15,base(f,x)-(drag.snap.n===1?38:60)),13,0,Math.PI*2);c.stroke();c.restore();
  }
  for(const a of f.bits)circle(c,a.x,a.y,a.r,"#fff");
}
function scatter(f,x,y,n){
  if(reduce.matches)return;
  for(let i=0;i<n&&f.bits.length<50;i++)f.bits.push({x,y,r:.8+random()*2,vx:random()*136-68,vy:-30-random()*100});
}
function advance(f,dt){
  const {w,h,ice}=f;
  // Follow the pointer along this rim. Hold still while the user aims a ball.
  if (!drag && f.pointer !== undefined) {
    for (const p of f.piles) {
      if (p.n === 1) continue;
      const x = center(f,p);
      let left = 31, right = w-31;
      for (const other of f.piles) {
        if (other === p) continue;
        const gap = other.n === 1 ? 31+other.r : 60;
        const ox = center(f,other);
        if (ox < x) left = Math.max(left, ox+gap);
        else right = Math.min(right, ox-gap);
      }
      const dx = f.pointer-x;
      p.look = clamp(dx/24,-1,1);
      if (left <= right) p.u = clamp(x+dx*(1-Math.exp(-dt*5)),left,right)/w;
    }
  }
  for(const a of f.flakes){
    a.y+=a.v*dt;a.x=(w+a.x+Math.sin(a.y*.065+a.v)*dt*8)%w;
    if(a.y>=h-4-level(f,a.x)){
      const i=Math.round(a.x/3);
      for(let j=Math.max(0,i-2);j<=Math.min(i+2,ice.length-1);j++)
        ice[j]=Math.min(20,ice[j]+.33*(3-Math.abs(i-j)));
      Object.assign(a,flake(f,-random()*8));
    }
  }
  for(let i=0;i<ice.length;i++){
    const cap=16+Math.sin(f.seed+i*.19)*2.8+Math.sin(i*.4)*1.2;
    if(ice[i]<cap)ice[i]=Math.min(cap,ice[i]+dt*1.05);
  }
  for(const a of f.bits){a.x+=a.vx*dt;a.vy+=240*dt;a.y+=a.vy*dt}
  f.bits=f.bits.filter(a=>a.y<h);
}
function loop(now){
  frame=0;
  if(!active||document.hidden||reduce.matches)return;
  if(now-prev>=33){
    const dt=Math.min(.065,(now-prev)/1000);prev=now;
    for(const f of visible)if(f.ice){advance(f,dt);draw(f)}
  }
  if(visible.size)frame=requestAnimationFrame(loop);
}
function wake(){
  if(!frame&&active&&visible.size&&!document.hidden&&!reduce.matches)frame=requestAnimationFrame(loop);
}
function scoop(f,x,p=drag.p){
  if(!f.ice||p.n!==1||p.r>=22)return;
  let mass=0;
  const width=p.r+10;
  for(let i=Math.max(0,Math.floor((x-width)/3));i<Math.min(f.ice.length,(x+width)/3);i++){
    const take=Math.max(0,f.ice[i]-1.2)*Math.max(0,1-((x-i*3)/width)**2);
    f.ice[i]-=take;mass+=take*3;
  }
  if(mass>0){
    p.r=Math.min(22,Math.sqrt(p.r**2+mass*.118));
    if(mass>18)scatter(f,x,f.h-11,3);
  }
}
function center(f,p){return p.u*f.w}
function height(p){return p.n===1?2*p.r:p.n===2?p.r*3.4:p.r*5}
function hit(f,x,y){
  return f.piles.find(p=>Math.abs(center(f,p)-x)<p.r+4&&y>=base(f,center(f,p))-height(p)-5);
}
function snapTo(f,x,p){
  return f.piles.filter(q=>(q.n+p.n<=3 || (q.n===3 && p.n===1)) && Math.abs(center(f,q)-x)<Math.max(36,q.r+p.r+7))
    .sort((a,b)=>Math.abs(center(f,a)-x)-Math.abs(center(f,b)-x))[0];
}
function put(f,p,x,snap){
  if (snap?.n===3 && p.n===1) {
    f.piles.splice(f.piles.indexOf(snap),1);
    breakApart(f,snap);
    return;
  }
  if(snap){
    snap.n+=p.n;
    snap.r=snap.n===2 ? 15.5 : 18;
    snap.u=clamp(snap.u,31/f.w,1-31/f.w);
    scatter(f,center(f,snap),f.h-35,19);
    say(snap.n===3 ? "Big snowman! Drop a fourth snowball onto it to burst." : "Snowman built! Add another ball to grow it.");
  }else{
    const margin=p.n>=2?31:p.r+3;
    x=clamp(x,margin,f.w-margin);
    // Find an unoccupied spot beside a finished snowman.
    const free=v=>v>=margin&&v<=f.w-margin&&f.piles.every(q=>Math.abs(v-center(f,q))>p.r+q.r+1);
    if(!free(x)){
      for(let dx=3;dx<f.w;dx+=3){
        if(free(x+dx)){x+=dx;break}
        if(free(x-dx)){x-=dx;break}
      }
    }
    if(!free(x)){
      scatter(f,x,f.h-12,16);say("This card is full. Try another card.");return;
    }
    p.u=x/f.w;f.piles.push(p);
    say(p.n===3 ? "Drop another ball on the big snowman to burst it." : p.n===2 ? "Add a ball to grow your snowman." : "Add one more ball for a snowman.");
  }
  layout(f);
  size(f);draw(f);
}
function makeGhost(){
  const el=document.createElement("canvas");el.className="snow-carry";el.setAttribute("aria-hidden","true");
  document.body.append(el);ghost={el,c:fit(el,184,116)};
}
function carry(e){
  const p=drag.p;
  if(!ghost)makeGhost();
  const {el,c}=ghost;
  const cy=e.clientY-(e.pointerType==="touch"?36:0);
  el.style.transform="translate3d("+(e.clientX-92)+"px,"+(cy-62)+"px,0)";
  c.clearRect(0,0,184,116);
  if (e.pointerType==="touch" && p.n===1) {
    plough(c,92-drag.direction*p.r,62+p.r,drag.direction,p.spin*3);
  }
  stack(c,92,62+height(p)/2,p,p.spin);
}
function begin(f,e){
  if(drag||!active||!f.ice||e.button!==0||e.isPrimary===false)return;
  if(!f.c)return;
  const b=f.el.getBoundingClientRect(),x=e.clientX-b.left,y=e.clientY-b.top;
  // A roll starting on the snow below a figure should not pick up the figure
  // just because it followed the user's pointer.
  const found = hit(f,x,y);
  const p = found?.n > 1 && y > f.h-7 ? null : found;
  if (e.pointerType==="touch") wipe(f,x,x+.1);

  e.stopPropagation();e.preventDefault();
  const item=p||{n:1,r:6,spin:0,look:0};
  drag={f,p:item,old:p?{...p}:null,id:e.pointerId,sx:e.clientX,sy:e.clientY,
    last:x,target:f,x,rolled:false,snap:null,direction:x>f.w/2?-1:1};
  if(p)f.piles.splice(f.piles.indexOf(p),1);
  else scoop(f,x);
  try{f.el.setPointerCapture(e.pointerId)}catch{}
  draw(f);carry(e);
}
function move(e){
  if (!drag) {
    if (!active || reduce.matches || e.pointerType==="touch") return;
    for (const f of visible) {
      if (!f.piles.some(p => p.n>1)) continue;
      const rect = f.el.getBoundingClientRect();
      const onSnow = e.clientY > rect.bottom-26 && e.clientY < rect.bottom+6;
      f.pointer = onSnow ? undefined : e.clientX-rect.left;
    }
    return;
  }
  if(drag.id!==e.pointerId)return;
  e.preventDefault();
  const d=drag,old=d.target;
  if(Math.hypot(d.sx-e.clientX,d.sy-e.clientY)>5)d.rolled=true;
  let dest=null,b;
  for(const f of visible){
    if(!f.ice)continue;
    const r=f.el.getBoundingClientRect();
    if(e.clientX>=r.left-3&&e.clientX<=r.right+3&&e.clientY>=r.top-28&&e.clientY<=r.bottom+23){
      dest=f;b=r;break;
    }
  }
  d.target=dest;d.snap=null;
  if(dest){
    const x=clamp(e.clientX-b.left,0,dest.w);
    if(old!==dest)d.last=x;
    if(e.pointerType==="touch") {
      if (Math.abs(x-d.last)>.5) d.direction=Math.sign(x-d.last);
      wipe(dest,d.last,x);
    }
    if(d.rolled&&e.clientY>b.bottom-34-depth(dest,x)){
      const len=x-d.last,steps=Math.ceil(Math.abs(len)/4);
      for(let i=1;i<=steps;i++)scoop(dest,d.last+len*i/steps);
      d.p.spin+=len/d.p.r;
    }
    d.x=x;d.last=x;d.snap=snapTo(dest,x,d.p);
    draw(dest);
  }
  if(old&&old!==dest)draw(old);
  carry(e);
}
function addOne(f,top){
  // A tap or keyboard press rolls a fresh ball from an adjacent patch.
  const p={n:1,r:7,look:0,spin:0};
  let x=f.w*.5;
  if(top){
    const side=top.u>.5?-1:1;
    x=clamp(center(f,top)+side*(top.n*45),15,f.w-15);
  }
  scoop(f,x,p);
  put(f,p,x,top);
}
function end(e,cancel=false){
  if (!drag || (e && drag.id !== e.pointerId)) return;
  if(e&&!cancel)move(e);
  const d=drag,f=d.f;
  drag=null;ghost?.el.remove();ghost=null;
  if(cancel||!d.target){
    if(d.old)f.piles.push(d.old);
    else if(!cancel)put(f,d.p,d.sx-f.el.getBoundingClientRect().left,null);
    else scatter(f,d.last,f.h-8,9);
  }else if(!d.rolled&&d.old){
    f.piles.push(d.old);
    if (d.old.n < 3) addOne(f,d.old);
    else say("Roll a fresh ball onto the big snowman to burst it.");
  }else{
    let snap=d.snap;
    if(!d.rolled&&!d.old)snap=d.target.piles.find(p=>p.n<3)||null;
    put(d.target,d.p,d.x,snap);
  }
  f.pointer = undefined;
  if (d.target) d.target.pointer = undefined;
  layout(f);
  if (f.visible) {size(f);draw(f)}
}
function keyboard(f,e){
  if(!f.ice||!f.c||drag||e.repeat)return;
  if(e.key==="Delete"||e.key==="Backspace"){e.preventDefault();e.stopPropagation();fresh(f);return}
  if(e.key!=="Enter"&&e.key!==" ")return;
  e.preventDefault();e.stopPropagation();
  addOne(f,f.piles.find(q=>q.n<3) || f.piles[0]);
}

const sizes = new ResizeObserver(entries => {
  for (const {target} of entries) {
    const f = fields.get(target.dataset.snowId);
    if (f?.visible && f.el === target) size(f);
  }
});
const view = new IntersectionObserver(entries => {
  for (const {target,isIntersecting} of entries) {
    const f = fields.get(target.dataset.snowId);
    if (!f || f.el !== target) continue;
    f.visible = isIntersecting;
    if (isIntersecting) {
      visible.add(f);
      size(f);
    } else {
      visible.delete(f);
      // Release offscreen backing stores on long fleet lists, retaining the snow.
      f.el.width = f.el.height = 1;
      f.w = 0;
      f.c = null;
      f.pointer = undefined;
    }
  }
  wake();
});

function mount(f, card) {
  f.card = card;
  // The fleet row is itself a button. Keep the interactive rim a sibling.
  if (f.row) card.before(f.el);
  else {
    card.classList.add("snow-host");
    card.append(f.el);
  }
  layout(f);
}
function attach(card, id, row) {
  const el = document.createElement("canvas");
  const f = {el, card, row, visible:false};
  el.width = el.height = 1;
  el.dataset.snowId = id;
  el.className = row ? "snow-rim snow-row" : "snow-rim";
  el.tabIndex = 0;
  el.setAttribute("role","button");
  el.title = "Roll snow here. Two balls build a snowman, three make it bigger. Drop a fourth ball on it to burst it.";
  el.setAttribute("aria-label", el.title + " Press Enter to add a ball or Delete to reset.");
  el.addEventListener("pointerdown",e=>begin(f,e));
  el.addEventListener("keydown",e=>keyboard(f,e));
  el.addEventListener("click",e=>{ e.stopPropagation(); e.preventDefault(); });
  el.addEventListener("dblclick",e=>e.stopPropagation());
  fields.set(id,f);
  fresh(f);
  mount(f,card);
  sizes.observe(el);
  view.observe(el);
}
function detach(id,f) {
  if (drag && (drag.f===f || drag.target===f)) end(null,true);
  clearTimeout(f.timer);
  visible.delete(f);
  sizes.unobserve(f.el);
  view.unobserve(f.el);
  f.el.remove();
  if (!f.row) {
    f.card.classList.remove("snow-host");
    f.card.style.removeProperty("--snow-space");
  }
  fields.delete(id);
}

function reconcile() {
  active = root.classList.contains("christmas-frost") && !root.classList.contains("app-season");
  const ids = new Set();
  function register(card,id,row=false) {
    if (!id || ids.has(id)) return;
    ids.add(id);
    const f = fields.get(id);
    if (!f) attach(card,id,row);
    else if (f.card!==card || !f.el.isConnected) mount(f,card);
  }
  if (active) {
    if (!status.isConnected) document.body.append(status);
    // Bus cards and fleet rows get recreated on GPS updates. Reuse their canvases.
    list?.querySelectorAll(".bus-card").forEach(card=>register(card,card.dataset.busId || card.id));
    fleet?.querySelectorAll("button.row[data-item]").forEach(card=>register(card,card.dataset.item,true));
    document.querySelectorAll(".finder-guide .info-card").forEach((card,i)=>register(card,"guide-"+i));
    document.querySelectorAll("#featureSummary > div").forEach((card,i)=>register(card,"summary-"+i));
  }
  for (const [id,f] of fields) if (!ids.has(id)) detach(id,f);
  if (!active) {
    status.remove();
    cancelAnimationFrame(frame);
    frame = 0;
  } else wake();
}

// Ignore mutations caused by adding our own surfaces to the results.
const changes = new MutationObserver(records => {
  if (records.some(r=>[...r.addedNodes,...r.removedNodes].some(n=>n.nodeType===1 && !n.classList.contains("snow-rim")))) reconcile();
});
if (list) changes.observe(list,{childList:true});
if (fleet) changes.observe(fleet,{childList:true});
const summary = document.getElementById("nearby-results");
if (summary) {
  const features = new MutationObserver(records=>{
    if (records.some(r=>r.target.id==="featureSummary" ||
        [...r.addedNodes,...r.removedNodes].some(n=>n.id==="advancedFeatures"))) reconcile();
  });
  features.observe(summary,{childList:true,subtree:true});
}
new MutationObserver(reconcile).observe(root,{attributes:true,attributeFilter:["class"]});
window.addEventListener("pointermove",move,{passive:false});
window.addEventListener("pointerup",e=>end(e));
window.addEventListener("pointercancel",e=>end(e,true));
window.addEventListener("blur",()=>end(null,true));
window.addEventListener("keydown",e=>{if(e.key==="Escape")end(null,true)});
document.addEventListener("visibilitychange",()=>{
  if (document.hidden) end(null,true);
  else {
    for (const f of fields.values()) if (f.drifts.length) expire(f);
    wake();
  }
});
reduce.addEventListener("change",()=>{for(const f of visible)draw(f);wake()});
reconcile();
})();
