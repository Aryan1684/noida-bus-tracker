(function(root){"use strict";
const start=Date.parse("2026-12-17T00:00:00+05:30"),end=Date.parse("2026-12-27T00:00:00+05:30"),nyStart=Date.parse("2026-12-31T00:00:00+05:30"),nyEnd=Date.parse("2027-01-02T00:00:00+05:30");
function active(now=Date.now()){return now>=start&&now<end;}
function season(now=Date.now()){return active(now)?"christmas":now>=nyStart&&now<nyEnd?"newyear":null;}
function previewSeason(host,query){if(!/^deploy-preview-\d+--(?:noidabus|noidabustt|noidabus2|noidabusns|nimble-cocada-1c8db5)\.netlify\.app$/.test(host))return null;const p=new URLSearchParams(query);return p.get("christmas")==="preview"?"christmas":p.get("newyear")==="preview"?"newyear":p.get("normal")==="preview"?"normal":null;}
function preview(host,query){return previewSeason(host,query)==="christmas";}
if(typeof module!=="undefined"&&module.exports)module.exports={active,start,end,season,preview,previewSeason};
if(!root.document)return;
const appQuery=new URLSearchParams(location.search),nativeApp=appQuery.get("appSeason")==="1" && /;\s*wv\b|Version\/4\.0.*Mobile Safari/i.test(navigator.userAgent);
if(location.protocol==="file:"||(/;\s*wv\b|Version\/4\.0.*Mobile Safari/i.test(navigator.userAgent)&&!nativeApp))return;
const appEffect=nativeApp?appQuery.get("season_effect"):null,appId=nativeApp?appQuery.get("season_id"):null,appTitle=nativeApp?(appQuery.get("season_title")||"").slice(0,100):"";
const appKind=nativeApp&&appId&&appEffect!=="none"?(appEffect==="snow"?"christmas":"newyear"):null;
const doc=root.document, reduced=root.matchMedia("(prefers-reduced-motion: reduce)");
const requestedPreview = previewSeason(location.hostname,location.search);
const normalPreview = requestedPreview === "normal";
const previewMode = normalPreview ? null : requestedPreview;
let applied=null,decor=[],layer=null,toggle=null,paused=false,frost=true,restore=[],remoteEvents=[],selectedEvent=null,appliedKey=null,fetching=false;
try{paused=localStorage.getItem("noidaSeasonMotion")==="off";frost=localStorage.getItem("noidaUnifiedFrost")!=="off";}catch{}
if(nativeApp){frost=appQuery.get("season_frost")!=="off";paused=!frost;}
function add(parent,el){parent.append(el);decor.push(el);return el;}
function make(tag,cls){const el=doc.createElement(tag);el.className=cls;return el;}
function change(el,html){if(!el)return;const old=el.innerHTML;restore.push(()=>el.innerHTML=old);el.innerHTML=html;}
function changeText(el,text){if(!el)return;const old=el.innerHTML;restore.push(()=>el.innerHTML=old);el.textContent=text;}
function motion(){if(!applied)return;const christmas=applied==="christmas",enabled=christmas?frost:!paused,off=!enabled||reduced.matches||selectedEvent?.effect==="none";
doc.documentElement.classList.toggle("christmas-frost",christmas&&enabled);
doc.documentElement.classList.toggle("christmas-motion-off",off);
if(toggle){toggle.textContent=christmas?(enabled?"Frost on":"Frost off"):(off?"Effects off":"Effects on");toggle.setAttribute("aria-pressed",String(christmas?enabled:!off));toggle.disabled=!christmas&&reduced.matches;}
if(layer)layer.hidden=off||doc.hidden;}
function particles(kind){const el=make("div","christmas-snow");el.setAttribute("aria-hidden","true");const count=innerWidth<700?48:88;
for(let n=0;n<count;n++){const flake=make("i","");flake.style.cssText="--x:"+((n*53.7+13)%100)+"%;--size:"+(3+n%5)+"px;--duration:"+(9+n%10)+"s;--delay:-"+((n*2.71)%19)+"s;--drift:"+((n%5-2)*22)+"px;--hue:"+[42,184,290,211][n%4];el.append(flake);}return add(doc.body,el);}
function apply(kind){applied=kind;const x=kind==="christmas", isSleep=!!doc.getElementById("sleepEyebrow"), mast=doc.querySelector(".finder-mast"), header=doc.querySelector(".topbar,.masthead,body > header,.view-maintenance .brand");doc.documentElement.classList.add("season-2026",kind==="christmas"?"christmas-2026":"newyear-2027");if(isSleep)doc.body.classList.add("season-sleep");if(isSleep&&!x){changeText(doc.getElementById("headline"),"A fresh year. A quiet night.");changeText(doc.querySelector(".lead"),"We’re starting 2027 with a little pause. Live bus tracking will return when the night shift ends.");}
if(selectedEvent){const generic=!["christmas-2026","new-year-2027"].includes(selectedEvent.id);if(generic)doc.documentElement.classList.add("remote-season-generic");if(selectedEvent.effect==="glow")doc.documentElement.classList.add("remote-season-glow");for(const [name,value] of [["--fest-mid",selectedEvent.color],["--fest-accent",selectedEvent.color],["--fest-gold",selectedEvent.accent],["--fest-warm",selectedEvent.color]])doc.documentElement.style.setProperty(name,value);}
if(nativeApp){doc.documentElement.classList.add("app-season");if(appEffect!=="snow")doc.documentElement.classList.add("app-season-generic");for(const [key,name] of [["season_color","--fest-mid"],["season_accent","--fest-gold"]]){const value=appQuery.get(key);if(/^#[0-9a-f]{6}$/i.test(value||""))doc.documentElement.style.setProperty(name,value);}}
if(header){const lights=make("div","christmas-lights");lights.setAttribute("aria-hidden","true");add(header,lights);}
if(mast&&(!selectedEvent||["christmas-2026","new-year-2027"].includes(selectedEvent.id))){const art=make("img","christmas-bus-art");art.src=x?"assets/christmas-bus.svg":"assets/newyear-bus.svg";art.alt="";add(mast,art);change(doc.getElementById("finder-title"),x?'<span class="season-title-line">Find your</span> <em class="season-title-accent">Christmas ride.</em>':"Next stop: <em>2027.</em>");change(mast.querySelector(".finder-region"),x?"NOIDA · GREATER NOIDA · CHRISTMAS EDITION":"NOIDA · NEW YEAR EXPRESS");const wrap=make("div","season-side-art");wrap.setAttribute("aria-hidden","true");add(mast,wrap);}
if(mast&&selectedEvent&&!((selectedEvent.id==="christmas-2026"&&selectedEvent.title==="Christmas ride"&&x)||(selectedEvent.id==="new-year-2027"&&selectedEvent.title==="Next stop: 2027"&&!x))){changeText(doc.getElementById("finder-title"),selectedEvent.title);changeText(mast?.querySelector(".finder-region"),"NOIDA · GREATER NOIDA · SPECIAL EDITION");}
const banner=make("div","christmas-greeting season-inline");const words=make("span","season-greeting-copy");const title=make("strong","");title.textContent=selectedEvent?(selectedEvent.greeting||selectedEvent.title):nativeApp?appTitle:x?"Merry Christmas, Noida!":"Happy New Year 2027, Noida!";const sub=make("small","");sub.textContent=previewMode?" Design preview · simulated date":x?" A little winter magic on every ride.":" New journeys. Same live tracker.";words.append(title);if(previewMode)words.append(sub);banner.append(words);
if(x && mast && (!selectedEvent||selectedEvent.id==="christmas-2026")){const label=make("span","season-countdown");label.setAttribute("aria-label","Christmas countdown");banner.append(label);}

toggle=make("button",x?"christmas-toggle frost-toggle":"christmas-toggle");toggle.type="button";
toggle.setAttribute("aria-label",x?"Toggle Frost Mode":"Toggle decorative seasonal animation");
toggle.onclick=()=>{if(x){frost=!frost;try{localStorage.setItem("noidaUnifiedFrost",frost?"on":"off");}catch{}}else{paused=!paused;try{localStorage.setItem("noidaSeasonMotion",paused?"off":"on");}catch{}}motion();};
if(!nativeApp)banner.append(toggle);
const weatherActions = doc.getElementById("weatherActions");
if (weatherActions) {
    if (!nativeApp) add(weatherActions, toggle);
    if (!nativeApp && (!selectedEvent || selectedEvent.id === (x ? "christmas-2026" : "new-year-2027"))) {
        const card = doc.getElementById("noidaWeather");
        const stopClass = x ? "christmas-stop" : "newyear-stop";
        card.classList.add(stopClass);
        restore.push(() => card.classList.remove(stopClass));
        changeText(card.querySelector(".weather-region"), title.textContent);
    }
}else if(mast){add(mast.querySelector("div")||mast,banner);}else if(doc.body.classList.contains("view-fleet")){const head=doc.querySelector(".explorer-head");if(head)add(head,banner);}else if(isSleep){const content=doc.querySelector(".content");if(content){add(content,banner);}}
if(isSleep&&(!selectedEvent||["christmas-2026","new-year-2027"].includes(selectedEvent.id))){const art=make("img","christmas-night-art");art.src=x?"assets/christmas-night.svg":"assets/newyear-night.svg";art.alt="";add(doc.querySelector(".scene"),art);change(doc.querySelector(".night-label"),'<i></i> '+(x?"CHRISTMAS NIGHT":"NEW YEAR NIGHT"));const caption=doc.querySelector(".scene-caption span:first-child");change(caption,x?"SANTA’S LAST STOP":"THE FIRST NIGHT OF A NEW JOURNEY");}
if(isSleep&&selectedEvent){changeText(doc.querySelector(".scene-caption span:first-child"),selectedEvent.sleep_title||selectedEvent.title);}
if(previewMode){const nav=make("nav","christmas-preview-links");nav.setAttribute("aria-label","Season previews");for(const [name,path] of [["Home","./"],["Fleet Map","fleet.html"],["Sleep page","sleep.html"]]){const a=doc.createElement("a");a.textContent=name;a.href=path+"?"+kind+"=preview";nav.append(a);}const other=doc.createElement("a");other.textContent=x?"New Year preview":"Christmas preview";other.href=(isSleep?"sleep.html":doc.body.classList.contains("view-fleet")?"fleet.html":"./")+"?"+(x?"newyear":"christmas")+"=preview";nav.append(other);banner.append(nav);}
layer=particles(kind);motion();}
function clear(){if(!applied)return;doc.documentElement.classList.remove("season-2026","christmas-2026","newyear-2027","christmas-motion-off","christmas-frost");doc.body.classList.remove("season-sleep");doc.documentElement.classList.remove("remote-season-generic","remote-season-glow");if(!nativeApp)for(const name of ["--fest-mid","--fest-accent","--fest-gold","--fest-warm"])doc.documentElement.style.removeProperty(name);decor.forEach(el=>el.remove());restore.forEach(fn=>fn());decor=[];restore=[];applied=layer=toggle=null;}
function sync(){const e=!nativeApp&&!requestedPreview?(root.sleepEventFor ? root.sleepEventFor(remoteEvents) : remoteEvents.find(e=>Date.parse(e.start)<=Date.now()&&Date.now()<Date.parse(e.end)))||null:null;const kind=nativeApp?(frost?appKind:null):previewMode||(e?(e.effect==="snow"?"christmas":"newyear"):null);const key=kind+":"+(e?JSON.stringify(e):"");if(key!==appliedKey){
if (root.sleepEventFor) {
    const note = previewMode || (e?.id==="christmas-2026" ? "christmas" : e?.id==="new-year-2027" ? "newyear" : "");
    doc.documentElement.dataset.winterNote = note;
}
clear();selectedEvent=e;appliedKey=key;if(kind)apply(kind);}const label=doc.querySelector(".season-countdown");if(label){const day=Date.parse("2026-12-25T00:00:00+05:30"),next=Date.parse("2026-12-26T00:00:00+05:30");const now=Date.now(),days=Math.ceil((day-now)/86400000);label.textContent=now<day?(days===1?"Christmas tomorrow":days+" days to Christmas"):now<next?"Merry Christmas!":"Happy holidays!";}motion();}
async function refreshRemote(){if(nativeApp||requestedPreview||fetching)return;fetching=true;try{const r=await fetch("/app-experience.json",{cache:"no-store"});if(!r.ok)throw Error("unavailable");const data=await r.json();if(data.schema!==1||!Array.isArray(data.events)||data.events.length>30)throw Error("invalid");const valid=data.events.every(e=>e&&typeof e.title==="string"&&typeof e.id==="string"&&/^#[0-9a-f]{6}$/i.test(e.color)&&/^#[0-9a-f]{6}$/i.test(e.accent)&&["snow","confetti","glow","none"].includes(e.effect)&&Number.isFinite(Date.parse(e.start))&&Date.parse(e.end)>Date.parse(e.start));if(valid){remoteEvents=data.events;sync();}}catch{}finally{fetching=false;}}
if(doc.readyState==="loading")doc.addEventListener("DOMContentLoaded",sync,{once:true});else sync();setInterval(sync,15000);if(doc.readyState==="loading")doc.addEventListener("DOMContentLoaded",refreshRemote,{once:true});else refreshRemote();setInterval(()=>{if(!doc.hidden)refreshRemote();},60000);doc.addEventListener("visibilitychange",()=>{if(!doc.hidden)sync();else motion();});root.addEventListener("pageshow",sync);reduced.addEventListener?.("change",motion);
})(typeof window!=="undefined"?window:globalThis);
