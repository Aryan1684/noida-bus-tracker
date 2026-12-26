import { mappedRoutes } from "./fleet-catalogue.mjs";
import { busDirection } from "./fleet-direction.mjs?v=2";

// Group platform names for searching, keeping direction-specific coordinates.
function stopName(name) {
    return name.replace(/ — (UP|DOWN)$/, "").replace(/ \((R1|Expressway|Phase 2|[^()]+ route)\)$/, "")
        .replace("Airport Surface Parking", "Jewar Airport · Surface Parking");
}

export function lines(network) {
    return mappedRoutes(network).flatMap(route => (route.directions || []).map((direction,index) => ({
        id: route.id, index, label: direction.label, path: route.paths[index],
        stops: direction.stops.map(name => ({name:stopName(name), point:network.stops[name]}))
    })));
}

// Approximate local kilometres on the mapped road, including bends.
function project(path, point) {
    let along = 0, best = {offset:Infinity};
    for (let i=1; i<path.length; i++) {
        const [x,y] = path[i-1];
        const dx = (path[i][0]-x)*98, dy = (path[i][1]-y)*111;
        const px = (point[0]-x)*98, py = (point[1]-y)*111;
        const length = Math.hypot(dx,dy);
        if (!length) continue;
        const t = Math.max(0,Math.min(1,(px*dx+py*dy)/(length*length)));
        const offset = Math.hypot(px-t*dx,py-t*dy);
        if (offset < best.offset) best = {offset, km:along+t*length};
        along += length;
    }
    return best;
}

export function direct(lines, from, to) {
    return lines.flatMap(line => {
        const start = line.stops.findIndex(s=>s.name===from);
        const end = line.stops.findIndex(s=>s.name===to);
        if (start < 0 || end <= start) return [];
        const origin = line.stops[start].point, destination = line.stops[end].point;
        return [{...line, origin, destination, boarding:project(line.path,origin)}];
    });
}

export function fresh(bus) {
    return !bus.is_stale && !bus.snapshot_stale && bus.vehicle_status !== "no_signal"
        && bus.gps_age_seconds != null && bus.gps_age_seconds >= 0 && bus.gps_age_seconds < 120;
}

export function arrivals(network, routes, buses) {
    const matches = [];
    for (const bus of buses) {
        if (!fresh(bus) || !/^(medium|high)$/i.test(bus.route_confidence)) continue;
        const direction = busDirection(network,bus.route_id,{
            pathId:bus.route_path_id, confidence:bus.route_confidence, fresh:true,
            moving:bus.vehicle_status !== "stationary" && bus.movement_status !== "stationary"
                && bus.speed_valid !== false && bus.speed >= 3 && bus.speed <= 90,
            ambiguous:/unknown/i.test(bus.destination_confidence),
            pending:["pending","unavailable"].includes(bus.enrichment_status)
        });
        const line = routes.find(r=>r.id===direction?.routeId && r.index===direction.index);
        if (!line || line.boarding.offset > 0.4) continue;
        const position = project(line.path,[bus.longitude,bus.latitude]);
        const km = line.boarding.km-position.km;
        if (position.offset > 0.25 || km < -0.06) continue;
        // Extrapolate only short trips. Don't count down past a possible arrival.
        const minutes = km*60/bus.speed - bus.gps_age_seconds/60;
        const eta = km < 0.1 ? "Near start" : minutes > 0 && minutes <= 60
            ? "~"+Math.ceil(minutes)+" min" : "ETA uncertain";
        matches.push({...bus,line,eta,minutes:minutes>0 ? minutes : km<0.1 ? 0 : Infinity});
    }
    return matches.sort((a,b)=>a.minutes-b.minutes);
}
