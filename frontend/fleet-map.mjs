import { busTimeline, preview, timeline } from "./journey.mjs";
import {
    loadNetwork,
    eligibleBus,
    validPosition,
    observation,
    stateOf,
    movementPath,
    matchRoad,
    bearing,
    makeLeg,
    poseAt,
    shortestTurn,
    canAnimate,
} from "./fleet-motion.mjs";
import { createView, routeColors, visibleStopEntries } from "./fleet-view.mjs?v=16";
import { busDirection, directionOption } from "./fleet-direction.mjs?v=2";
import { mappedRoutes, mappedRoute } from "./fleet-catalogue.mjs";
import "./traffic-polling.js?v=6";
const fleetPolling = globalThis.NoidaTrafficPolling.createPollPolicy(5000);
let pollTimer;
function scheduleFleetPoll() {
    clearTimeout(pollTimer);
    if (!document.hidden) pollTimer = setTimeout(() => refresh(), fleetPolling.delay());
}

const $ = (id) => document.getElementById(id);
const fleet = new Map();
const toggles = { routes: true, stops: true, buses: true };
const reduced = matchMedia("(prefers-reduced-motion: reduce)");
const query = new URLSearchParams(location.search);
let network,
    view,
    selection,
    routeDirectionIndex = null,
    following = false,
    tab = query.get("tab") === "routes" ? "Routes" : "Buses",
    lastRead = 0;
let fleetFailure = null;
let feedState = "connecting",
    pending = false,
    frame = 0,
    locationPin,
    noticeTimer;
let sharedBus = query.get("bus")?.trim().toUpperCase();

