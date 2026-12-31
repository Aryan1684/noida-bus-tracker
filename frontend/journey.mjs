import { lines, project, measure, trail } from "./direct-trips.mjs?v=3";
import { makeLeg, poseAt, movementPath, matchRoad, distance } from "./fleet-motion.mjs";

import { busDirection } from "./fleet-direction.mjs?v=2";

// Completed worker rows may report a GPS match without a service assignment.
export function matchedDirection(network,bus) {
    if (!bus?.matched_route_id || bus.route_path_id || bus.enrichment_status!=="complete" ||
        !/^(medium|high)$/i.test(bus.route_match_confidence) ||
        String(bus.destination_confidence).toLowerCase()==="unknown") return null;
    for (const route of network?.routes || []) {
        const d = busDirection(network,route.id,{pathId:bus.matched_route_id,
            confidence:bus.route_match_confidence,fresh:true,moving:true});
        if (d && (!bus.route_id || bus.route_id===d.routeId)) return d;
    }
    return null;
}

const platforms = new WeakMap();
function stopsFor(network, direction) {
    const {path,routeId,index} = direction;
    if (!platforms.has(path)) {
        const line = lines(network).find(l=>l.id===routeId && l.index===index);
        if (!line || line.stops.some(s=>!s.point)) return [];
        platforms.set(path,line.stops.map(s=>({name:s.name, ...project(path,s.point)})));
    }
    return platforms.get(path);
}

// Only interpolate between observations. Never play ahead of the latest GPS fix.
export function roadLeg(start,end,direction) {
    if (!direction || direction.confidence==="low") return null;
    const paths = [direction.path];
    const a = matchRoad(start,paths), b = matchRoad(end,paths);
    if (!a || !b || b.index<=a.index) return null;
    const road = movementPath(a.point,b.point,{paths});
    if (!road) return null;
    const leg = makeLeg([start,...road,end]);
    return leg.length<=distance(start,end)*1.65+12 ? leg : null;
}
export function roadPoint(leg,t) {
    return poseAt(leg,t*t*(3-2*t)).point;
}

// Stop passage is inferred only between two nearby fixes on this trip.
// Stop at a reversal or a missing stretch rather than extrapolating backwards.
function crossings(path,history,fix,position,stops) {
    const times = new Map();
    let newer = {km:position.km,time:fix};
    for (const point of history) {
        const dt = newer.time-point.time;
        if (dt<=0) continue;
        if (dt>150 || !Number.isFinite(dt)) break;
        const older = project(path,[point.longitude,point.latitude]);
        const delta = newer.km-older.km;
        if (older.offset>.075 || delta<-.06 || delta>dt*95/3600+.05) break;
        for (const stop of stops) {
            if (older.km<=stop.km && stop.km<newer.km && !times.has(stop)) {
                times.set(stop,newer.time-dt*(newer.km-stop.km)/delta);
            }
        }
        newer = {km:older.km,time:point.time};
        if (times.size>=stops.length) break;
    }
    return times;
}

const clock = new Intl.DateTimeFormat("en-US",{
    hour:"numeric",minute:"2-digit",hour12:true,timeZone:"Asia/Kolkata"
});
export function ist(seconds) {
    return clock.format(new Date(seconds*1000));
}

