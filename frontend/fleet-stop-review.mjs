// Experimental review only. OSM data is ODbL; do not merge into the production catalogue.
export const BBOX=[28.22,77.25,28.7,77.63], MAX_ELEMENTS=6000, MAX_FIXES=50000, MAX_MARKERS=350;
export function validPoint(p){return Array.isArray(p)&&p.length===2&&p.every(Number.isFinite)&&p[0]>=BBOX[1]&&p[0]<=BBOX[3]&&p[1]>=BBOX[0]&&p[1]<=BBOX[2]}

export function metreScale(lat){return 111320*Math.cos(lat*Math.PI/180)}

export function distance(a,b){return Math.hypot((a[0]-b[0])*metreScale(a[1]),(a[1]-b[1])*111320)}

export function segmentDistance(p,a,b){
 const k=metreScale(p[1]), ax=(a[0]-p[0])*k, ay=(a[1]-p[1])*111320, bx=(b[0]-p[0])*k, by=(b[1]-p[1])*111320;
 const dx=bx-ax,dy=by-ay,den=dx*dx+dy*dy,t=den?Math.max(0,Math.min(1,-(ax*dx+ay*dy)/den)):0;
 return Math.hypot(ax+t*dx,ay+t*dy)
}

export function overpassQuery(){
 const b=BBOX.join(",");
 return `[out:json][timeout:25];(nwr["highway"="bus_stop"](${b});nwr["public_transport"="platform"]["bus"="yes"](${b}););out center;`
}

export function parseOsm(payload){
 if(!Array.isArray(payload?.elements)||payload.remark)throw Error("Incomplete or invalid Overpass response; no stops loaded.");
 if(payload.elements.length>MAX_ELEMENTS)throw Error("Too many OSM elements; narrow the source extract.");
 const unique=new Map();
 for(const e of payload.elements){
  if(!e||!["node","way","relation"].includes(e.type)||!Number.isSafeInteger(e.id)||e.id<=0)continue;
  const t=e.tags||{};
  if(t.highway!=="bus_stop"&&!(t.public_transport==="platform"&&t.bus==="yes"))continue;
  if(t.bus==="no"||t.disused==="yes"||t.abandoned==="yes"||t.demolished==="yes"||t["disused:highway"]==="bus_stop"||t["disused:public_transport"]==="platform")continue;
  if(t.public_transport==="stop_position")continue;
  const p=[e.lon??e.center?.lon,e.lat??e.center?.lat];if(!validPoint(p))continue;
  const id=`${e.type}/${e.id}`;
  const name=[t.name,t["name:en"],t["name:hi"],t.ref].find(v=>typeof v==="string"&&v.trim())?.trim().slice(0,160)||"Unnamed bus stop";
  if(!unique.has(id))unique.set(id,{id,name,point:p,kind:t.public_transport==="platform"?"platform":"bus_stop",source:"OpenStreetMap",license:"ODbL-1.0"});
 }
 return [...unique.values()].sort((a,b)=>a.id.localeCompare(b.id))
}

export function reviewStops(stops,network){
 const routes=(network?.routes||[]).map(r=>({id:String(r.id),paths:(r.paths||[]).filter(p=>Array.isArray(p)&&p.length>=2)}));
 const existing=Object.entries(network?.stops||{}).filter(([,p])=>validPoint(p));
 return stops.map(stop=>{
  const matches=[];
  for(const r of routes){
   let d=Infinity;
   for(const path of r.paths)for(let i=1;i<path.length;i++){
    const a=path[i-1],b=path[i];if(!validPoint(a)||!validPoint(b))continue;
    if(stop.point[0]<Math.min(a[0],b[0])-.001||stop.point[0]>Math.max(a[0],b[0])+.001||stop.point[1]<Math.min(a[1],b[1])-.001||stop.point[1]>Math.max(a[1],b[1])+.001)continue;
    d=Math.min(d,segmentDistance(stop.point,a,b));
   }
   if(d<=80)matches.push({id:r.id,metres:Math.round(d)});
  }
  matches.sort((a,b)=>a.metres-b.metres||a.id.localeCompare(b.id));
  let near=null,minimum=Infinity;
  for(const [name,p] of existing){const d=distance(stop.point,p);if(d<minimum){minimum=d;near=name}}
  return {...stop,routes:matches,nearestMapped:minimum<=150?{name:near,metres:Math.round(minimum)}:null,gps:{visits:0,buses:0}};
 }).filter(s=>s.routes.length).sort((a,b)=>a.routes[0].metres-b.routes[0].metres||a.id.localeCompare(b.id));
}

export function fixTime(value){
 if(typeof value==="number")return value>1e12?value/1000:value;
 if(typeof value==="string"&&value.trim()){const n=Number(value);if(Number.isFinite(n))return fixTime(n);const t=Date.parse(value);return t/1000}
 return NaN;
}

export function addGpsEvidence(stops,rows){
 if(!Array.isArray(rows)||rows.length>MAX_FIXES)throw Error("GPS evidence must be a JSON array of at most 50,000 fixes.");
 const byBus=new Map(), counts=new Map(stops.map(s=>[s.id,{visits:0,buses:new Set()}]));
 for(const row of rows){
  if(!row||typeof row.bus_id!=="string"||!row.bus_id.trim()||row.speed==null||row.speed===""||row.latitude==null||row.longitude==null)continue;
  const p=[Number(row.longitude),Number(row.latitude)],speed=Number(row.speed),t=fixTime(row.event_time??row.timestamp);
  if(!validPoint(p)||!Number.isFinite(speed)||speed<0||speed>140||!Number.isFinite(t)||t<=0)continue;
  const id=row.bus_id.trim();if(!byBus.has(id))byBus.set(id,[]);byBus.get(id).push({p,speed,t});
 }
 for(const [bus,fixes] of byBus){
  fixes.sort((a,b)=>a.t-b.t);let run=null,lastT=-Infinity;
  function finish(){if(run&&run.last-run.first>=10&&run.count>=2){const c=counts.get(run.id);c.visits++;c.buses.add(bus)}run=null}
  for(const f of fixes){
   if(f.t<=lastT)continue;lastT=f.t;
   let first=null,d1=Infinity,d2=Infinity;
   if(f.speed<=5)for(const s of stops){
    if(Math.abs(f.p[0]-s.point[0])>.0005||Math.abs(f.p[1]-s.point[1])>.0005)continue;
    const d=distance(f.p,s.point);
    if(d<d1){d2=d1;d1=d;first=s.id}else if(d<d2)d2=d;
   }
   const candidate=d1<=35&&d2-d1>=8?first:null;
   if(!candidate||!run||candidate!==run.id||f.t-run.last>90){finish();if(candidate)run={id:candidate,first:f.t,last:f.t,count:1}}
   else{run.last=f.t;run.count++}
  }
  finish()
 }
 return stops.map(s=>{const c=counts.get(s.id);return {...s,gps:{visits:c.visits,buses:c.buses.size}}})
}

export function previewAllowed(host,search){
 return (["localhost","127.0.0.1","[::1]"].includes(host)||/^deploy-preview-\d+--noidabus\.netlify\.app$/.test(host))&&/(?:^\?|&)stop-review=1(?:&|$)/.test(search);
}