function node(tag, cls, value) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (value != null) n.textContent = value;
    return n;
}
function icon(id) {
    const ns = "http://www.w3.org/2000/svg",
        svg = document.createElementNS(ns, "svg"),
        use = document.createElementNS(ns, "use");
    use.setAttribute("href", "#i-" + id);
    svg.setAttribute("aria-hidden", "true");
    svg.append(use);
    return svg;
}
function notice(text) {
    clearTimeout(noticeTimer);
    $("mapNotice").textContent = text;
    $("mapNotice").hidden = false;
    noticeTimer = setTimeout(() => {
        $("mapNotice").hidden = true;
    }, 6500);
}
function expand(open) {
    document.querySelector(".explorer").classList.toggle("open", open);
    $("sheetToggle").setAttribute("aria-expanded", String(open));
    $("sheetToggle").textContent = open ? "Collapse ▾" : "Explore ▴";
}
function routeFor(fix) {
    return reportedRoute({ bus_id: fix.id, route_id: fix.route, route_path_id: fix.routePath });
}
function visualState(entry) {
    return feedState === "offline" ? "Last known" : stateOf(entry.fix);
}
function place(entry, point, heading) {
    entry.point = point;
    if (Number.isFinite(heading)) entry.angle += shortestTurn(entry.angle, heading);
    entry.marker?.move(point,entry.angle);
    if (following && selection?.kind === "bus" && selection.id === entry.fix.id) view?.track(point);
}
function roadPosition(fix, heading) {
    const streets = view?.nearbyRoads?.(fix.point) || [];
    const route = mappedRoute(network,routeFor(fix));
    const paths = streets.length ? streets : route?.previewOnly ? [] : route?.paths || [];
    return matchRoad(fix.point,paths,heading);
}
function settle(entry) {
    entry.leg = null;
    place(entry, entry.road?.point ?? entry.fix.point, entry.road?.heading ?? entry.direction ?? entry.angle);
}
function styleVehicle(entry) {
    if (!entry.el) return;
    const status = visualState(entry);
    entry.el.classList.toggle("has-direction",status==="Moving" && Number.isFinite(entry.direction));
    entry.el.classList.toggle("stationary", status === "Stationary");
    entry.el.classList.toggle("stale", status === "Last known");
    entry.el.classList.toggle("selected", selection?.kind === "bus" && selection.id === entry.fix.id);
    entry.el.setAttribute("aria-label", entry.fix.id + " · " + status);
    entry.el.title = entry.el.getAttribute("aria-label");
    entry.el.hidden = !toggles.buses;
}
function attach(entry) {
    if (!view || entry.marker) return;
    const el = node("button", "vehicle");
    el.type = "button";
    const coach = document.createElementNS("http://www.w3.org/2000/svg","svg");
    coach.classList.add("coach");
    coach.setAttribute("viewBox","0 0 128 128");
    coach.setAttribute("aria-hidden","true");
    el.append(coach);
    el.addEventListener("click", (e) => {
        e.stopPropagation();
        select("bus", entry.fix.id);
    });
    entry.el = el;
    entry.marker = view.marker(el, entry.point, true);
    styleVehicle(entry);
    place(entry, entry.point, entry.angle);
}
function animate(now) {
    frame = 0;
    let more = false;
    for (const entry of fleet.values()) {
        if (!entry.leg) continue;
        const t = (now - entry.start) / entry.duration;
        if (t >= 1 || reduced.matches || document.hidden || visualState(entry) === "Last known") {
            settle(entry);
            continue;
        }
        // Ease into and out of each observed leg without overshooting its last GPS fix.
        const eased = t * t * (3 - 2 * t);
        const pose = poseAt(entry.leg, eased);
        // Give the coach a short steering transition around bends and across north.
        const turn = shortestTurn(entry.angle, pose.heading);
        const dt = Math.max(0, now - entry.lastFrame);
        place(entry, pose.point, entry.angle + turn * (1 - Math.exp(-dt / 170)));
        entry.lastFrame = now;
        more = true;
    }
    if (more) frame = requestAnimationFrame(animate);
}
function accept(fix) {
    let e = fleet.get(fix.id);
    if (!e) {
        const road=roadPosition(fix,fix.heading);
        e = { fix, road, direction:fix.heading, point:road?.point ?? fix.point, angle:road?.heading ?? fix.heading ?? -55 };
        fleet.set(fix.id, e);
        attach(e);
        return;
    }
    const previous = e.fix;
    if (previous.time && (!fix.time || fix.time < previous.time)) return;
    const duplicate = previous.time !== null && fix.time === previous.time;
    if (duplicate) {
        e.fix = { ...fix, point: previous.point, heading: fix.heading ?? previous.heading };
        if (fix.heading != null && fix.heading !== e.direction) {
            e.direction = fix.heading;
            e.road = roadPosition(e.fix, e.direction);
            if (!e.leg) settle(e);
        }
        if (stateOf(e.fix) === "Last known" || fix.parked) settle(e);
        styleVehicle(e);
        return;
    }
    e.fix = fix;
    if (previous.time != null && fix.time != null && fix.time > previous.time && visualState(e) !== "Last known" && e.el && !reduced.matches && !document.hidden) {
        e.el.animate?.([{filter:"brightness(1)"},{filter:"brightness(1.5)"},{filter:"brightness(1)"}],{duration:450});
    }
    const movingFixes = canAnimate(previous,fix);
    e.direction = fix.heading ?? (movingFixes ? bearing(previous.point,fix.point) : null);
    e.road = roadPosition(fix,e.direction);
    const path = view && !reduced.matches && !document.hidden && movingFixes && e.road
        ? movementPath(e.point,e.road.point,{paths:[e.road.path]}) : null;
    if (path) {
        e.leg = makeLeg(path);
        e.start = e.lastFrame = performance.now();
        e.duration = Math.min(30000, Math.max(1200, fix.time - previous.time));
    } else settle(e);
    styleVehicle(e);
}
function ageText(time) {
    if (!time) return "GPS time unavailable";
    const s = Math.max(0, Math.floor((Date.now() - time) / 1000));
    if (s < 60) return s + " sec ago";
    if (s < 3600) return Math.floor(s / 60) + " min ago";
    if (s < 86400) return Math.floor(s / 3600) + " hr ago";
    return Math.floor(s / 86400) + " days ago";
}
function sourceStatus() {
    const status = { connecting: "Connecting to GPS…", offline: "Live tracking interrupted", online: "Fleet checked" };
    const checked = lastRead
        ? new Date(lastRead).toLocaleTimeString("en-IN", {
              hour: "2-digit",
              minute: "2-digit",
              timeZone: "Asia/Kolkata",
          }) + " IST"
        : "";
    $("feed").textContent = status[feedState] + (checked ? " · Last checked " + checked : "");
    const detail = $("feedDetail");
    detail.hidden = !fleetFailure;
    detail.textContent = fleetFailure?.message || "";
    document.querySelector(".source-dot").dataset.state = feedState;
}
function heading(title, count) {
    const h = node("h2", "list-heading", title);
    if (count != null) h.append(node("span", "", count));
    return h;
}
function row(kind, id, title, sub, tag) {
    const b = node("button", "row");
    b.type = "button";
    b.dataset.item = kind + "-" + id;
    const badge = node("span", kind === "bus" ? "bus-badge" : "badge");
    if (kind === "route") {
        badge.textContent = id;
        badge.style.setProperty("--route", network?.routes.find(r=>r.id===id)?.color || routeColors[id]);
    } else {
        badge.append(icon(kind === "stop" ? "stop" : "bus"));
        if (tag === "Last known") badge.classList.add("old");
    }
    const txt = node("span", "text");
    txt.append(node("strong", "", title), node("small", "", sub));
    b.append(badge, txt, icon("arrow"));
    b.onclick = () => select(kind, id);
    return b;
}
function routeRow(r) {
    return row("route", r.aliasOf || r.id, r.name, r.previewOnly ? "Unverified road preview" : r.stops.length + " listed locations");
}
function empty(title, desc) {
    const box = node("div", "empty");
    box.append(node("strong", "", title), node("p", "hint", desc));
    return box;
}
function renderResults() {
    const results = $("results"),
        q = $("query").value.trim().toLowerCase();
    const match = (...parts) =>
        parts.some((value) =>
            String(value ?? "")
                .toLowerCase()
                .includes(q),
        );
    const all = [...fleet.values()].sort(
        (a, b) =>
            Number(visualState(a) === "Last known") - Number(visualState(b) === "Last known") ||
            a.fix.id.localeCompare(b.fix.id),
    );
    const buses = all.filter((e) => match(e.fix.id, routeFor(e.fix), visualState(e)));
    const routes = mappedRoutes(network).filter((r) => match(r.name, r.id, r.note, ...r.stops, ...(r.landmarks || [])));
    const stops = visibleStopEntries(network).map(([name])=>name)
        .filter((n) => match(n))
        .sort();
    const nodes = [];
    if (q || tab === "Buses") {
        nodes.push(heading("Electric buses", buses.length));
        for (const e of buses) {
            const status = visualState(e),
                route = routeFor(e.fix);
            nodes.push(
                row(
                    "bus",
                    e.fix.id,
                    e.fix.id,
                    [route, status, ageText(e.fix.time)].filter(Boolean).join(" · "),
                    status,
                ),
            );
        }
        if (!q && !buses.length) {
            if (feedState === "offline")
                nodes.push(
                    empty(
                        "Live tracking unavailable",
                        "You can still explore the mapped routes and stops. See the service status for the reason.",
                    ),
                );
            else if (feedState === "connecting")
                nodes.push(empty("Checking the fleet…", "Looking for electric buses across both cities."));
            else
                nodes.push(
                    empty(
                        "No electric buses reported",
                        "The latest feed has no buses from either electric depot. The map refreshes automatically.",
                    ),
                );
        }
    }
    if (q || tab === "Routes" || (tab === "Buses" && buses.length < 6)) {
        nodes.push(heading("Network routes", routes.length), ...routes.map(routeRow));
    }
    if (q || tab === "Stops") {
        nodes.push(heading("Mapped stops", stops.length));
        nodes.push(
            ...stops.map((name) =>
                row(
                    "stop",
                    name,
                    name,
                    network.routes
                        .filter((r) => (r.stops.includes(name) || r.directions?.some(d=>d.stops.includes(name))))
                        .map((r) => r.id)
                        .join(" · "),
                ),
            ),
        );
    }
    if (q && !buses.length && !routes.length && !stops.length)
        nodes.splice(0, nodes.length, empty("No matches", "Try a bus number, route code or stop name."));
    results.replaceChildren(...nodes);
}
function selectedDirection() {
    if (!network || !selection) return null;
    if(selection.kind==="route")return directionOption(network,selection.id,routeDirectionIndex);
    const e=selection.kind==="bus"?fleet.get(selection.id):null;
    if(!e)return null;
    return busDirection(network,routeFor(e.fix),{pathId:e.fix.routePath,confidence:e.fix.routeConfidence,fresh:visualState(e)!=="Last known",moving:visualState(e)==="Moving",ambiguous:String(e.fix.destinationConfidence).toLowerCase()==="unknown",pending:e.fix.enrichmentStatus==="pending"});
}
function layers() {
    const route = selection?.kind === "route" ? network?.routes.find(r=>r.id===selection.id) : null;
    const assigned=selection?.kind==="bus" && fleet.has(selection.id) ? mappedRoute(network,routeFor(fleet.get(selection.id).fix)) : null;
    const busRoute=assigned?.previewOnly ? null : assigned?.id;
    view?.layers(toggles, route?.aliasOf || route?.id || busRoute || null, selectedDirection());
    for (const e of fleet.values()) styleVehicle(e);
}
function clearSelection() {
    selection = null;
    routeDirectionIndex=null;
    following = false;
    $("detail").hidden = true;
    $("results").hidden = false;
    layers();
    renderResults();
}
function renderDetail() {
    if (!selection) return;
    const { kind, id } = selection,
        detail = $("detail");
    const back = node("button", "back", "← Back to results");
    back.dataset.item = "detail-back";
    back.onclick = clearSelection;
    const nodes = [back];
    if (kind === "bus") {
        const e = fleet.get(id);
        if (!e) {
            clearSelection();
            notice("That bus has left the current fleet snapshot.");
            return;
        }
        const route = routeFor(e.fix),
            status = visualState(e);
        nodes.push(
            node("p", "kicker", "Electric bus"),
            node("h2", "detail-title", id),
            node(
                "p",
                "detail-body gps",
                [
                    status,
                    ageText(e.fix.time),
                    status !== "Last known" && e.fix.speed != null ? Math.round(e.fix.speed) + " km/h" : "",
                ]
                    .filter(Boolean)
                    .join(" · "),
            ),
            node("p", "detail-body", "Depot · " + e.fix.depot),
        );
        const direction=selectedDirection();
        const trip = busTimeline(network,e.fix.bus,status);
        {
            const drawer = node("details","fleet-journey");
            drawer.dataset.bus = id;
            drawer.dataset.state = status;
            const summary = node("summary");
            summary.append(preview(trip));
            drawer.append(summary,timeline(trip,trip.direction));
            const previous = detail.querySelector(".fleet-journey");
            drawer.open = previous?.dataset.bus===id && previous.open;
            const earlier = drawer.querySelector(".journey-earlier");
            if (earlier && drawer.open) earlier.open = !!previous.querySelector(".journey-earlier")?.open;
            nodes.push(drawer);
        }
        if(route && (direction || !trip.direction))nodes.push(node("p","detail-body",direction?"Estimated direction · "+direction.label+" · "+direction.confidence+" confidence"+(direction.status?" · "+direction.status:""):"Direction unconfirmed · corridor only; no directional arrows."));
        if (e.fix.enrichmentStatus === "pending") nodes.push(node("p", "detail-body", "Route and ML estimates updating…"));
        if (!trip.direction && status==="Moving" && e.fix.nextStop) nodes.push(node("p", "detail-body", "Likely next stop · " + e.fix.nextStop));
        if (!trip.state && !trip.direction && !trip.approach && e.fix.eta && !/unavailable/i.test(e.fix.eta)) nodes.push(node("p", "detail-body", e.fix.eta));
        if (status !== "Last known" && e.fix.forecast && Number.isFinite(e.fix.forecast.latitude) && Number.isFinite(e.fix.forecast.longitude)) nodes.push(node("p", "detail-body", "Estimated 3-min position · " + e.fix.forecast.latitude.toFixed(5) + ", " + e.fix.forecast.longitude.toFixed(5)));
        if (view && status !== "Last known") {
            const follow = node("button", "follow", following ? "Stop following" : "Follow bus");
            follow.setAttribute("aria-pressed", String(following));
            follow.dataset.item = "follow";
            follow.onclick = () => {
                following = !following;
                if (following) view.focus(e.point, view.streetZoom);
                renderDetail();
            };
            nodes.push(follow);
        } else following = false;
        if (route) {
            const r = network.routes.find((r) => r.id === route);
            if (r) nodes.push(heading("Assigned route"), routeRow(r));
        }
    } else if (kind === "route") {
        const r = network.routes.find((r) => r.id === id);
        if (selection.cityReturn) {
            back.textContent="← G-R17 / N-R9 departures";
            back.onclick=()=>select("route","G-R17");
            nodes.push(node("p","kicker","N-R9 · 19:30 IST"),
                node("h2","detail-title","Noida International Airport → City Centre"),
                node("p","detail-body","Scheduled return via the approximate N-R8 corridor. Confirm the intermediate stops before boarding."));
        } else nodes.push(
            node("p", "kicker", "Route " + id),
            node("h2", "detail-title", r.name),
            node(
                "p",
                "detail-body",
                r.note || "Road lines are approximate. Select a pinned stop to see it on the map.",
            ),
        );
        if (r.departures) {
            nodes.push(heading("Scheduled departures · IST"));
            for (const [label,times] of Object.entries(r.departures)) {
                const line=node("p","detail-body");
                line.append(node("strong","",label),node("br"),times.join(" · "));
                nodes.push(line);
            }
            nodes.push(node("p","detail-body","UPSRTC timetable · 21 Nov 2026. Times may change."));
        }
        if (r.id==="G-R17") {
            const controls=node("div","route-direction-controls");
            const city=node("button","","N-R9 · 19:30 → City Centre ↗");
            city.type="button";
            city.onclick=()=>select("route","N-R8",{directionIndex:1,cityReturn:true});
            controls.append(city);
            nodes.push(controls);
        }
        const directions = Array.isArray(r.directions) && r.directions.length
            ? r.directions : [{stops:r.stops}];
        if(!selection.cityReturn && r.paths.length===directions.length && r.paths.length>1){
            const controls=node("div","route-direction-controls");
            const both=node("button","","Both directions");both.type="button";both.dataset.item="direction-both";both.setAttribute("aria-pressed",String(routeDirectionIndex===null));
            both.onclick=()=>{routeDirectionIndex=null;layers();renderDetail();};controls.append(both);
            directions.forEach((d,i)=>{const button=node("button","",d.label||"Direction "+(i+1));button.type="button";button.dataset.item="direction-"+i;button.setAttribute("aria-pressed",String(routeDirectionIndex===i));button.onclick=()=>{routeDirectionIndex=i;layers();renderDetail();const selected=selectedDirection();if(selected)view?.fit(selected.path);};controls.append(button);});
            nodes.push(controls,node("p","detail-body","Arrows show the mapped route direction, not live bus movement."));
        }
        directions.forEach((direction,index) => {
            if(routeDirectionIndex!==null && index!==routeDirectionIndex)return;
            if (direction.label) nodes.push(heading(direction.label));
            if (direction.status) nodes.push(node("p","detail-body",direction.status));
            const list = node("ol", "stop-list");
            direction.stops.forEach(name => {
                const li = node("li");
                if (visibleStopEntries(network).some(([key])=>key===name)) {
                    const button = node("button", "", name);
                    button.onclick = () => select("stop", name);
                    li.append(button);
                } else li.textContent = name;
                list.append(li);
            });
            nodes.push(list);
        });
        if (r.landmarks?.length) {
            nodes.push(heading("Landmarks along the route"),
                node("p", "detail-body", r.landmarks.join(" · ")));
        }
    } else {
        nodes.push(
            node("p", "kicker", network.stopGroups?.[id] ? "Road reference" : "Mapped stop"),
            node("h2", "detail-title", id),
            ...(network.stopGroups?.[id]?.note ? [node("p","detail-body",network.stopGroups[id].note)] : []),
            heading("Routes at this stop"),
            ...network.routes.filter((r) => r.paths.length && (r.stops.includes(id) || r.directions?.some(d=>d.stops.includes(id)))).map(routeRow),
        );
    }
    const focus = document.activeElement?.dataset.item;
    detail.replaceChildren(...nodes);
    detail.hidden = false;
    $("results").hidden = true;
    if (focus)
        Array.from(detail.querySelectorAll("[data-item]"))
            .find((b) => b.dataset.item === focus)
            ?.focus({ preventScroll: true });
}
function select(kind, id, {directionIndex=null, cityReturn=false}={}) {
    selection = { kind, id, cityReturn };
    routeDirectionIndex=directionIndex;
    following = false;
    expand(true);
    layers();
    renderDetail();
    if (kind === "bus") {
        const e = fleet.get(id);
        if (!e) return;
        view?.focus(e.point, view.streetZoom);
        window.noidaBusAnalytics?.track("bus_selected", { bus_id: id });
    } else if (kind === "route") {
        const r = network.routes.find((r) => r.id === id);
        const points = selectedDirection()?.path ?? [...r.paths.flat(), ...r.stops.map(name => network.stops[name]).filter(Boolean)];
        if (points.length) view?.fit(points);
    } else view?.focus(network.stops[id], 16);
    $("detail").querySelector(".back")?.focus({ preventScroll: true });
}
async function readFleet(path) {
    const response = await (window.NoidaApiConfig?.fetchFleet || fetch)(TRACKER_API + path, {
        cache: "no-store",
        signal: AbortSignal.timeout(19000),
    });
    if (!response.ok) {
        const body = await response.json().catch(() => null);
        if (body?.maintenance === true) return body;
        fleetPolling.observe(response);
        throw NoidaTrafficPolling.responseError(response.status, body);
    }
    const body = await response.json();
    if (body?.maintenance === true) return body;
    if (!Array.isArray(body?.buses)) throw NoidaTrafficPolling.trackerError("invalid_response");
    fleetPolling.observe(response);
    return body;
}

