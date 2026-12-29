// Direction presentation only: never reverse, reroute or modify stored geometry.
import { mappedRoute } from "./fleet-catalogue.mjs";
const pairs = {
    "N-R01-BOTANICAL-OUT":["R1",0],
    "N-R01-KASNA-RETURN":["R1",1],
    "N-R01-PARI-RETURN":["R1",1],
    "R2-JEWAR-OUT":["R2",0],
    "R2-JEWAR-RETURN":["R2",1],
    "N-R03-PHASE2-OUT":["R3",0],
    "N-R03-PHASE2-RETURN":["R3",1],
    "N-R02-ADVANT-OUT":["Expressway",0],
    "N-R02-ADVANT-RETURN":["Expressway",1],
    "VIJAY-NAGAR-OUT":["Via Vijay Nagar",0],
    "VIJAY-NAGAR-RETURN":["Via Vijay Nagar",1],
    "R4-OUT":["R4",0], "R4-RETURN":["R4",1],
    "R5-OUT":["R5",0], "R5-RETURN":["R5",1],
    "N-R8-OUT":["N-R8",0], "N-R8-RETURN":["N-R8",1],
    "Y-R26-OUT":["N-R8",0], "Y-R26-RETURN":["N-R8",1],
};
export function directionOption(network, routeId, index) {
    const service = network?.routes?.find(r=>r.id===routeId);
    const variant = service?.directions?.[index];
    const route = mappedRoute(network,variant?.viaRoute || routeId);
    if (variant?.viaRoute) index = variant.viaIndex;
    if (!route || !Number.isInteger(index) || index<0 || route.paths.length!==route.directions?.length || !route.directions[index] || route.paths[index]?.length<2) return null;
    return {routeId:route.id,index,path:route.paths[index],label:variant?.label || route.directions[index].label,status:variant?.status || route.directions[index].status || "",color:route.color || "#087c79",key:route.id+":"+index};
}
// The visibility deadline is one hour after the fix; direction evidence expires
// after two minutes. This remains stable across UI re-renders and API backoff.
export function directionIsFresh(visibilityDeadline, now=Date.now()) {
    return Number.isFinite(visibilityDeadline) && now < visibilityDeadline - 3480000;
}
export function busDirection(network, routeId, evidence) {
    const pair = pairs[evidence?.pathId];
    const confidence = String(evidence?.confidence || "").toLowerCase();
    if (!pair || !evidence?.fresh || !evidence?.moving || !["high","medium","low"].includes(confidence) || evidence.ambiguous || evidence.pending) return null;
    const route = mappedRoute(network,routeId);
    if (!route || route.id!==pair[0]) return null;
    const result=directionOption(network,route.id,pair[1]);
    return result ? {...result,confidence,estimated:true} : null;
}
// Sample in distance order, including short paths. Arrows are fixed on recorded
// road geometry; their opacity animation is illustrative, not vehicle movement.
export function routeArrows(path, spacing=650, limit=48) {
    if (!Array.isArray(path) || path.length<2 || !Number.isFinite(spacing) || spacing<=0 || !Number.isInteger(limit) || limit<1) return [];
    const segments=[];let total=0;
    for(let i=1;i<path.length;i++){
        const a=path[i-1],b=path[i];
        if(![a,b].every(p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite)))return [];
        const dx=(b[0]-a[0])*111190*Math.cos((a[1]+b[1])*Math.PI/360),dy=(b[1]-a[1])*111190;
        const length=Math.hypot(dx,dy);if(length<.1)continue;
        segments.push({a,b,start:total,end:total+length,heading:(Math.atan2(dx,dy)*180/Math.PI+360)%360});total+=length;
    }
    if(!segments.length)return [];
    const count=Math.max(1,Math.min(limit,Math.floor(total/spacing)));
    let cursor=0;
    return Array.from({length:count},(_,i)=>{
        const distance=total*(i+.5)/count;
        while(cursor<segments.length-1 && segments[cursor].end<distance)cursor++;
        const s=segments[cursor],t=(distance-s.start)/(s.end-s.start);
        return {point:[s.a[0]+(s.b[0]-s.a[0])*t,s.a[1]+(s.b[1]-s.a[1])*t],heading:s.heading};
    });
}
// Keep arrows legible at regional zoom and visible when inspecting a road.
// Generate bounded candidates in route order, then retain only viewport arrows.
export function routeArrowSpacing(zoom,tilePixels,latitude) {
    const mpp=40075017*Math.cos(latitude*Math.PI/180)/(tilePixels*2**zoom);
    return Math.max(20,Math.min(30000,Math.abs(mpp)*44));
}
export function visibleRouteArrows(path,spacing,contains=()=>true,limit=48) {
    const visible=routeArrows(path,spacing,8192).filter(a=>contains(a.point));
    if(visible.length<=limit)return visible;
    return Array.from({length:limit},(_,i)=>visible[Math.floor((i+.5)*visible.length/limit)]);
}
export function arrowElement(heading,index=0,animate=true) {
    const outer=document.createElement("span");outer.className="route-direction-arrow";outer.setAttribute("aria-hidden","true");
    const inner=document.createElement("span");inner.className="route-direction-glyph";inner.style.transform="rotate("+heading+"deg)";
    inner.style.animationDelay=(index%8)*85+"ms";if(!animate)inner.style.animation="none";inner.textContent="▲";outer.append(inner);return outer;
}
export function leafletDirectionLayer(L, direction) {
    const path=direction.path.map(([lon,lat])=>[lat,lon]);
    const group=L.featureGroup([
        L.polyline(path,{color:"#fff",weight:9,opacity:.88,interactive:false}),
        L.polyline(path,{color:direction.color,weight:5,opacity:1,interactive:false})
    ]);
    const arrows=L.featureGroup().addTo(group);
    let map=null,timer=null,first=true,signature=null;
    function render(){
        if(!map)return;
        const bounds=map.getBounds().pad(.15),spacing=routeArrowSpacing(map.getZoom(),256,map.getCenter().lat);
        const points=visibleRouteArrows(direction.path,spacing,p=>bounds.contains([p[1],p[0]]));
        const next=points.map(a=>a.point.join(",")).join("|");
        if(next===signature)return;signature=next;arrows.clearLayers();
        points.forEach(({point,heading},i)=>arrows.addLayer(L.marker([point[1],point[0]],{icon:L.divIcon({className:"route-direction-icon",html:arrowElement(heading,i,first),iconSize:[22,22],iconAnchor:[11,11]}),interactive:false,keyboard:false,zIndexOffset:-100})));
        if(points.length)first=false;
    }
    function schedule(){clearTimeout(timer);timer=setTimeout(render,180);}
    group.on("add",event=>{map=event.target._map;signature=null;first=true;render();map?.on("moveend zoomend",schedule);});
    group.on("remove",()=>{clearTimeout(timer);map?.off("moveend zoomend",schedule);map=null;});
    return group;
}
