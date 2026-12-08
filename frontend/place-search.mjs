import {mappedRoutes,visibleStopEntries} from "./fleet-catalogue.mjs";

export function normalizeSearch(value) {
    return String(value||"").toLowerCase().normalize("NFKC")
        .replace(/[^a-z0-9]+/g," ").trim()
        .replace(/\b(?:chaar|char|chhar|4)\s*murti\b/g,"char murti")
        .replace(/\b(?:ek|1)\s*murti\b/g,"ek murti")
        .replace(/\b(?:chok|chawk|chowk)\b/g,"chowk")
        .replace(/\bsec\s*(?=\d)/g,"sector ")
        .replace(/\bcentre\b/g,"center");
}
export function searchMatch(query,values) {
    const q=normalizeSearch(query);
    if (!q) return false;
    const words=q.split(" ");
    return values.some(value=>{const n=normalizeSearch(value);return n.includes(q)||words.every(w=>n.split(" ").some(t=>t.startsWith(w)));});
}
export function localSearch(network,query,fallback=[]) {
    const q=normalizeSearch(query);
    if(q.length<2)return [];
    const active=mappedRoutes(network);
    const routeResults=active.filter(r=>searchMatch(q,[r.id,r.name,...(network.routes||[]).filter(a=>a.aliasOf===r.id).map(a=>a.id)]))
      .sort((a,b)=>Number(normalizeSearch(b.id)===q)-Number(normalizeSearch(a.id)===q)||Number(normalizeSearch(b.name).startsWith(q))-Number(normalizeSearch(a.name).startsWith(q)))
      .map(r=>({kind:"route",route_id:r.id,name:r.id+" · "+r.name,subtitle:"Mapped bus route · View route on map"}));
    const mapped=visibleStopEntries(network).map(([name,[longitude,latitude]])=>({kind:"stop",name,latitude,longitude,aliases:[
      ...(name.includes("Chaar Murti")?["char murti chowk","gaur chowk","4 murti"]:[]),
      ...(name.includes("Ek Murti")?["ek murti chowk","1 murti"]:[]),
      ...(name.includes("Botanical Garden")?["botanical garden metro station"]:[]),
      ...(name.includes("Airport Surface")?["Jewar Airport","Noida International Airport"]:[]),
      ...(name.includes("Pari Chowk")?["pari chowk metro"]:[])
    ],subtitle:"Mapped bus stop"}));
    const places=[...mapped,...fallback.filter(p=>!network||!mapped.some(m=>normalizeSearch(m.name).includes(normalizeSearch(p.name.split(",")[0])))).map(p=>({...p,kind:"place",subtitle:"Local landmark"}))]
      .filter(p=>searchMatch(q,[p.name,...(p.aliases||[])]))
      .sort((a,b)=>Number(b.kind==="stop")-Number(a.kind==="stop")||Number(normalizeSearch(b.name).startsWith(q))-Number(normalizeSearch(a.name).startsWith(q))||a.name.length-b.name.length);
    // Reserve room for a matching stop even when many routes share its name.
    return [...routeResults.slice(0,places.length?3:7),...places.slice(0,Math.max(2,7-Math.min(3,routeResults.length)))].slice(0,7);
}
export function regionalPlace(result) {
    const lat=Number(result.latitude),lon=Number(result.longitude);
    return result.latitude!=null&&result.longitude!=null&&Number.isFinite(lat)&&Number.isFinite(lon)&&lat>=28.10&&lat<=28.80&&lon>=77.20&&lon<=77.75;
}
export function regionalPriority(result) {
    const n=String(result.name||"").toLowerCase();
    return /greater noida|\bnoida\b|gautam buddha nagar|gautam buddh nagar|\bdadri\b|\bjewar\b/.test(n)?0:/ghaziabad/.test(n)?1:2;
}
export function mergeSearch(local,remote,query) {
    const seen=new Set();
    const ranked=remote.filter(regionalPlace).sort((a,b)=>regionalPriority(a)-regionalPriority(b)||Number(searchMatch(query,[b.name]))-Number(searchMatch(query,[a.name])));
    return [...local,...ranked].filter(r=>{const k=r.kind==="route"?"route:"+r.route_id:normalizeSearch(r.name);if(!k||seen.has(k))return false;seen.add(k);return true;}).slice(0,9);
}
