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

// Direction here is for the timeline only. Marker movement and arrows still
// require a fresh, moving bus. Resolve missing assignments from a continuous
// GPS trail only on demand, when someone actually expands the card.
function historicalDirection(network,bus) {
    if (!network || !Array.isArray(bus.speed_history)) return null;
    const points = trail(bus);
    if (points.length<3) return null;
    const candidates = lines(network)
        .filter(l=>!bus.route_id || bus.route_id===l.id)
        .map(l=>measure(l,bus,points))
        .filter(m=>m && m.samples>=3 && m.distance>=.35 && m.position.offset<=.075)
        .sort((a,b)=>b.score-a.score);
    const [best,other] = candidates;
    if (!best || (other && best.score-other.score<=.5)) return null;
    return {...best.line,routeId:best.line.id,confidence:"medium",historical:true};
}

// Keep the two-minute dwell separate from running time. Repeated polls of
// a stopped bus reuse its departure, extending it only after the wait expires.
function travelModel(history,liveSpeed,stationary,previous,now) {
    const speeds=history.filter(p=>p.speed_valid!==false && Number.isFinite(p.speed) &&
        p.speed>=4 && p.speed<=75).slice(0,20).map(p=>p.speed).sort((a,b)=>a-b);
    const observed=speeds.length>=3 ? speeds[Math.floor(speeds.length/2)] : null;
    const pace=liveSpeed || previous?.pace || observed;
    const start=stationary ? previous?.stopStart ?? now : null;
    return {pace,stopStart:start,now,speed:pace || 18};
}

export function estimateAt(km,model,now=model.now) {
    const {stopStart,speed}=model;
    const departure=stopStart==null ? now :
        stopStart+120*(1+Math.floor(Math.max(0,now-stopStart)/120));
    const travel=Math.max(60,model.duration ?? Math.round(3600*Math.max(0,km)/speed));
    const arrival=departure+travel;
    return {arrival,eta:Math.max(1,Math.ceil((arrival-now)/60))+" min"};
}

function arrivalText(stop,compact) {
    return "~"+ist(stop.arrival)+(compact?" · "+stop.eta:"");
}
function arrivalNode(stop,compact=false) {
    const el=element(compact?"strong":"span",compact?"":"journey-time");
    const clock=document.createTextNode("");
    const minutes=element("small","");
    el.append(clock);
    if (!compact) el.append(minutes);
    el.classList.add("journey-arrival");
    el.updateArrival=()=>{
        const now=Date.now()/1000;
        const value=stop.model ? estimateAt(stop.km,stop.model,now) :
            {arrival:Math.max(stop.arrival,now+60),eta:Math.max(1,Math.ceil((stop.arrival-now)/60))+" min"};
        const label=arrivalText(value,compact);
        if (clock.data!==label) clock.data=label;
        if (!compact && minutes.textContent!==value.eta) minutes.textContent=value.eta;
    };
    el.updateArrival();
    return el;
}

if (typeof document!=="undefined") {
    const update=()=>{
        if (!document.hidden) document.querySelectorAll(".journey-arrival").forEach(el=>el.updateArrival?.());
    };
    setInterval(update,15000);
    document.addEventListener("visibilitychange",update);
}

const lastRoutes = new Map();
const lastApproaches = new Map();

