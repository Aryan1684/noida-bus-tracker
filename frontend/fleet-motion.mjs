// Positions use [longitude, latitude] throughout. Distances are local metres.
import { airportNetwork } from "./fleet-airport-services.mjs";
let networkPromise;
export function loadNetwork() {
    if (!networkPromise) {
        networkPromise = fetch(new URL("./assets/noida-network.json", import.meta.url), {cache:"no-cache"})
            .then((response) => {
                if (!response.ok) throw new Error("Service area unavailable");
                return response.json();
            })
            .catch(async () => {
                const response = await fetch(new URL("./assets/noida-network.json?bundled=1", import.meta.url));
                if (!response.ok) throw new Error("Service area unavailable");
                return response.json();
            })
            .then(network => {
                // An older offline catalogue may lack one of the road junctions.
                // Keep existing corridors usable when the airport overlay cannot join.
                try { return airportNetwork(network); }
                catch (error) {
                    console.warn("Airport overlay unavailable", error);
                    return network;
                }
            })
            .catch((error) => {
                networkPromise = null;
                throw error;
            });
    }
    return networkPromise;
}

export function validPosition([lon, lat]) {
    return Number.isFinite(lon) && Math.abs(lon) <= 180 &&
        Number.isFinite(lat) && Math.abs(lat) <= 90 && (lon !== 0 || lat !== 0);
}

export function eligibleBus(bus) {
    if (!bus?.bus_id || !bus.latitude || !bus.longitude) return false;
    const depot = String(bus.depot_name || "")
        .trim()
        .toUpperCase()
        .replace(/\s+/g, " ");
    const fuel = String(bus.fuel_type || "")
        .trim()
        .toUpperCase();
    return (
        ["NOIDA ELECTRIC", "GREATER NOIDA ELECTRIC"].includes(depot) &&
        ["", "ELECTRIC", "ELECTRICITY", "BEV", "EV", "BATTERY ELECTRIC"].includes(fuel) &&
        validPosition([Number(bus.longitude), Number(bus.latitude)])
    );
}

export function observation(bus, now = Date.now()) {
    let stamp = String(bus.source_timestamp || bus.timestamp || "")
        .trim()
        .replace(" ", "T");
    if (stamp && !/(Z|[+-]\d\d:?\d\d)$/i.test(stamp)) stamp += "+05:30";
    let time = Date.parse(stamp);
    // The source sometimes labels an IST clock time with a Z suffix (same rule as ingestion).
    if (/Z$/i.test(stamp) && time > now + 300000) time = Date.parse(stamp.slice(0, -1) + "+05:30");
    // GPS-only responses may carry only Unix time, in seconds or milliseconds.
    const numeric = Number(bus.gps_fix_time);
    const fix = numeric >= 1e15 ? numeric/1000 : numeric >= 1e12 ? numeric : numeric*1000;
    if (Number.isFinite(fix) && fix >= 946684800000 && fix <= now+120000) time = Math.round(fix);
    if (!Number.isFinite(time) || time > now + 300000) time = null;
    const age = bus.gps_age_seconds;
    const ageAtRead = Number(age) + Number(bus.snapshot_age_seconds || 0);
    const freshUntil =
        time === null
            ? 0
            : Math.min(
                  time + 120000,
                  age != null && age !== "" && Number.isFinite(ageAtRead)
                      ? now + (120 - ageAtRead) * 1000
                      : Infinity,
              );
    const status = String(bus.vehicle_status || "").toLowerCase();
    const speed = bus.speed == null || bus.speed === "" ? null : Number(bus.speed);
    const heading = [bus.gps_heading, bus.heading]
        .filter(value => typeof value === "number" || (typeof value === "string" && value.trim()))
        .map(Number)
        .find(value => value >= 0 && value <= 360);
    return {
        id: String(bus.bus_id).trim().toUpperCase(),
        point: [Number(bus.longitude), Number(bus.latitude)],
        time,
        freshUntil,
        speed: Number.isFinite(speed) ? speed : null,
        stale: !!(bus.data_stale || bus.snapshot_stale || bus.is_stale || status === "no_signal"),
        parked: status === "stationary" || (speed != null && speed < 2),
        heading: heading == null ? null : heading % 360,
        depot: String(bus.depot_name).trim(),
        route: bus.route_id || null,
        routePath: bus.route_path_id || null,
        routeConfidence: bus.route_confidence || null,
        destinationConfidence: bus.destination_confidence || null,
        enrichmentStatus: bus.enrichment_status || null,
        forecast: bus.forecast_3m_available === true ? bus.forecast_3m : null,
        eta: bus.eta_label || null,
        nextStop: bus.likely_next_stop || null,
    };
}

export function stateOf(fix, now = Date.now()) {
    if (fix.stale || now >= fix.freshUntil) return "Last known";
    if (fix.parked) return "Stationary";
    return fix.speed >= 2 ? "Moving" : "Fresh GPS";
}

const east = 97780,
    north = 111190;
