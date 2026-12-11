(function(root){
"use strict";
const start=Date.parse("2026-12-24T00:00:00+05:30"),end=Date.parse("2026-12-27T00:00:00+05:30");
function active(now=Date.now()){return now>=start&&now<end;}
if(typeof module!=="undefined"&&module.exports)module.exports={active,start,end};
if(!root.document)return;
const doc=root.document, reduced=root.matchMedia("(prefers-reduced-motion: reduce)");
const native=/;\s*wv\b|Version\/4\.0.*Mobile Safari/i.test(navigator.userAgent);
if(native)return;
let applied=false, paused=false, scene=null, toggle=null, banner=null, lights=null;
try{paused=localStorage.getItem("noidaChristmasMotion2026")==="off";}catch{}
function snow(){
 const frag=doc.createDocumentFragment(), layer=doc.createElement("div");layer.className="christmas-snow";layer.setAttribute("aria-hidden","true");
 const count=root.innerWidth<700?22:38;
 for(let n=0;n<count;n++){const flake=doc.createElement("i");flake.style.cssText="--x:"+((n*53.7+13)%100)+"%;--size:"+(2+n%5)+"px;--duration:"+(9+n%10)+"s;--delay:-"+((n*2.71)%15)+"s;--drift:"+((n%5-2)*19)+"px";frag.append(flake);}
 layer.append(frag);doc.body.append(layer);return layer;
}
function motion(){if(!applied)return;const off=paused||reduced.matches;doc.documentElement.classList.toggle("christmas-motion-off",off);if(toggle){toggle.textContent=off?"Snow off":"Snow on";toggle.setAttribute("aria-pressed",String(!off));toggle.disabled=reduced.matches;toggle.title=reduced.matches?"Reduced motion is enabled on your device":"Toggle decorative snowfall";}if(scene)scene.hidden=off;}
function apply(){if(applied)return;applied=true;doc.documentElement.classList.add("christmas-2026");
 const mast=doc.querySelector(".finder-mast"), header=doc.querySelector(".topbar, .masthead, body > header, .view-maintenance .brand");
 if(mast){const art=doc.createElement("img");art.src="assets/christmas-bus.svg";art.alt="";art.className="christmas-bus-art";mast.append(art);}
 if(header){lights=doc.createElement("div");lights.className="christmas-lights";lights.setAttribute("aria-hidden","true");header.append(lights);}
 banner=doc.createElement("div");banner.className="christmas-greeting";banner.innerHTML='<span>❄ <strong>Happy Christmas, Noida!</strong><small> Festive edition · decorative snow only</small></span>';
 toggle=doc.createElement("button");toggle.type="button";toggle.className="christmas-toggle";toggle.setAttribute("aria-label","Toggle decorative snowfall");toggle.addEventListener("click",()=>{paused=!paused;try{localStorage.setItem("noidaChristmasMotion2026",paused?"off":"on");}catch{}motion();});banner.append(toggle);
 if(mast)mast.insertAdjacentElement("afterend",banner);else if(doc.body.classList.contains("view-fleet")){const title=doc.querySelector(".title-line");if(title)title.insertAdjacentElement("afterend",banner);else doc.body.append(banner);}else{const content=doc.querySelector(".content, main");if(content)content.prepend(banner);else doc.body.prepend(banner);}
 scene=snow();motion();
}
function clear(){if(!applied)return;applied=false;doc.documentElement.classList.remove("christmas-2026","christmas-motion-off");[scene,banner,lights,doc.querySelector(".christmas-bus-art")].forEach(x=>x?.remove());scene=banner=lights=toggle=null;}
function sync(){if(active())apply();else clear();}
if(doc.readyState==="loading")doc.addEventListener("DOMContentLoaded",sync,{once:true});else sync();
root.setInterval(sync,15000);doc.addEventListener("visibilitychange",()=>{if(!doc.hidden)sync();});root.addEventListener("pageshow",sync);if(reduced.addEventListener)reduced.addEventListener("change",motion);
})(typeof window!=="undefined"?window:globalThis);
