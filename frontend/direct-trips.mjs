import { mappedRoutes, routeColor } from "./fleet-catalogue.mjs";
import { busDirection } from "./fleet-direction.mjs?v=2";

// Group platform names for searching, keeping direction-specific coordinates.
function stopName(name) {
    return name.replace(/ — (UP|DOWN)$/, "").replace(/ \((R1|Expressway|Phase 2|[^()]+ route)\)$/, "")
        .replace("Airport Surface Parking", "Noida International Airport");
}

export function lines(network) {
    return mappedRoutes(network).filter(route=>!route.previewOnly).flatMap(route => (route.directions || []).map((direction,index) => ({
        id: route.id, index, color:routeColor(route), label: direction.label, path: route.paths[index],
        stops: direction.stops.map(name => ({name:stopName(name), point:network.stops[name]}))
    })));
}

// Approximate local kilometres on the mapped road, including bends.
const segments = new WeakMap();
function project(path, point) {
    if (!segments.has(path)) {
        let km = 0;
        segments.set(path,path.slice(1).map(([lon,lat],i)=>{
            const [x,y] = path[i];
            const dx = (lon-x)*98, dy = (lat-y)*111;
            const length = Math.hypot(dx,dy);
            const segment = {x,y,dx,dy,length,km,i};
            km += length;
            return segment;
        }));
    }
    let best = Infinity, km = 0, index = 0, fraction = 0;
    for (const s of segments.get(path)) {
        const px = (point[0]-s.x)*98, py = (point[1]-s.y)*111;
        const t = Math.max(0,Math.min(1,(px*s.dx+py*s.dy)/(s.length*s.length || 1)));
        const x = px-t*s.dx, y = py-t*s.dy;
        const squared = x*x+y*y;
        if (squared < best) { best = squared; km = s.km+t*s.length; index = s.i; fraction = t; }
    }
    return {offset:Math.sqrt(best),km,index,fraction};
}

// Interpolate the two stop projections so only the passenger's leg is drawn.
function at(path,{index,fraction}) {
    return path[index].map((v,i)=>v+(path[index+1][i]-v)*fraction);
}

function viaName(line,between) {
    const names = between.map(s=>s.name);
    const landmarks = {
        R1:["Ek Murti Chowk","Ek Murti"],
        R2:["Chaar Murti / Gaur Chowk","4 Murti"],
        R3:["Noida Phase 2","Phase 2"],
        R4:["Sector 62","Sector 62"],
        R5:["Sector 16","Sector 16"],
        "Via Vijay Nagar":["Gaur City 2 (Taj Highway)","Vijay Nagar"],
        "N-R8":["Advant Sector 142","Advant"]
    };
    if (line.id==="Expressway") return "Expressway";
    const pivot = landmarks[line.id];
    if (pivot && names.includes(pivot[0])) return pivot[1];
    return names[Math.floor(names.length/2)] || line.id;
}

export function direct(lines, from, to) {
    const rides = lines.flatMap(line => {
        const start = line.stops.findIndex(s=>s.name===from);
        const end = line.stops.findIndex(s=>s.name===to);
        if (start < 0 || end <= start) return [];
        const origin = line.stops[start].point, destination = line.stops[end].point;
        const boarding = project(line.path,origin);
        const alighting = project(line.path,destination);
        const rideKm = alighting.km - boarding.km;
        if (!(rideKm > 0)) return [];
        const ridePath = [at(line.path,boarding),...line.path.slice(boarding.index+1,alighting.index+1),
            at(line.path,alighting)];
        const via = viaName(line,line.stops.slice(start+1,end));
        const preferred = line.id==="Expressway" &&
            [from,to].includes("Botanical Garden") && [from,to].includes("Pari Chowk Gol Chakkar");
        const fare = fareFor(rideKm);
        return [{...line, from, to, origin, destination, boarding, rideKm, ridePath, via, preferred, fare}];
    }).sort((a,b)=>a.rideKm-b.rideKm);
    // G-R17 continues the Expressway road past Pari Chowk. Keep each
    // service's full path and boarding distance for GPS and reverse checks.
    const express = rides.find(r=>r.id==="Expressway");
    const airport = rides.find(r=>r.id==="G-R17");
    if (express && airport && express.index===airport.index) {
        express.alternate = airport;
        return rides.filter(r=>r!==airport);
    }
    return rides;
}