let enrichmentTimer = null;
let enrichmentAttempts = 0;
async function refresh(enrichmentOnly = false) {
    if (pending || document.hidden) return;
    if (fleetPolling.remaining()) { scheduleFleetPoll(); return; }
    clearTimeout(pollTimer);
    pending = true;
    document.querySelector('.source').dataset.loading = 'true';
    clearTimeout(enrichmentTimer);
    if (enrichmentOnly !== true) enrichmentAttempts = 0;
    $("refreshBtn").disabled = true;
    try {
        try { network = await loadNetwork(); }
        catch (_) { throw NoidaTrafficPolling.trackerError("network_map"); }
        const body = await readFleet("/api/buses");
        if (body?.maintenance === true) {
            location.replace("./maintenance.html");
            return;
        }
        feedState = "online";
        fleetFailure = null;
        lastRead = Date.now();
        const seen = new Set();
        for (const raw of body.buses) {
            if (!eligibleBus(raw) || !NoidaTrafficPolling.busVisible(raw)) continue;
            const fix = observation(raw);
            fix.bus = raw;
            fix.visibleUntil = NoidaTrafficPolling.busVisibilityDeadline(raw);
            seen.add(fix.id);
            accept(fix);
        }
        for (const [id, e] of fleet)
            if (!seen.has(id)) {
                e.marker?.remove();
                fleet.delete(id);
            }
        // Regular synchronized cycles also fetch enrichment; avoid extra requests.
        fitOnFirstLoad();
        if (!frame) frame = requestAnimationFrame(animate);
        if (sharedBus && fleet.has(sharedBus)) {
            select("bus", sharedBus);
            sharedBus = null;
        }
    } catch (error) {
        if (!fleetPolling.remaining()) fleetPolling.fail();
        feedState = "offline";
        pruneExpiredFleet();
        fleetFailure = NoidaTrafficPolling.describeFailure(error, {online: navigator.onLine, retained: fleet.size > 0, retryMs: fleetPolling.remaining()});
        for (const e of fleet.values()) {
            settle(e);
            styleVehicle(e);
        }
    } finally {
        pending = false;
        document.querySelector('.source').dataset.loading = 'false';
        $("refreshBtn").disabled = false;
        sourceStatus();
        layers();
        if (selection) renderDetail();
        else renderResults();
        scheduleFleetPoll();
    }
}
function fitFleet() {
    const points = [...fleet.values()].map(entry => entry.point);
    view?.fit(points.length ? points : undefined);
}

