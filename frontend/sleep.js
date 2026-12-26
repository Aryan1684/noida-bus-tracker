(()=>{"use strict";
const el=id=>document.getElementById(id), api=window.NoidaApiConfig.baseUrl;
const params=new URLSearchParams(location.search);
const inApp=/;\s*wv\b|Version\/4\.0.*Mobile Safari/i.test(navigator.userAgent);
const fromFleet=params.get("view")==="fleet"||inApp;
const previewHost=/^deploy-preview-\d+--(?:noidabus|noidabustt|noidabus2|noidabusns|nimble-cocada-1c8db5)\.netlify\.app$/.test(location.hostname);
const previewKind=previewHost?(params.get("christmas")==="preview"?"christmas":params.get("newyear")==="preview"?"newyear":params.get("normal")==="preview"?"normal":null):null;
const preview=!!previewKind&&!inApp;
const newyearLines=["Next stop: a brighter 2027.","New year, same electric dreams.","Even the fleet needs a midnight break.","See you on the first ride of 2027!"];
const christmasLines=["Santa took the last electric bus.","The buses are dreaming of a white Christmas.","Ho ho hold that bus — until sunrise!","Even Santa needs a charging break.","Sleigh? No, electric bus.","Good night, Noida. Merry Christmas!"];
const returnPath=fromFleet?"./fleet.html":"./";
if(fromFleet){
    el("sleepEyebrow").lastChild.textContent=" FLEET MAP · NIGHT SHIFT";
    el("sleepLead").textContent="The 3D Fleet Map is taking a scheduled break. Nearby Buses continues to work in the Android app.";
    el("wakeLabel").textContent="FLEET MAP WAKES AT";
    if(inApp){const a=el("primaryAction");a.href="./";a.firstChild.textContent="Back to Nearby Buses ";document.querySelector(".brand").href="./";}
}
const fallback=["Hey stranger, even buses need sleep.","Shhh… the buses are eepy.","Dreaming of a traffic-free Pari Chowk."];
let state=null, offset=0, slot=-1, checking=false, redirecting=false;
// Only the sleep view starts the New Year celebrations early.
window.sleepEventFor = (events, now = Date.now() + offset) => {
    if (preview || inApp) return null;
    const switchAt = Date.parse("2026-12-26T00:00:00+05:30");
    return events.find(event => {
        let start = Date.parse(event.start), end = Date.parse(event.end);
        if (event.id === "christmas-2026") {
            start = Date.parse("2026-12-24T00:00:00+05:30");
            end = switchAt;
        }
        if (event.id === "new-year-2027") start = switchAt;
        return start <= now && now < end;
    }) || null;
};
const formatter=new Intl.DateTimeFormat("en-IN",{timeZone:"Asia/Kolkata",hour:"numeric",minute:"2-digit",hour12:true});
const pad=n=>String(n).padStart(2,"0");
for(let i=0;i<66;i++){const star=document.createElement("i");star.className="star";star.style.cssText="left:"+((i*73.37+9)%100)+"%;top:"+((i*41.73+6)%88)+"%;--size:"+(i%9===0?2.4:1.2)+"px;--duration:"+(3+i%6)+"s;--delay:-"+(i%7)+"s";el("starfield").append(star);}
const seed=Math.floor(Math.random()*1000);
function tick(){if(!state||redirecting)return;const now=Date.now()+offset,start=Number(state.sleep_start_at),end=Number(state.expires_at);if(!Number.isFinite(start)||!Number.isFinite(end)||end<=start)return;
const p=Math.min(1,Math.max(0,(now-start)/(end-start))),s=Math.max(0,Math.ceil((end-now)/1000));
el("countdown").textContent=pad(Math.floor(s/3600))+":"+pad(Math.floor(s%3600/60))+":"+pad(s%60);
el("wakeAt").textContent=formatter.format(new Date(end));el("scheduleText").textContent=formatter.format(new Date(start))+" – "+formatter.format(new Date(end))+" · IST";el("sceneTime").textContent=formatter.format(new Date(now))+" IST";
document.querySelector(".scene").style.cssText="--mx:"+(12+76*p)+"%;--my:"+(43-30*Math.sin(Math.PI*p))+"%;--dawn:"+Math.max(0,(p-.75)*4)+";--stars:"+(1-.85*Math.max(0,(p-.65)/.35));
el("progressBar").style.width=(100*p)+"%";
const festive = inApp ? null : document.documentElement.dataset.winterNote;
const lines=festive==="christmas"?christmasLines:festive==="newyear"?newyearLines:(state.sleep_lines?.length?state.sleep_lines:fallback),next=Math.floor(now/30000), key=String(festive)+next;
if(key!==slot){const first=slot===-1;slot=key;const headline=el("headline"),copy=lines[(next+seed)%lines.length];if(first||matchMedia("(prefers-reduced-motion: reduce)").matches)headline.textContent=copy;else{headline.classList.add("swap");setTimeout(()=>{headline.textContent=copy;headline.classList.remove("swap");},240);}}
if(s===0){el("status").textContent="Checking if the tracker is ready…";void check();}}
async function check(){if(preview){if(!state){const day=previewKind==="newyear"?"2027-01-01":previewKind==="normal"?"2027-01-04":"2026-12-25";const now=Date.parse(day+"T01:30:00+05:30");offset=now-Date.now();state={sleep_start_at:Date.parse(day+"T00:30:00+05:30"),expires_at:Date.parse(day+"T04:45:00+05:30")};el("status").textContent="Seasonal preview · simulated countdown, no service changes";tick();}return;}if(checking||redirecting)return;checking=true;try{const r=await fetch(api+"/api/web-status",{cache:"no-store",signal:AbortSignal.timeout(8000)});if(!r.ok)throw Error("status");const data=await r.json();if(!data.enabled||data.kind!=="sleep"){redirecting=true;location.replace(data.enabled?("./maintenance.html"+(fromFleet?"?view=fleet":"")):returnPath);return;}state=data;const server=Number(data.server_time);if(Number.isFinite(server))offset=server-Date.now();el("status").textContent="Scheduled pause · Nearby Buses stays online in the app";tick();}catch{el("status").textContent="Status check unavailable. Retrying automatically.";}finally{checking=false;}}
el("feedbackToggle").onclick=()=>{const form=el("feedback");form.hidden=!form.hidden;el("feedbackToggle").setAttribute("aria-expanded",String(!form.hidden));if(!form.hidden)form.querySelector("select").focus();};
el("feedback").onsubmit=async e=>{e.preventDefault();const form=e.currentTarget,button=form.querySelector("button"),status=el("feedbackStatus");if(preview){status.textContent="Preview only — no feedback sent.";return;}button.disabled=true;status.textContent="Sending…";try{const payload=Object.fromEntries(new FormData(form));payload.time=new Date().toISOString();const response=await fetch(api+"/api/feedback",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)});const result=await response.json();if(!response.ok||!result.success)throw Error("not confirmed");form.reset();status.textContent="Received. Thanks for staying up with us!"+(result.reference?" Reference: "+result.reference:"");}catch{status.textContent="Feedback was not confirmed. Please try again.";}finally{button.disabled=false;}};
check();setInterval(check,10000);setInterval(tick,1000);document.addEventListener("visibilitychange",()=>{if(!document.hidden)check();});})();