export function fresh(bus) {
    return !bus.is_stale && !bus.snapshot_stale && bus.vehicle_status !== "no_signal"
        && bus.gps_age_seconds != null && bus.gps_age_seconds >= 0 && bus.gps_age_seconds < 120;
}

export function fareFor(km) {
    // GNIDA proposal, 30 December 2026. Compare unrounded passenger distance.
    if (!Number.isFinite(km) || km <= 0) return null;
    return km <= 5 ? 10 : km <= 15 ? 20 : km <= 25 ? 30 : km <= 35 ? 40 : 50;
}

function trail(bus) {
    const fix = Number(bus.gps_fix_time) || bus.history_server_time-bus.gps_age_seconds;
    const cutoff = Math.max(fix+Number(bus.gps_age_seconds),bus.history_server_time||0)-90*60;
    return (bus.speed_history || []).filter(p=>p.time>=cutoff && p.time<fix
        && Number.isFinite(p.latitude) && Number.isFinite(p.longitude))
        .sort((a,b)=>b.time-a.time);
}

// Walk backwards through a continuous trip. Ignore GPS jitter and stop at
// a turnaround, a large data gap or an implausible jump between roads.
function measure(line,bus,points) {
    const position = project(line.path,[bus.longitude,bus.latitude]);
    if (position.offset>0.25) return null;
    const fix = Number(bus.gps_fix_time) || bus.history_server_time-bus.gps_age_seconds;
    let last = position, previous = fix, distance = 0, seconds = 0, samples = 0;
    let error = position.offset, movingAgo = Infinity;
    for (const p of points) {
        const dt = previous-p.time;
        if (dt<10) continue;
        if (dt>300) break;
        const q = project(line.path,[p.longitude,p.latitude]);
        if (q.offset>0.25 || Math.abs(last.km-q.km)>dt*95/3600+0.08) break;
        const progress = position.km-q.km;
        if (progress < distance-0.12) {
            if (distance<0.12) return null;
            break;
        }
        if (progress>=0.12 && !Number.isFinite(movingAgo)) movingAgo = fix-p.time;
        distance = Math.max(distance,progress);
        seconds = fix-p.time;
        error += q.offset;
        samples++;
        previous = p.time;
        last = q;
    }
    return {line,position,seconds,distance,samples,movingAgo,
        score:Math.min(distance,15)+Math.min(samples,20)*0.1-error/(samples+1)*4};
}

// Measure from A on the direction-specific road, not from the centre of
// a roundabout or from the nearest point anywhere on the route.
function metresToBoarding(line,bus) {
    return distanceMetres(line.ridePath[0],bus);
}

export function distanceMetres([lon,lat],bus) {
    const rad = Math.PI/180;
    const a = Math.sin((bus.latitude-lat)*rad/2)**2
        + Math.cos(lat*rad)*Math.cos(bus.latitude*rad)*Math.sin((bus.longitude-lon)*rad/2)**2;
    return 12742000*Math.asin(Math.sqrt(Math.min(1,a)));
}