let initialFitPending = true;
function fitOnFirstLoad() {
    if (!initialFitPending || !view || !fleet.size) return;
    initialFitPending = false;
    if (!selection && !sharedBus && !query.has("lat")) fitFleet();
}
let locating = false;
function locate() {
    if (locating) return;
    if (!navigator.geolocation) {
        notice("Location is unavailable on this device.");
        return;
    }
    const button = $("mapLocateBtn");
    locating = true;
    button.disabled = true;
    button.setAttribute("aria-busy", "true");
    notice("Finding your location…");
    clearTimeout(noticeTimer);
    const finish = () => {
        locating = false;
        button.disabled = false;
        button.removeAttribute("aria-busy");
    };
    try {
        navigator.geolocation.getCurrentPosition(
            (pos) => {
                finish();
                const point = [pos.coords.longitude, pos.coords.latitude];
                following = false;
                locationPin?.remove();
                locationPin = view.marker(node("span", "user-pin"), point);
                view.focus(point, 15);
                notice("Showing your location · accuracy approximately " + Math.round(pos.coords.accuracy) + " m.");
                window.setTimeout(() => window.noidaBusAnalytics?.shareDemandFromFix(pos.coords.latitude, pos.coords.longitude), 0);
            },
            (error) => {
                finish();
                notice(error.code === 1 ? "Location permission denied. Enable it or search for a stop." : "Location unavailable. Try again or search for a stop.");
            },
            { timeout: 10000 },
        );
    } catch (_) {
        finish();
        notice("Location unavailable. Search for a stop instead.");
    }
}
function pruneExpiredFleet() {
    let changed = false;
    for (const [id, entry] of fleet) {
        if (Date.now() >= (entry.fix.visibleUntil ?? Infinity)) {
            entry.marker?.remove();
            fleet.delete(id);
            changed = true;
        }
    }
    if (changed) {
        sourceStatus();
        if (selection) renderDetail(); else renderResults();
    }
}

