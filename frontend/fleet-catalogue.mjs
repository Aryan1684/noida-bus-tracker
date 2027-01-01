// Shared route geometry, route selection and stop visibility for all web maps.
export function mappedRoutes(network) {
    const routes = (network?.routes || []).filter(r=>r.paths?.some(p=>p.length>1));
    return routes.filter(r=>!r.aliasOf || !routes.some(p=>p.id===r.aliasOf));
}
export function mappedRoute(network,id) {
    const route = network?.routes?.find(r=>r.id===id);
    if (!route) return null;
    return mappedRoutes(network).find(r=>r.id===(route.aliasOf||route.id)) || null;
}
export function routeColor(route) {
    return /^#[0-9a-f]{6}$/i.test(route?.color || "") ? route.color : "#E85D26";
}
const visibleStopCache = new WeakMap();
export function visibleStopEntries(network) {
    if (!network) return [];
    if (visibleStopCache.has(network)) return visibleStopCache.get(network);
    const active = network.routes.filter(r=>!r.previewOnly && r.paths.some(p=>p.length>1));
    const served = new Set(active.flatMap(r=>[...r.stops,...(r.directions||[]).flatMap(d=>d.stops)]));
    const segments = active.flatMap(r=>r.paths.flatMap(path=>path.slice(1).map((b,i)=>[path[i],b])));
    const nearRoad = p => segments.some(([a,b])=>{
        const scale = 111190*Math.cos(p[1]*Math.PI/180);
        const x=(b[0]-a[0])*scale, y=(b[1]-a[1])*111190;
        const u=(p[0]-a[0])*scale, v=(p[1]-a[1])*111190;
        const t=Math.max(0,Math.min(1,(u*x+v*y)/(x*x+y*y||1)));
        return Math.hypot(u-t*x,v-t*y)<=25;
    });
    const entries=Object.entries(network.stops).filter(([name,p])=>served.has(name)&&nearRoad(p));
    visibleStopCache.set(network,entries);
    return entries;
}


// Build 46 plans trips from every directions array, even on preview-only routes.
// Keep unconfirmed road references separate in the shared Android/web file.
export function mapDirections(route) {
    return route?.previewDirections ?? route?.directions ?? [];
}