function matchingLine(network,all,routes,reverse,bus) {
    const points = trail(bus);
    const reported = bus.route_path_id && /^(medium|high)$/i.test(bus.route_confidence)
        && !/unknown/i.test(bus.destination_confidence) && !["pending","unavailable"].includes(bus.enrichment_status);
    const tracked = /^(medium|high)$/i.test(bus.route_match_confidence) && bus.matched_route_id;
    const pathId = reported ? bus.route_path_id : tracked;
    const selected = line=>routes.find(r=>r.path===line.path);
    const known = pathId && all.find(line=>{
        const direction = busDirection(network,reported ? bus.route_id : line.id,{
            pathId,confidence:reported ? bus.route_confidence : bus.route_match_confidence,
            fresh:true,moving:true
        });
        return direction?.routeId===line.id && direction.index===line.index;
    });
    // Respect an explicit service assignment. A GPS-inferred route on a
    // shared road is weaker evidence and may be a different branch.
    if (reported && known && !selected(known)) return null;
    const possible = (reported && known ? [known] : all)
        .map(l=>measure(l,bus,points)).filter(Boolean)
        .filter(m=>(reported && known) || (known===m.line && selected(m.line) && metresToBoarding(selected(m.line),bus)<=50)
            || (m.samples>=1 && m.distance>=0.12 && m.movingAgo<=360))
        .sort((a,b)=>b.score-a.score);
    const best = possible.find(m=>selected(m.line));
    if (!best || possible[0].score-best.score>0.5) return null;
    // At loops and roundabouts the same fixes can project forward onto
    // both directions. Prefer corroborated evidence or omit the ambiguous fix.
    const opposite = possible.find(m=>reverse.has(m.line.path));
    if (opposite) {
        if (known && reverse.has(known.path)) return null;
        if (!selected(known || {}) && opposite.score>=best.score-0.1) return null;
    }
    const tied = possible.filter(m=>Math.abs(best.score-m.score)<=0.5);
    const uncertain = (!reported && (best.samples<2 || best.distance<0.2))
        || tied.some(m=>!selected(m.line)) || (known && !selected(known));
    return {...best,line:selected(best.line),shared:tied.length>1,uncertain:Boolean(uncertain)};
}

export function arrivals(network,routes,buses,{includeDirection=false}={}) {
    const matches = [], all = lines(network);
    if (!routes.length) return [];
    const expand = rides => rides.flatMap(r=>r.alternate ? [r,r.alternate] : [r]);
    const candidates = expand(routes);
    const reverse = new Set(expand(direct(all,routes[0].to,routes[0].from)).map(r=>r.path));
    for (const bus of buses) {
        if (!fresh(bus) || !Number.isFinite(bus.latitude) || !Number.isFinite(bus.longitude)) continue;
        const match = matchingLine(network,all,candidates,reverse,bus);
        if (!match) continue;
        const {line,position,distance,seconds,movingAgo,shared,uncertain} = match;
        const km = Math.max(0,line.boarding.km-position.km);
        const remaining = line.boarding.km+line.rideKm-position.km;
        const boardingMetres = metresToBoarding(line,bus);
        const arrived = boardingMetres<=50;
        const passed = !arrived && position.km>line.boarding.km;
        if (line.boarding.offset>0.4 || remaining<=0 || (!includeDirection && (passed || uncertain))) continue;
        const stopped = bus.vehicle_status==="stationary" || bus.movement_status==="stationary"
            || bus.speed_valid===false || !(bus.speed>=3 && bus.speed<=90);
        if (!arrived && stopped && movingAgo>360) continue;
        const historical = distance>=0.12 && seconds>=45;
        const speed = historical ? Math.min(75,Math.max(5,distance*3600/seconds)) : bus.speed;
        if (!arrived && !(speed>0)) continue;
        const minutes = arrived ? 0 : km<=0.3 ? 2 : Math.max(2,Math.ceil(km*60/speed-(stopped?0:bus.gps_age_seconds/60)));
        matches.push({...bus,line,shared,stopped,km,historical,arrived,boardingMetres,passed,uncertain,remaining,
            minutes:passed ? null : minutes,eta:arrived ? "Arrived" : passed ? "Passed" : "~"+minutes+" min"});
    }
    const group = b=>b.arrived ? -1 : b.passed ? 2 : b.uncertain ? 1 : 0;
    return matches.sort((a,b)=>group(a)-group(b) || a.minutes-b.minutes || a.km-b.km || b.remaining-a.remaining);
}

export {project, measure, trail};