// A next stop can be known before a full route assignment. Only use the
// supplied ETA for that stop, never for another branch of the corridor.
function nextEstimate(network,bus,fix,delayed,parked,now) {
    const name = bus.likely_next_stop || bus.likely_towards;
    const prior = lastApproaches.get(bus.bus_id);
    if (prior && ((prior.fix!==fix && !(parked && name && fix>prior.fix && fix-prior.fix<=150 &&
        prior.point && distance(prior.point,[bus.longitude,bus.latitude])<=50)) ||
        (bus.route_id && prior.route && prior.route!==bus.route_id) || (name && prior.name!==name) ||
        (bus.route_path_id && prior.path && bus.route_path_id!==prior.path)))
        lastApproaches.delete(bus.bus_id);
    if (!Number.isFinite(fix) || bus.gps_anomaly || bus.possible_diversion ||
        bus.gps_route_anomaly || bus.route_match_status==="off_route") return null;
    const old=lastApproaches.get(bus.bus_id);
    if (delayed || parked || !["arriving","estimated"].includes(bus.eta_status)) {
        const target=name || old?.name;
        if (!target || target===bus.stopped_at) return null;
        const point=network?.stops?.[target];
        const km=Array.isArray(point) && Number.isFinite(bus.longitude) && Number.isFinite(bus.latitude)
            ? distance(point,[bus.longitude,bus.latitude])/1000 : null;
        const model=travelModel(Array.isArray(bus.speed_history)?trail(bus):[],null,parked,old?.model,now);
        const known=Number.isFinite(bus.stop_gap_km) ? bus.stop_gap_km : km;
        const gap=known!=null && known>=0 && known<=15 ? known : old?.km;
        if (gap==null && !old?.duration) return null;
        if (gap==null) model.duration=old.duration;
        const result={name:target,fix,path:bus.route_path_id,km:gap,model,duration:model.duration,...estimateAt(gap,model)};
        rememberApproach(bus,result);
        return result;
    }
    if (!name) return null;
    if (bus.eta_status==="arriving") return {name,arrival:now+60};
    if (bus.eta_status!=="estimated" || !(bus.eta_minutes>0 && bus.eta_minutes<=120)) return null;
    const anchor = Number(bus.history_server_time) || fix+Number(bus.gps_age_seconds);
    const arrival = Number(bus.eta_arrival_time) || anchor+bus.eta_minutes*60;
    if (!(arrival>anchor && arrival<=anchor+7200)) return null;
    const result = {name,fix,path:bus.route_path_id,arrival,label:"~"+ist(arrival)};
    result.duration=arrival-anchor;
    rememberApproach(bus,result);
    return result;
}
function rememberApproach(bus,result) {
    if (bus.bus_id) {
        lastApproaches.set(bus.bus_id,{...result,route:bus.route_id,point:[bus.longitude,bus.latitude]});
        if (lastApproaches.size>512) lastApproaches.delete(lastApproaches.keys().next().value);
    }
}
export function busTimeline(network,bus,status,expanded=true,now=Date.now()/1000) {
    const fix = Number(bus.gps_fix_time) || bus.history_server_time-bus.gps_age_seconds;
    const delayed = status==="Last known" || bus.is_stale || bus.snapshot_stale ||
        bus.data_stale || bus.vehicle_status==="no_signal" || bus.gps_age_seconds==null ||
        !(bus.gps_age_seconds>=0 && Number(bus.gps_age_seconds)+Number(bus.snapshot_age_seconds||0)<120);
    const parked = status==="Stationary" || bus.vehicle_status==="stationary" || bus.movement_status==="stationary";
    const state = delayed ? "GPS delayed" : parked ? "Stationary" :
        status==="Moving" ? "" : "Last fix";
    const approach = nextEstimate(network,bus,fix,delayed,parked,now);
    const data = {...bus, is_stale:!!delayed, vehicle_status:state?"stationary":bus.vehicle_status};
    let direction = busDirection(network,bus.route_id,{pathId:bus.route_path_id,
        confidence:bus.route_confidence, fresh:true,moving:true,
        ambiguous:String(bus.destination_confidence).toLowerCase()==="unknown",
        pending:bus.enrichment_status==="pending"}) || matchedDirection(network,bus);
    const previous = lastRoutes.get(bus.bus_id);
    if (network && previous && (!direction || direction.confidence==="low")) {
        const dt = fix-previous.fix;
        if (dt>=0 && dt<=150 && (!bus.route_id || bus.route_id===previous.direction.routeId) &&
            (!bus.route_path_id || bus.route_path_id===previous.pathId) &&
            (!bus.matched_route_id || bus.matched_route_id===previous.pathId) && state &&
            distance(previous.point,[bus.longitude,bus.latitude])<=50) {
            direction = {...previous.direction,historical:true};
        } else lastRoutes.delete(bus.bus_id);
    }
    if ((!direction || direction.confidence==="low") && expanded &&
        Number.isFinite(bus.latitude) && Number.isFinite(bus.longitude)) {
        direction = historicalDirection(network,bus);
    }
    const trip = journey(network,direction,data,expanded);
    if (trip) {
        const same=previous && previous.direction.path===direction.path &&
            fix>=previous.fix && fix-previous.fix<=150 &&
            distance(previous.point,[bus.longitude,bus.latitude])<=50;
        const model=travelModel(Array.isArray(bus.speed_history)?trail(bus):[],
            trip.speed,parked,same?previous.model:null,now);
        const next=trip.rows[trip.next];
        if (!state && approach?.name===next.name && approach.arrival && !next.arrival)
            next.arrival=approach.arrival;
        for (const row of trip.rows.slice(trip.next)) {
            if (state || !row.arrival) Object.assign(row,{model},estimateAt(row.km,model));
        }
        if (bus.bus_id) {
            lastRoutes.set(bus.bus_id,{direction,fix,model,pathId:bus.route_path_id||bus.matched_route_id||direction.historical && previous?.pathId,point:[bus.longitude,bus.latitude]});
            if (lastRoutes.size>512) lastRoutes.delete(lastRoutes.keys().next().value);
        }
        return {...trip,direction,state};
    }
    // With no reliable direction, show real observations instead of guessing stops.
    const points = expanded && Array.isArray(bus.speed_history) ? trail(bus) : [];
    return {fix,state,approach,next:-1,rows:[],points,place:bus.nearby_place || bus.location_label};
}

