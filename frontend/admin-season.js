(()=>{"use strict";
 const n=id=>document.getElementById(id), dash=n("dash");
 if(!n("seasonalThemePanel"))return;
 let events=[],loaded=false,busy=false;
 const fields={seasonId:"id",seasonTitle:"title",seasonGreeting:"greeting",seasonDescription:"description",seasonSleepTitle:"sleep_title",seasonSleepMessage:"sleep_message"};
 const ist=v=>v?new Date(Date.parse(v)+330*60000).toISOString().slice(0,16):"";
 function controls(){const lock=!loaded||busy;n("seasonSave").disabled=lock;n("seasonRemove").disabled=lock||!n("seasonalEvent").value;n("seasonDisable").disabled=lock||!events.length;n("seasonReload").disabled=busy;}
 function edit(){const e=events.find(x=>x.id===n("seasonalEvent").value);for(const [id,k] of Object.entries(fields))n(id).value=e?.[k]||"";n("seasonStart").value=ist(e?.start);n("seasonEnd").value=ist(e?.end);n("seasonColor").value=e?.color||"#176c61";n("seasonAccent").value=e?.accent||"#ffe2a1";n("seasonEffect").value=e?.effect||"confetti";controls();}
 function render(data,selected){if(!Array.isArray(data?.events))throw Error("Invalid schedule");events=data.events;loaded=true;const s=n("seasonalEvent");s.replaceChildren(new Option("New event",""));for(const e of events)s.add(new Option(e.title+" · "+e.id,e.id));const now=Date.now(),active=events.find(e=>Date.parse(e.start)<=now&&now<Date.parse(e.end));s.value=selected??active?.id??"";n("seasonalState").textContent=active?"Active: "+active.title:events.length?"Scheduled":"Disabled";edit();}
 async function load(){if(busy||dash.hidden)return;busy=true;controls();try{render(await request("/api/admin/seasonal-theme"));n("seasonStatus").textContent="Schedule loaded.";}catch(e){n("seasonStatus").textContent=e.message;}finally{busy=false;controls();}}
 async function save(next,selected=""){if(!loaded||busy)return;busy=true;controls();n("seasonStatus").textContent="Saving…";try{const r=await fetch(API+"/api/admin/seasonal-theme",{method:"POST",headers:{...auth(),"Content-Type":"application/json"},body:JSON.stringify({events:next})});const data=await r.json();if(!r.ok)throw Error(typeof data.detail==="string"?data.detail:"Save failed (HTTP "+r.status+")");render(data,selected);n("seasonStatus").textContent=events.length?"Saved. Connected clients refresh automatically.":"Themes disabled. The schedule is empty.";}catch(e){n("seasonStatus").textContent=e.message;}finally{busy=false;controls();}}
 n("seasonalEvent").onchange=edit;n("seasonReload").onclick=load;
 n("seasonalForm").onsubmit=e=>{e.preventDefault();const item={};for(const [id,k] of Object.entries(fields))item[k]=n(id).value.trim();Object.assign(item,{start:n("seasonStart").value+":00+05:30",end:n("seasonEnd").value+":00+05:30",color:n("seasonColor").value,accent:n("seasonAccent").value,effect:n("seasonEffect").value});const rest=events.filter(x=>x.id!==n("seasonalEvent").value);if(rest.some(x=>x.id===item.id)){n("seasonStatus").textContent="Event ID already exists.";return;}save([...rest,item],item.id);};
 n("seasonRemove").onclick=()=>{if(confirm("Remove the selected event?"))save(events.filter(x=>x.id!==n("seasonalEvent").value));};
 n("seasonDisable").onclick=()=>{if(confirm("Disable all themes and clear the entire schedule, including future events?"))save([]);};
 new MutationObserver(()=>{if(!dash.hidden&&!loaded)load();}).observe(dash,{attributes:true,attributeFilter:["hidden"]});if(!dash.hidden)load();
})();