export function journey(network,direction,bus) {
    if (!direction || !bus || direction.confidence==="low" || bus.is_stale ||
        bus.snapshot_stale || bus.data_stale || bus.gps_age_seconds==null ||
        !(bus.gps_age_seconds>=0 && bus.gps_age_seconds<120) ||
        !Number.isFinite(bus.latitude) || !Number.isFinite(bus.longitude)) return null;
    const stops = stopsFor(network,direction);
    if (!stops.length || stops.some((s,i)=>s.offset>.25 || s.km<stops[i-1]?.km)) return null;
    const fix = Number(bus.gps_fix_time) || bus.history_server_time-bus.gps_age_seconds;
    if (!Number.isFinite(fix)) return null;
    const history = Array.isArray(bus.speed_history) ? trail(bus) : [];
    const recent = history.filter(p=>p.time>=fix-480);
    const m = measure(direction,bus,recent);
    if (!m || m.position.offset>.075) return null;

    // Include dwell time in observed pace. A single speed reading is too noisy.
    const reliable = m.samples>=3 && m.seconds>=60 && m.distance>=.2 && m.movingAgo<=180;
    const pace = reliable ? m.distance*3600/m.seconds : 0;
    const speed = pace>=4 && pace<=75 && bus.speed_valid!==false && bus.speed>=3 &&
        bus.speed<=90 && bus.vehicle_status!=="stationary" ? .8*pace+.2*bus.speed : null;
    const times = crossings(direction.path,history,fix,m.position,stops);
    const age = Number(bus.gps_age_seconds)/60;
    const rows = stops.map(s=>{
        const km = s.km-m.position.km;
        const minutes = speed && km>.05 ? 60*km/speed : null;
        const arrival = minutes && minutes<=60 ? fix+minutes*60 : null;
        const remaining = minutes-age;
        const eta = !arrival ? "" : remaining<=1 ? "Due soon" :
            Math.max(1,Math.floor(minutes*.8-age))+"–"+Math.max(2,Math.ceil(minutes*1.25-age))+" min";
        return {name:s.name,km,eta,passed:km<-.05 ? times.get(s) : null,
            arrival:remaining>1 ? arrival : null};
    });
    const next = rows.findIndex(s=>s.km>=-.05);
    return next<0 ? null : {rows,fix,next,speed};
}

function element(tag,cls,text) {
    const el = document.createElement(tag);
    el.className = cls;
    if (text) el.textContent = text;
    return el;
}
export function preview(trip,compact=false) {
    const stop = trip.rows[trip.next];
    const strip = element("div","journey-preview");
    const count = trip.rows.length-trip.next;
    const label = compact ? "Timeline · "+count+(count===1?" stop left":" stops left") : "Next · "+stop.name;
    strip.append(element("span","",label),
        element("strong","",stop.arrival ? (compact?"Next ~":"~")+ist(stop.arrival) : stop.eta || (stop.km<=.05?"Near stop":"ETA pending")));
    return strip;
}

export function timeline(trip,direction) {
    if (!trip || trip.next<0) return null;
    const {rows,next,fix} = trip;
    const root = element("section","journey");
    const heading = element("div","journey-head","Route timeline");
    const left = rows.length-next;
    heading.append(element("span","",direction.routeId+" · "+left+(left===1?" stop":" stops")+" left"));
    root.append(heading);

    function stopRow(stop,i) {
        const row = element("li",i<next?"journey-past":i===next?"journey-next":"");
        const stamp = stop.passed || stop.arrival;
        const time = element("span","journey-time",stamp ? "~"+ist(stamp) : "—");
        const note = i<next ? (stamp?"Passed":"No GPS record") :
            stop.eta || (stop.km<=.05?"Near stop":"ETA unavailable");
        time.append(element("small","",note));
        row.append(element("span","",stop.name),time);
        return row;
    }
    const start = Math.max(0,next-2);
    if (start) {
        const earlier = element("details","journey-earlier");
        earlier.append(element("summary","", "Earlier stops ("+start+")"));
        const history = element("ol","journey-list");
        history.append(...rows.slice(0,start).map(stopRow));
        earlier.append(history);
        root.append(earlier);
    }
    const list = element("ol","journey-list");
    list.tabIndex = 0;
    list.setAttribute("aria-label","Estimated stop times in India Standard Time");
    for (let i=start;i<rows.length;i++) {
        if (i===next) {
            const km = rows[i].km;
            const gap = km<=.05 ? "Near stop" : (km<1 ? Math.round(km*1000)+" m" : km.toFixed(1)+" km")+" to next stop";
            const current = element("li","journey-now","Bus · "+ist(fix));
            current.setAttribute("aria-current","location");
            current.append(element("span","",gap));
            list.append(current);
        }
        list.append(stopRow(rows[i],i));
    }
    root.append(list,element("div","journey-note",
        "IST · Passing times estimated from GPS. Arrivals based on recent pace and road distance."));
    return root;
}