export function journey(network,direction,bus,includePast=true) {
    if (!direction || !bus || direction.confidence==="low" ||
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
    const fresh = !bus.is_stale && !bus.snapshot_stale && !bus.data_stale &&
        bus.vehicle_status!=="no_signal" && bus.gps_age_seconds!=null &&
        bus.gps_age_seconds>=0 && bus.gps_age_seconds<120;
    // Prefer the last eight minutes. With sparse recent fixes, use the
    // continuous history only when it still shows recent forward progress.
    const longer = fresh && !reliable && history.length>recent.length ? measure(direction,bus,history) : null;
    const observed = longer && longer.samples>=3 && longer.seconds>=60 &&
        longer.distance>=.2 && longer.movingAgo<=180 ? longer.distance*3600/longer.seconds : pace;
    const valid = fresh && observed>=4 && observed<=85 && bus.vehicle_status!=="stationary" &&
        !bus.gps_anomaly && !bus.possible_diversion && !bus.gps_route_anomaly;
    const speed = !valid ? null : bus.speed_valid!==false && bus.speed>=3 && bus.speed<=90
        ? .8*observed+.2*bus.speed : bus.speed==null || bus.speed_valid===false ? observed : null;
    const times = includePast ? crossings(direction.path,history,fix,m.position,stops) : new Map();
    const age = Number(bus.gps_age_seconds)/60;
    const rows = stops.map(s=>{
        const km = s.km-m.position.km;
        const minutes = speed && km>.05 ? 60*km/speed : null;
        const arrival = minutes && minutes<=60 ? fix+minutes*60 : null;
        const remaining = minutes-age;
        const eta = !arrival ? "" : remaining<=1 ? "Due soon" :
            Math.max(1,Math.floor(minutes*.8-age))+"–"+Math.max(2,Math.ceil(minutes*1.25-age))+" min";
        return {name:s.name,km,eta,passed:km<-.05 ? times.get(s) : null,
            arrival:remaining>0 ? arrival : null};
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
    if (trip.next<0) {
        const strip = element("div","journey-preview");
        const a = trip.approach;
        strip.append(element("span","",a ? "Next · "+a.name : "Trip timeline"),
            a?.arrival ? arrivalNode(a,true) : element("strong","",a?.label || trip.state || "GPS history"));
        return strip;
    }
    const stop = trip.rows[trip.next];
    const strip = element("div","journey-preview");
    const count = trip.rows.length-trip.next;
    const label = compact ? "Timeline · "+count+(count===1?" stop left":" stops left") : "Next · "+stop.name;
    strip.append(element("span","",label),
        arrivalNode(stop,true));
    return strip;
}

export function timeline(trip,direction) {
    if (!trip) return null;
    if (trip.next<0) {
        const root = element("section","journey");
        root.append(element("div","journey-head","GPS timeline"));
        const list = element("ol","journey-list");
        for (const p of trip.points.slice(0,5).reverse()) {
            const row = element("li","journey-past",ist(p.time));
            row.append(element("span","",Number.isFinite(p.speed)?Math.round(p.speed)+" km/h":"GPS fix"));
            list.append(row);
        }
        const current = element("li","journey-now",Number.isFinite(trip.fix)?"Last fix · "+ist(trip.fix):"Waiting for GPS");
        current.append(element("span","",trip.state || trip.place || "Last known position"));
        list.append(current);
        const a = trip.approach;
        if (a) {
            const next = element("li","journey-next",a.name);
            next.append(a.arrival ? arrivalNode(a) : element("span","journey-time",a.label));
            list.append(next);
        }
        root.append(list,element("div","journey-note",a ? "IST · Next stop only. Full route unconfirmed." :
            "IST · Route unconfirmed. Stop times will appear when the direction is clear."));
        return root;
    }
    const {rows,next,fix} = trip;
    const root = element("section","journey");
    const heading = element("div","journey-head","Route timeline");
    const left = rows.length-next;
    heading.append(element("span","",direction.routeId+" · "+left+(left===1?" stop":" stops")+" left"));
    root.append(heading);

    function stopRow(stop,i) {
        const row = element("li",i<next?"journey-past":i===next?"journey-next":"");
        if (i>=next) {
            row.append(element("span","",stop.name),arrivalNode(stop));
            return row;
        }
        const stamp = stop.passed;
        const time = element("span","journey-time",stamp ? "~"+ist(stamp) : "");
        const note = stamp?"Passed":"No GPS record";
        if (note) time.append(element("small","",note));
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
            const current = element("li","journey-now",(trip.state==="GPS delayed"?"Last fix":"Bus")+" · "+ist(fix));
            current.setAttribute("aria-current","location");
            current.append(element("span","",trip.state || gap));
            list.append(current);
        }
        list.append(stopRow(rows[i],i));
    }
    root.append(list,element("div","journey-note",
        (direction.historical?"Direction estimated from GPS history. ":"") +
        (trip.state?"IST · Estimated arrivals from the last recorded position.":"IST · Passing times estimated from GPS. Arrivals based on recent pace and road distance.")));
    return root;
}