export function distance(a, b) {
    return Math.hypot((b[0] - a[0]) * east, (b[1] - a[1]) * north);
}
export function bearing(a, b) {
    return (Math.atan2((b[0] - a[0]) * east, (b[1] - a[1]) * north) * 180) / Math.PI;
}
function mix(a, b, t) {
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}
export function shortestTurn(a, b) {
    return ((((b - a + 180) % 360) + 360) % 360) - 180;
}

// All callers reject matches beyond 22 m. Cache bounding boxes for blocks
// of immutable road segments so distant stretches cost a single comparison.
const pathBlocks = new WeakMap();
function nearest(path, point) {
    let blocks = pathBlocks.get(path);
    if (!blocks) {
        blocks = [];
        for (let start=1; start<path.length; start+=32) {
            const end = Math.min(start+32,path.length);
            let left=Infinity, right=-Infinity, bottom=Infinity, top=-Infinity;
            for (let i=start-1; i<end; i++) {
                const [x,y] = path[i];
                left=Math.min(left,x); right=Math.max(right,x);
                bottom=Math.min(bottom,y); top=Math.max(top,y);
            }
            blocks.push({start,end,left:left-23/east,right:right+23/east,bottom:bottom-23/north,top:top+23/north});
        }
        pathBlocks.set(path,blocks);
    }
    let best = {distance:Infinity};
    for (const block of blocks) {
        if (point[0]<block.left || point[0]>block.right || point[1]<block.bottom || point[1]>block.top) continue;
        for (let i=block.start; i<block.end; i++) {
            const a = path[i - 1],
                b = path[i];
            const dx = (b[0] - a[0]) * east,
                dy = (b[1] - a[1]) * north;
            const projection =
                ((point[0] - a[0]) * east * dx + (point[1] - a[1]) * north * dy) / (dx * dx + dy * dy || 1);
            const t = Math.max(0, Math.min(1, projection));
            const x=(point[0]-a[0])*east-t*dx, y=(point[1]-a[1])*north-t*dy;
            const squared=x*x+y*y;
            if (squared < best.distance*best.distance) {
                best = {distance: Math.sqrt(squared),index:i-1+t,point:mix(a,b,t),bearing:bearing(a,b)};
            }
        }
    }
    return best;
}

// Match only nearby roads with a compatible axis. At ambiguous junctions keep the observed fix.
export function matchRoad(point, paths, heading) {
    let best = null, runnerUp = null;
    for (const path of paths) {
        if (path.length < 2) continue;
        const hit = nearest(path, point);
        if (hit.distance > 22) continue;
        const turn = heading == null ? 0 : Math.abs(shortestTurn(heading,hit.bearing));
        const error = Math.min(turn,180-turn);
        if (error > 45) continue;
        const score = hit.distance + error / 6;
        const candidate = {...hit, path, score, heading: heading == null ? null : hit.bearing + (turn>90 ? 180 : 0)};
        if (!best || score < best.score) {
            if (best && distance(hit.point,best.point)>4) runnerUp=best;
            best=candidate;
        } else if (distance(hit.point,best.point)>4 && (!runnerUp || score<runnerUp.score)) runnerUp=candidate;
    }
    return best && (!runnerUp || runnerUp.score-best.score>3) ? best : null;
}

// Use a mapped road only when both real fixes agree with the same short section.
export function movementPath(start, end, route) {
    const direct = distance(start, end);
    for (const path of route?.paths || []) {
        const a = nearest(path, start),
            b = nearest(path, end);
        if (!direct || Math.max(a.distance, b.distance) > 3) continue;
        const forward = a.index <= b.index;
        const lo = forward ? a : b,
            hi = forward ? b : a;
        const mid = path.slice(Math.floor(lo.index) + 1, Math.ceil(hi.index));
        const via = [start, a.point, ...(forward ? mid : mid.reverse()), b.point, end];
        const length = via.slice(1).reduce((n, p, i) => n + distance(via[i], p), 0);
        if (length <= direct * 1.65 + 12) return via;
    }
    return null;
}

export function makeLeg(points) {
    const lengths = [0];
    for (let i = 1; i < points.length; i++) lengths.push(lengths[i - 1] + distance(points[i - 1], points[i]));
    return { points, lengths, length: lengths[lengths.length - 1] };
}
export function poseAt(leg, fraction) {
    const target = Math.min(1, Math.max(0, fraction)) * leg.length;
    const { points, lengths } = leg;
    let i = 1;
    while (i < lengths.length - 1 && (lengths[i] < target || lengths[i] === lengths[i - 1])) i++;
    return {
        point: mix(points[i - 1], points[i], (target - lengths[i - 1]) / (lengths[i] - lengths[i - 1] || 1)),
        heading: bearing(points[i - 1], points[i]),
    };
}
export function canAnimate(previous, next, now = Date.now()) {
    if (
        !previous.time ||
        !next.time ||
        stateOf(previous, previous.time) === "Last known" ||
        stateOf(next, now) === "Last known" ||
        next.parked ||
        previous.stale
    )
        return false;
    const seconds = (next.time - previous.time) / 1000;
    const metres = distance(previous.point, next.point);
    return seconds > 0 && seconds <= 120 && metres > 5 && metres / seconds <= 25;
}