async function init() {
    if (!(await trackerReady)) return;
    try {
        if (localStorage.getItem("noidaFleetWarningAcknowledged") !== "true") {
            $("routeWarning").showModal();
        }
    } catch (_) {
        $("routeWarning").showModal();
    }
    $("routeWarning")?.addEventListener("close", () => {
        try {
            if ($("fleetWarningDontShow")?.checked) {
                localStorage.setItem("noidaFleetWarningAcknowledged", "true");
            }
        } catch (_) {}
    });
    $("sheetToggle").onclick = () => expand(!document.querySelector(".explorer").classList.contains("open"));
    document.querySelectorAll("[data-tab]").forEach(
        (button) =>
            (button.onclick = () => {
                tab = button.dataset.tab;
                $("query").value = "";
                document
                    .querySelectorAll("[data-tab]")
                    .forEach((b) => b.setAttribute("aria-pressed", String(b === button)));
                clearSelection();
            }),
    );
    $("query").oninput = () => {
        clearSelection();
    };
    $("refreshBtn").onclick = async () => {
        if (pending) return;
        if (fleetPolling.remaining()) { notice("Refresh is temporarily limited. The tracker will retry automatically."); return; }
        notice("Refreshing fleet GPS…");
        const previousRead = lastRead;
        await refresh();
        if (lastRead !== previousRead && feedState === "online") notice("Fleet GPS refreshed · " + fleet.size + " buses.");
        else if (feedState === "offline") notice("Refresh failed. Showing available last known positions.");
    };
    $("layersButton").onclick = () => {
        const hidden = !$("layers").hidden;
        $("layers").hidden = hidden;
        $("layersButton").setAttribute("aria-expanded", String(!hidden));
    };
    $("layers").onchange = (e) => {
        toggles[e.target.value] = e.target.checked;
        layers();
    };
    document.addEventListener("keydown", (e) => {
        if (e.key !== "Escape") return;
        if (!$("layers").hidden) {
            $("layersButton").click();
            $("layersButton").focus();
        } else if (selection) clearSelection();
        else expand(false);
    });
    $("fit").onclick = () => {
        clearSelection();
        fitFleet();
    };
    $("zoomIn").onclick = () => view?.zoom(1);
    $("zoomOut").onclick = () => view?.zoom(-1);
    $("pitch").onclick = () => {
        const on = $("pitch").getAttribute("aria-pressed") !== "true";
        $("pitch").setAttribute("aria-pressed", String(on));
        view?.pitch(on);
    };
    $("mapLocateBtn").onclick = () => {
        if (view) locate();
    };
    document.querySelectorAll("[data-tab]").forEach(b=>b.setAttribute("aria-pressed", String(b.dataset.tab===tab)));
    if(tab==="Routes") expand(true);
    renderResults();
    try {
        network = await loadNetwork();
        renderResults();
        createView(network, select, () => {
            if (following) {
                following = false;
                renderDetail();
            }
        })
            .then((v) => {
                view = v;
                fitOnFirstLoad();
                for (const e of fleet.values()) attach(e);
                view.onStreetViewChange?.(() => {
                    for (const entry of fleet.values()) {
                        if (entry.leg) continue;
                        entry.road = roadPosition(entry.fix, entry.direction);
                        const point = entry.road?.point ?? entry.fix.point;
                        entry.point = point;
                        entry.angle = entry.road?.heading ?? entry.direction ?? entry.angle;
                        entry.marker?.move(point, entry.angle);
                    }
                });
                layers();
                if (selection?.kind === "bus" && fleet.has(selection.id))
                    view.focus(fleet.get(selection.id).point, view.streetZoom);
                if (query.has("lat") && query.has("lon")) {
                    const p = [Number(query.get("lon")), Number(query.get("lat"))];
                    if (validPosition(p)) view.focus(p, 15);
                }
            })
            .catch(() => {
                notice("Map could not load. Use the fleet, route and stop lists.");
            });
    } catch (_) {
        notice("Service area could not load. Reload to restore the map.");
    }
    refresh();
    let lastDirectionKey=null;
    setInterval(() => {
        if (document.hidden) return;
        pruneExpiredFleet();
        if (selection?.kind!=="bus") return;
        const key=selectedDirection()?.key || null;
        const entry=fleet.get(selection.id);
        if (key!==lastDirectionKey) {
            lastDirectionKey=key;
            layers();
            renderDetail();
        } else if (entry && visualState(entry)!==$("detail").querySelector(".fleet-journey")?.dataset.state) {
            renderDetail();
        }
    }, 1000);
    document.addEventListener("visibilitychange", () => {
        if (document.hidden) {
            clearTimeout(pollTimer);
            clearTimeout(enrichmentTimer);
            cancelAnimationFrame(frame);
            frame = 0;
            for (const e of fleet.values()) if (e.leg) settle(e);
        } else { pruneExpiredFleet(); refresh(); }
    });
    reduced.addEventListener("change", () => {
        if (reduced.matches) for (const e of fleet.values()) if (e.leg) settle(e);
    });
    if ("serviceWorker" in navigator) navigator.serviceWorker.register("./sw.js?v=69").catch(() => {});
}
init();
