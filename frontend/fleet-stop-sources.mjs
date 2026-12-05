import {BBOX,parseOsm,validPoint,distance} from "./fleet-stop-review.mjs";

// Review rectangles, not official municipal boundaries. Overlap is deliberate.
export const OSM_REGIONS=Object.freeze({
 west:{name:"Greater Noida West (priority)",bbox:[28.535,77.385,28.665,77.505]},
 noida:{name:"Noida / Sector 37 / Botanical Garden",bbox:[28.48,77.25,28.70,77.44]},
 greater:{name:"Surajpur / Pari Chowk / GIMS",bbox:[28.37,77.415,28.565,77.63]},
 south:{name:"Yamuna Expressway / Jewar",bbox:[28.22,77.40,28.405,77.63]},
});
export const OVERPASS_ENDPOINTS=["https://overpass.private.coffee/api/interpreter","https://overpass-api.de/api/interpreter"];
export function regionalQuery(bbox){
 if(!Array.isArray(bbox)||bbox.length!==4||!bbox.every(Number.isFinite)||bbox[0]<BBOX[0]||bbox[1]<BBOX[1]||bbox[2]>BBOX[2]||bbox[3]>BBOX[3]||bbox[0]>=bbox[2]||bbox[1]>=bbox[3])throw Error("Invalid review region");
 const b=bbox.join(",");
 return '[out:json][timeout:25];(node["highway"="bus_stop"]('+b+');nwr["public_transport"="platform"]["bus"="yes"]('+b+');way["highway"="bus_stop"]('+b+');relation["highway"="bus_stop"]('+b+'););out center;';
}
export function splitRegion(bbox){
 const [s,w,n,e]=bbox,m=(s+n)/2,x=(w+e)/2;
 return [[s,w,m,x],[s,x,m,e],[m,w,n,x],[m,x,n,e]];
}
export async function loadOsmRegion(region,request,{onProgress=()=>{}}={}){
 const bbox=OSM_REGIONS[region]?.bbox;
 if(!bbox)throw Error("Unknown review region");
 async function attempt(box){
   const errors=[];
   for(const endpoint of OVERPASS_ENDPOINTS){
     try {
       const raw=await request(endpoint,regionalQuery(box));
       const stops=parseOsm(raw);
       return {stops,endpoint};
     }catch(e){errors.push(endpoint+": "+(e?.message||"request failed"));}
   }
   throw Error(errors.join("; "));
 }
 // Try selected region, then four smaller tiles. Keep successful tiles; never
 // represent a partial fetch as complete or silently clear previous data.
 onProgress("Fetching "+OSM_REGIONS[region].name+"…");
 try{const result=await attempt(bbox);return {...result,complete:true,tiles:1,failed:0};}
 catch(_){
   const stops=new Map();let failed=0;const errors=[];
   for(const [i,tile] of splitRegion(bbox).entries()){
     onProgress("Regional fallback: tile "+(i+1)+" / 4…");
     try{const r=await attempt(tile);for(const s of r.stops)stops.set(s.id,s);}
     catch(e){failed++;errors.push(e.message);}
   }
   if(failed===4)throw Error("Both Overpass servers failed on all regional tiles. "+errors[0]);
   return {stops:[...stops.values()],complete:failed===0,tiles:4-failed,failed,endpoint:"Regional fallback"};
 }
}
export function mergeOsm(previous,incoming){
 const result=new Map(previous.map(s=>[s.id,s]));for(const s of incoming)result.set(s.id,s);return [...result.values()];
}
const norm=name=>String(name||"").normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g," ").trim();
const reportedGood=/\b(?:surajpur|pari\s*chowk|noida authority|gims|government institute of medical sciences|botanical(?: garden)?|botenical(?: garden)?|(?:sector|sec)\s*37)\b/;
const westNames=/\b(?:greater noida west|noida extension|chaar murti|char murti|4 murti|ek murti|1 murti|gaur city|gaur chowk|bisrakh|bisrakh mod|ace city|hanuman murti|tech\s*zone\s*(?:4|iv)|d\s*mart)\b/;
export function gtfsReview(stop){
 const name=norm(stop.name),[lon,lat]=stop.point||[];
 // User feedback refers to named locations, not an independent field survey.
 if(reportedGood.test(name))return "reported-good";
 if(westNames.test(name)||(validPoint(stop.point)&&lat>=28.555&&lat<=28.65&&lon>=77.405&&lon<=77.485))return "west-review";
 return "unreviewed";
}
export function reviewLabel(value){
 return ({"reported-good":"User-reported correct","west-review":"Greater Noida West — needs correction","unreviewed":"Not independently checked","osm":"OSM candidate — verify boarding point"})[value]||"Unreviewed";
}
// A name-based match is only a suggestion; never move the GTFS point automatically.
export function osmSuggestion(stop,candidates){
 const name=norm(stop.name);if(!name||name==="unnamed bus stop")return null;
 const matches=candidates.filter(s=>norm(s.name)===name).map(s=>({id:s.id,name:s.name,point:s.point,metres:Math.round(distance(stop.point,s.point))})).filter(s=>s.metres<=5000).sort((a,b)=>a.metres-b.metres);
 if(!matches.length)return null;
 return {...matches[0],alternatives:matches.length-1};
}
