(()=>{"use strict";
const host=document.querySelector(".map-shell, .map-area"),map=document.getElementById("map");
if(!host||!map||/;\s*wv\b|Version\/4\.0.*Mobile Safari/i.test(navigator.userAgent))return;
const layer=document.createElement("div");layer.className="support-snake-overlay";
const link=document.createElement("a");link.className="support-snake";link.href="support.html";link.title="Meet the map snake — support the tracker";link.setAttribute("aria-label","Support Noida Bus Tracker");link.hidden=true;
const img=document.createElement("img");img.src="assets/support-snake.svg";img.alt="";const label=document.createElement("span");label.textContent="Support us";link.append(img,label);layer.append(link);host.append(layer);
const candidates=[[.20,.25],[.68,.30],[.35,.69],[.72,.55],[.38,.39],[.19,.57],[.62,.70]];
for(let n=candidates.length-1;n>0;n--){const k=Math.floor(Math.random()*(n+1));[candidates[n],candidates[k]]=[candidates[k],candidates[n]];}
let chosen=null, busy=false, timer;
const overlap=(a,b)=>a.left<b.right+8&&a.right>b.left-8&&a.top<b.bottom+8&&a.bottom>b.top-8;
function place(){
 if(document.hidden||busy||document.activeElement===link)return;
 const bounds=host.getBoundingClientRect(),area=map.getBoundingClientRect();if(area.width<180||area.height<150){link.hidden=true;return;}
 const obstacles=[...host.querySelectorAll(".leaflet-marker-icon,.maplibregl-marker,.leaflet-control,.maplibregl-ctrl,.map-tools,.map-legend,.legend,.selected-bus-panel:not(.hidden),.fleet-area-opt-in,.map-notice:not([hidden]),.leaflet-popup,.maplibregl-popup")].filter(x=>x.getClientRects().length).map(x=>x.getBoundingClientRect());
 const ordered=chosen?[chosen,...candidates.filter(x=>x!==chosen)]:candidates;
 for(const point of ordered){const x=area.left+area.width*point[0]-43,y=area.top+area.height*point[1]-24;const rect={left:x,top:y,right:x+86,bottom:y+48};
 if(x<area.left+12||rect.right>area.right-12||y<area.top+12||rect.bottom>area.bottom-35||obstacles.some(r=>overlap(rect,r)))continue;
 chosen=point;link.style.left=(x-bounds.left)+"px";link.style.top=(y-bounds.top)+"px";link.hidden=false;return;}
 link.hidden=true;
}
host.addEventListener("pointerdown",e=>{if(link.contains(e.target))return;busy=true;clearTimeout(timer);link.hidden=true;},{passive:true});
function resume(){busy=false;clearTimeout(timer);timer=setTimeout(place,500);}
window.addEventListener("pointerup",resume,{passive:true});window.addEventListener("pointercancel",resume,{passive:true});
host.addEventListener("wheel",()=>{busy=true;link.hidden=true;clearTimeout(timer);timer=setTimeout(()=>{busy=false;place();},550);},{passive:true});
window.addEventListener("resize",resume,{passive:true});document.addEventListener("visibilitychange",resume);
setTimeout(place,1500);setInterval(place,5000);
})();