// A GPS fix may lack a service number. Index the known road lines by area,
// without turning a visual match into an assigned route or a predicted fix.
const roadIndexes = new WeakMap();
export function nearbyPaths(network, point) {
    if (!network) return [];
    let grid = roadIndexes.get(network);
    const cell = value => Math.floor(value * 200);
    if (!grid) {
        grid = new Map();
        for (const route of network.routes) {
            if (route.aliasOf) continue;
            for (const path of route.paths) {
                for (let i=1;i<path.length;i++) {
                    const [x,y]=path[i-1], [u,v]=path[i];
                    for (let a=cell(Math.min(x,u)-.0003);a<=cell(Math.max(x,u)+.0003);a++) {
                        for (let b=cell(Math.min(y,v)-.0003);b<=cell(Math.max(y,v)+.0003);b++) {
                            const key=a+":"+b;
                            if (!grid.has(key)) grid.set(key,new Set());
                            grid.get(key).add(path);
                        }
                    }
                }
            }
        }
        roadIndexes.set(network,grid);
    }
    return Array.from(grid.get(cell(point[0])+":"+cell(point[1])) || []);
}

// Keep both ends fixed. Road changes are allowed at a shared junction, never
// by extending the last heading into an unobserved position.
export function travelPath(start,end,paths,heading) {
    const direct = distance(start,end);
    if (direct < 1) return null;
    const exact = movementPath(start,end,{paths});
    if (exact) return exact;
    let best=null, score=Infinity;
    for (const path of paths) {
        if (path.length<2) continue;
        const a=nearest(path,start), b=nearest(path,end);
        if (Math.max(a.distance,b.distance)>18) continue;
        const offset=a.distance+b.distance;
        if (offset>direct*.45) continue;
        const reverse=a.index>b.index;
        const exit=b.bearing+(reverse?180:0);
        if (heading!=null && Math.abs(shortestTurn(heading,exit))>65) continue;
        const mid=path.slice(Math.floor(Math.min(a.index,b.index))+1,Math.ceil(Math.max(a.index,b.index)));
        const line=[start,...(reverse?mid.reverse():mid),end];
        const length=makeLeg(line).length;
        if (length>direct*1.65+12 || length+offset>=score) continue;
        best=line;
        score=length+offset;
    }
    if (best) return best;
    // Only bridge short, direction-compatible gaps outside mapped coverage.
    if (direct<=65 && (heading==null || Math.abs(shortestTurn(bearing(start,end),heading))<=45)) {
        return [start,end];
    }
    return null;
}

export function transitionLeg(previous,next,start,end,paths,history=[],now=Date.now()) {
    if (!canAnimate(previous,next,now)) return null;
    const points=[start];
    let last=previous;
    // The API history uses seconds. Ignore old samples, outliers and duplicates.
    for (const row of Array.isArray(history) ? history.slice(-32) : []) {
        const time=Math.round(row?.time*1000);
        const point=[row?.longitude,row?.latitude];
        if (!validPosition(point) || !Number.isFinite(time) || time<=last.time || time>=next.time) continue;
        const metres=distance(last.point,point);
        if (metres<4 || metres>(time-last.time)*.025 || distance(point,next.point)>(next.time-time)*.025) continue;
        const section=travelPath(points.at(-1),point,paths,null);
        if (!section) continue;
        points.push(...section.slice(1));
        last={time,point};
    }
    const tail=distance(points.at(-1),end)<1 ? [points.at(-1),end] : travelPath(points.at(-1),end,paths,next.heading);
    if (!tail) return null;
    const leg=makeLeg(points.concat(tail.slice(1)));
    const elapsed=next.time-previous.time;
    if (leg.length<1 || leg.length>elapsed*.03+35) return null;
    // Use the measured travel interval, with short acceleration/braking ramps.
    // Cap display lag and never continue beyond the newest received fix.
    leg.duration=Math.min(30000,Math.max(1200,elapsed*.9),Math.max(1800,leg.length*450));
    return leg;
}

export function travelProgress(t,continuing=false) {
    const ramp=.1, from=continuing?0:ramp, scale=1-(from+ramp)/2;
    if (t<=0) return 0;
    if (t>=1) return 1;
    if (t<from) return t*t/(2*from*scale);
    if (t>1-ramp) return 1-(1-t)**2/(2*ramp*scale);
    return (t-from/2)/scale;
}

// A faster poll may arrive mid-turn. Finish the untravelled road vertices
// before entering the new leg, instead of cutting across to its endpoint.
export function continueLeg(active, progress, point, next) {
    if (!active || !next) return next;
    const passed = (progress || 0)*active.length;
    const first = active.lengths.findIndex(n=>n>passed);
    if (first<0) return next;
    const joined = makeLeg([point,...active.points.slice(first),...next.points.slice(1)]);
    joined.duration = Math.min(30000, next.duration + Math.max(0,1-progress)*active.duration);
    return joined;
}
