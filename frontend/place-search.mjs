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
// Optimal string alignment (single adjacent transposition counts as one typo).
export function editDistance(a,b) {
    const d=Array.from({length:a.length+1},(_,i)=>[i]);
    for(let j=0;j<=b.length;j++)d[0][j]=j;
    for(let i=1;i<=a.length;i++)for(let j=1;j<=b.length;j++){
        d[i][j]=Math.min(d[i-1][j]+1,d[i][j-1]+1,d[i-1][j-1]+(a[i-1]===b[j-1]?0:1));
        if(i>1&&j>1&&a[i-1]===b[j-2]&&a[i-2]===b[j-1])d[i][j]=Math.min(d[i][j],d[i-2][j-2]+1);
    }
    return d[a.length][b.length];
}
function wordScore(q,word) {
    if(q===word)return 0;
    // Never autocorrect numbered sectors, route IDs or very short words.
    if(/\d/.test(q)||/\d/.test(word))return Infinity;
    if(word.startsWith(q))return .1;
    if(q.length<4||word.length<4)return Infinity;
    const max=q.length>=8?2:1;
    if(Math.abs(q.length-word.length)>max)return Infinity;
    const distance=editDistance(q,word);
    return distance<=max?distance:Infinity;
}
export function searchScore(query,values) {
    const q=normalizeSearch(query);
    if(!q||q.length>120)return Infinity;
    let best=Infinity;
    for(const value of values){
        const n=normalizeSearch(value);
        if(!n)continue;
        if(n===q){best=Math.min(best,0);continue;}
        if(n.startsWith(q)&&!q.split(" ").some(w=>/^\d+$/.test(w)&&!n.split(" ").includes(w))){best=Math.min(best,.1);continue;}
        if(n.includes(q)&&!q.split(" ").some(w=>/^\d+$/.test(w)&&!n.split(" ").includes(w))){best=Math.min(best,.2);continue;}
        const tokens=n.split(" "),words=q.split(" ");
        let cost=0;
        for(const word of words){
            const score=Math.min(...tokens.map(t=>wordScore(word,t)));
            cost+=score;
        }
        // Require every word to match, and cap total edits to avoid unrelated guesses.
        if(cost<=Math.max(1,Math.min(3,Math.floor(q.length/4))))best=Math.min(best,cost+.3);
    }
    return best;
}
export function searchMatch(query,values) {return Number.isFinite(searchScore(query,values));}
export function localSearch(network,query,fallback=[]) {
    const q=normalizeSearch(query);
    if(q.length<2)return [];
    const active=mappedRoutes(network);
    const routeResults=active.map(r=>({...r,score:searchScore(q,[r.id,r.name,...(network.routes||[]).filter(a=>a.aliasOf===r.id).map(a=>a.id)])}))
      .filter(r=>Number.isFinite(r.score))
      .sort((a,b)=>a.score-b.score||Number(normalizeSearch(b.id)===q)-Number(normalizeSearch(a.id)===q))
      .map(r=>({kind:"route",route_id:r.id,name:r.id+" · "+r.name,score:r.score,subtitle:"Mapped bus route · View route on map"}));
    const mapped=visibleStopEntries(network).map(([name,[longitude,latitude]])=>({kind:"stop",name,latitude,longitude,aliases:[
      ...(name.includes("Chaar Murti")?["char murti chowk","gaur chowk","4 murti"]:[]),
      ...(name.includes("Ek Murti")?["ek murti chowk","1 murti"]:[]),
      ...(name.includes("Botanical Garden")?["botanical garden metro station"]:[]),
      ...(name.includes("Airport Surface")?["Jewar Airport","Noida International Airport"]:[]),
      ...(name.includes("Pari Chowk")?["pari chowk metro"]:[])
    ],subtitle:"Mapped bus stop"}));
    const places=[...mapped,...fallback.filter(p=>!network||!mapped.some(m=>normalizeSearch(m.name).includes(normalizeSearch(p.name.split(",")[0])))).map(p=>({...p,kind:"place",subtitle:"Local landmark"}))]
      .map(p=>({...p,score:searchScore(q,[p.name,...(p.aliases||[])])}))
      .filter(p=>Number.isFinite(p.score))
      .sort((a,b)=>a.score-b.score||Number(b.kind==="stop")-Number(a.kind==="stop")||a.name.length-b.name.length);
    // Reserve room for a matching stop even when many routes share its name.
    const selected=[...routeResults.slice(0,places.length?3:7),...places.slice(0,Math.max(2,7-Math.min(3,routeResults.length)))];
    // A close exact stop should outrank a fuzzy route, while equal matches keep route priority.
    return selected.sort((a,b)=>Math.floor(a.score)-Math.floor(b.score)||Number(b.kind==="route")-Number(a.kind==="route")||a.score-b.score)
      .slice(0,7).map(r=>({...r,subtitle:(r.score>=1?"Closest match · ":"")+r.subtitle}));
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
