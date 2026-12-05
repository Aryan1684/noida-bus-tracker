import {previewAllowed,overpassQuery,parseOsm,reviewStops,addGpsEvidence,MAX_MARKERS,validPoint} from "./fleet-stop-review.mjs";
import {readGtfsZip,NOIDA_GTFS_URL,NOIDA_GTFS_SHA256} from "./fleet-stop-gtfs.mjs";
const $=id=>document.getElementById(id);
const status=text=>$("status").textContent=text;
const empty=()=>({type:"FeatureCollection",features:[]});
const point=(p,properties)=>({type:"Feature",geometry:{type:"Point",coordinates:p},properties});
let network,map,osm=[],gtfs=[],gps=[],patterns=[],rawOsm=0;
async function boundedFetch(url,limit,options={}){
 const res=await fetch(url,{...options,signal:AbortSignal.timeout(35000),credentials:"omit",referrerPolicy:"no-referrer"});
 if(!res.ok||!res.body)throw Error("Source HTTP "+res.status);
 const reader=res.body.getReader(),parts=[];let size=0;
 try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>limit)throw Error("Source response exceeds size limit");parts.push(value)}}finally{await reader.cancel().catch(()=>{})}
 const result=new Uint8Array(size);let off=0;for(const p of parts){result.set(p,off);off+=p.length}return result.buffer;
}
function reviewed(stops,keepUnmatched=false){
 const near=reviewStops(stops,network),ids=new Set(near.map(s=>s.id));
 const all=keepUnmatched?[...near,...stops.filter(s=>!ids.has(s.id)).map(s=>({...s,routes:[],nearestMapped:null,gps:{visits:0,buses:0}}))]:near;
 return addGpsEvidence(all,gps);
}
function refresh(){
 const a=reviewed(osm),b=reviewed(gtfs,true);
 const rows=[...b,...a].filter(s=>!$("nearOnly").checked||s.routes.length);
 const shown=rows.slice(0,MAX_MARKERS);
 $("counts").textContent="OSM imported: "+rawOsm+"; corridor candidates: "+a.length+"; GTFS stops: "+b.length+"; GTFS trip patterns: "+patterns.length+"; plotted: "+shown.length+" / "+rows.length+". GPS evidence is indicative, not proof of service.";
 const features=shown.map(s=>point(s.point,{name:s.name,source:s.source,description:s.routes.map(r=>r.id+" · "+r.metres+" m").join(", ")||"Outside current corridors"}));
 map?.getSource("candidate-stops")?.setData({type:"FeatureCollection",features});
 $("rows").replaceChildren(...shown.map(s=>{
   const tr=document.createElement("tr"),td=document.createElement("td"),btn=document.createElement("button");
   btn.type="button";btn.textContent=s.name;btn.onclick=()=>map?.easeTo({center:s.point,zoom:17});td.append(btn);tr.append(td);
   for(const v of [s.source,s.routes.map(r=>r.id+" ("+r.metres+" m)").join(", ")||"No match",s.nearestMapped?s.nearestMapped.name+" ("+s.nearestMapped.metres+" m)":"—",s.gps.visits+" / "+s.gps.buses,s.gtfsRoutes?.map(r=>r.name).join(", ")||"—"]){const cell=document.createElement("td");cell.textContent=v;tr.append(cell)}
   return tr;
 }));
}
async function work(button,fn){button.disabled=true;try{await fn();refresh();status("Review updated. No production data changed.")}catch(e){status("Import failed: "+e.message+"; previous review retained.")}finally{button.disabled=false}}
async function fileBytes(input,max){const file=input.files?.[0];if(!file||file.size>max)throw Error("Missing or oversized file");return file.arrayBuffer()}
async function loadGtfs(bytes,verify){if(verify){const hash=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),b=>b.toString(16).padStart(2,"0")).join("");if(hash!==NOIDA_GTFS_SHA256)throw Error("GTFS source checksum changed; review upstream before importing")}const result=await readGtfsZip(bytes);gtfs=result.stops;patterns=result.patterns}
async function init(){
 if(!previewAllowed(location.hostname,location.search)){status("Available only in a Netlify deploy preview or localhost with ?stop-review=1.");return}
 $("lab").hidden=false;
 network=await fetch("./assets/noida-network.json").then(r=>{if(!r.ok)throw Error("Route catalogue unavailable");return r.json()});
 $("osm").onclick=()=>work($("osm"),async()=>{const raw=JSON.parse(new TextDecoder().decode(await boundedFetch("https://overpass-api.de/api/interpreter",5*1024*1024,{method:"POST",body:new URLSearchParams({data:overpassQuery()})})));osm=parseOsm(raw);rawOsm=osm.length});
 $("gtfs").onclick=()=>work($("gtfs"),async()=>loadGtfs(await boundedFetch(NOIDA_GTFS_URL,2*1024*1024),true));
 $("osmFile").onchange=()=>work($("osmFile"),async()=>{osm=parseOsm(JSON.parse(new TextDecoder().decode(await fileBytes($("osmFile"),5*1024*1024))));rawOsm=osm.length});
 $("gtfsFile").onchange=()=>work($("gtfsFile"),async()=>loadGtfs(await fileBytes($("gtfsFile"),2*1024*1024),true));
 $("gpsFile").onchange=()=>work($("gpsFile"),async()=>{const rows=JSON.parse(new TextDecoder().decode(await fileBytes($("gpsFile"),12*1024*1024)));addGpsEvidence([],rows);gps=rows});
 $("nearOnly").onchange=refresh;
 if(globalThis.maplibregl){
   map=new maplibregl.Map({container:"map",style:"https://api.maptiler.com/maps/streets-v2/style.json?key=zDrcI9pwHS3FLOHuWQm3",center:[77.431,28.525],zoom:11});
   map.on("load",()=>{
     const roads=network.routes.flatMap(r=>r.paths.map(p=>({type:"Feature",geometry:{type:"LineString",coordinates:p},properties:{}})));
     map.addSource("review-roads",{type:"geojson",data:{type:"FeatureCollection",features:roads}});
     map.addLayer({id:"review-roads",type:"line",source:"review-roads",paint:{"line-color":"#64748b","line-width":2,"line-opacity":.5}});
     map.addSource("existing-stops",{type:"geojson",data:{type:"FeatureCollection",features:Object.entries(network.stops).filter(([,p])=>validPoint(p)).map(([name,p])=>point(p,{name,source:"Current tracker catalogue"}))}});
     map.addLayer({id:"existing-stops",type:"circle",source:"existing-stops",paint:{"circle-radius":5,"circle-color":"#64748b","circle-stroke-color":"#fff","circle-stroke-width":1}});
     map.addSource("candidate-stops",{type:"geojson",data:empty()});
     map.addLayer({id:"candidate-stops",type:"circle",source:"candidate-stops",paint:{"circle-radius":6,"circle-color":["case",["==",["get","source"],"OpenStreetMap"],"#087f5b","#7c3aed"],"circle-stroke-color":"#fff","circle-stroke-width":1}});
     for(const layer of ["existing-stops","candidate-stops"])map.on("click",layer,e=>{const f=e.features[0],p=document.createElement("p");p.textContent=f.properties.name+" · "+f.properties.source+" · "+(f.properties.description||"");new maplibregl.Popup().setLngLat(f.geometry.coordinates).setDOMContent(p).addTo(map)});
     refresh();
   });
 }else status("Map library unavailable. The comparison table remains usable.");
 refresh();
}
init().catch(e=>status("Preview failed: "+e.message));
