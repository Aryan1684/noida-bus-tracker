import {
    loadNetwork,
    eligibleBus,
    validPosition,
    observation,
    stateOf,
    nearbyPaths,
    transitionLeg,
    continueLeg,
    travelProgress,
    distance,
    matchRoad,
    bearing,
    poseAt,
    shortestTurn,
    canAnimate,
} from "./fleet-motion.mjs";
import { fleetResponse } from "./fleet-start.mjs";
import { createView, routeColors, visibleStopEntries } from "./fleet-view.mjs?v=20";
import { busDirection, directionOption } from "./fleet-direction.mjs?v=2";
import { serviceRoutes, mappedRoute } from "./fleet-catalogue.mjs";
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
let filter = "All";
let networkFailed = false;
let network = { routes: [], stops: {} },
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
    return feedState !== "online" || entry.cached ? "Last known" : stateOf(entry.fix);
}
const filters = document.querySelectorAll(".fleet-counts [data-state]");
function included(entry) {
    return filter === "All" || visualState(entry) === filter;
}
function updateCounts() {
    const counts = { All: fleet.size, Moving: 0, Stationary: 0, "Last known": 0, "Fresh GPS": 0 };
    for (const entry of fleet.values()) counts[visualState(entry)]++;
    for (const button of filters) {
        const state = button.dataset.state;
        const value = !fleet.size && feedState === "connecting" ? "–" : String(counts[state]);
        const label = button.querySelector("strong");
        if (label.textContent !== value) label.textContent = value;
        button.setAttribute("aria-pressed", String(filter === state));
    }
    const selected = selection?.kind === "bus" && fleet.get(selection.id);
    document.querySelector(".area").textContent = selected
        ? (following ? "Following · " : "") + visualState(selected)
        : feedState === "offline" ? "GPS interrupted" : feedState === "connecting" ?
            (fleet.size ? "Last known · checking GPS" : "Connecting to GPS…") : "Noida & Greater Noida";
    document.querySelector("h1").textContent = selected ? selection.id : "Electric fleet";
    document.querySelector(".explorer").classList.toggle("bus-selected", Boolean(selected));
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
    const paths = streets.length ? streets : route?.paths || [];
    return matchRoad(fix.point,paths,heading);
}
function settle(entry) {
    entry.leg = null;
    place(entry, entry.road?.point ?? entry.fix.point, entry.road?.heading ?? entry.direction ?? entry.angle);
}
function styleVehicle(entry) {
    if (!entry.el) return;
    const status = visualState(entry);
    const directional = status==="Moving" && Number.isFinite(entry.direction);
    const selected = selection?.kind === "bus" && selection.id === entry.fix.id;
    const key = [status,directional,selected,toggles.buses,filter].join("/");
    if (entry.styleKey === key) return;
    entry.styleKey = key;
    entry.lastState = status;
    entry.el.classList.toggle("has-direction",directional);
    entry.el.classList.toggle("stationary", status === "Stationary");
    entry.el.classList.toggle("stale", status === "Last known");
    entry.el.classList.toggle("selected", selected);
    entry.el.setAttribute("aria-label", entry.fix.id + " · " + busType(entry.fix.id) + " · " + status);
    entry.el.title = entry.el.getAttribute("aria-label");
    entry.el.hidden = !toggles.buses || !included(entry);
    entry.marker?.redraw();
}
function attach(entry) {
    if (!view || entry.marker) return;
    const el = node("button", "vehicle");
    el.type = "button";
    const coach = document.createElement("canvas");
    coach.classList.add("coach");
    coach.setAttribute("aria-hidden","true");
    el.append(coach);
    if (busType(entry.fix.id) === "Double-decker") {
        el.classList.add("double-decker");
        const pin = node("span", "deck-pin", "DD");
        pin.setAttribute("aria-hidden", "true");
        el.append(pin);
    }
    el.addEventListener("click", (e) => {
        e.stopPropagation();
        select("bus", entry.fix.id);
    });
    entry.el = el;
    styleVehicle(entry);
    entry.marker = view.marker(el, entry.point, true, entry.angle);
}
function animate(now) {
    frame = 0;
    let more = false;
    for (const entry of fleet.values()) {
        if (!entry.leg) continue;
        // The fleet response may take multiple frames to process. Start all
        // new legs on the first rendered frame, without skipping the start.
        if (!entry.start) entry.start = entry.lastFrame = now;
        const t = Math.max(0, now - entry.start) / entry.duration;
        if (t >= 1 || reduced.matches || document.hidden || visualState(entry) === "Last known") {
            settle(entry);
            continue;
        }
        const eased = travelProgress(t,entry.continuing);
        entry.progress = eased;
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
function accept(fix,history) {
    fix.history = Array.isArray(history) ? history : [];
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
    e.cached = false;
    const duplicate = previous.time !== null && fix.time === previous.time;
    if (duplicate) {
        e.fix = { ...fix, point: previous.point, heading: fix.heading ?? previous.heading };
        if ((fix.heading != null && fix.heading !== e.direction) || routeFor(previous) !== routeFor(e.fix)) {
            e.direction = e.fix.heading ?? e.direction;
            // A route label arriving for the same GPS packet must not move
            // the marker a second time. Use the new route on the next fix.
            if (!e.leg && !e.road && Number.isFinite(e.direction)) place(e,e.point,e.direction);
        }
        if (e.leg && (stateOf(e.fix) === "Last known" || fix.parked)) settle(e);
        styleVehicle(e);
        return;
    }
    const previousRoad = e.road;
    e.fix = fix;
    const movingFixes = canAnimate(previous,fix);
    e.direction = fix.heading ?? (movingFixes ? bearing(previous.point,fix.point) : null);
    e.road = roadPosition(fix,e.direction);
    const end = e.road?.point ?? fix.point;
    const continuing = !!e.leg;
    let leg = null;
    if (view && !reduced.matches && !document.hidden && movingFixes) {
        const paths = new Set([e.road?.path, previousRoad?.path].filter(Boolean));
        for (const path of nearbyPaths(network,end)) paths.add(path);
        const start = e.leg?.points.at(-1) ?? e.point;
        const next = transitionLeg(previous,fix,start,end,[...paths],history);
        leg = continueLeg(e.leg,e.progress,e.point,next);
    }
    if (leg) {
        e.progress = 0;
        e.leg = leg;
        e.continuing = continuing;
        e.start = e.lastFrame = 0;
        e.duration = leg.duration;
    } else {
        // A discontinuity is a position correction. Do not invent a road or
        // drive across buildings to fill an implausible GPS gap.
        if (e.el && !reduced.matches && !document.hidden && distance(e.point,end)>5) {
            e.el.animate?.([{opacity:0},{opacity:1}],{duration:320});
        }
        settle(e);
    }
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
    return row("route", r.id, r.name, r.timetableOnly ? "Timetable only · road unconfirmed" : r.trips ? r.trips.length+" departures each way · road preview" : r.stops.length + " listed locations");
}
function empty(title, desc) {
    const box = node("div", "empty");
    box.append(node("strong", "", title), node("p", "hint", desc));
    return box;
}
const busRows = new Map();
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
    const buses = all.filter((e) => included(e) && match(e.fix.id, busType(e.fix.id), busType(e.fix.id).replace("-", " "), routeFor(e.fix), visualState(e)));
    const routes = (network ? [...serviceRoutes(network), ...network.routes.filter(r=>r.timetableOnly)] : []).filter((r) => match(r.name, r.id, r.note, ...r.stops, ...(r.landmarks || [])));
    const stops = visibleStopEntries(network).map(([name])=>name)
        .filter((n) => match(n))
        .sort();
    const nodes = [];
    if (!network.routes.length && (tab !== "Buses" || q)) {
        nodes.push(node("p", "hint", networkFailed ? "Routes and stops unavailable. Reload to retry." : "Loading routes and stops…"));
    }
    if (q || tab === "Buses") {
        nodes.push(heading("Electric buses", buses.length));
        for (const e of buses) {
            const status = visualState(e),
                route = routeFor(e.fix);
            const id = e.fix.id;
            const description = [route, status, ageText(e.fix.time)].filter(Boolean).join(" · ");
            let button = busRows.get(id);
            if (!button) {
                button = row("bus",id,id,description,status);
                button.querySelector("strong").append(busTypeBadge(id));
                busRows.set(id,button);
            } else {
                const sub = button.querySelector("small");
                if (sub.textContent !== description) sub.textContent = description;
                button.querySelector(".bus-badge").classList.toggle("old",status==="Last known");
            }
            button.querySelector(".bus-badge").classList.toggle("parked-badge", status === "Stationary");
            nodes.push(button);
        }
        if (!q && !buses.length) {
            if (filter !== "All" && fleet.size)
                nodes.push(empty("No matches", "Tap All on the map to see the entire fleet."));
            else if (feedState === "offline")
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
    if (q && network.routes.length && !buses.length && !routes.length && !stops.length)
        nodes.splice(0, nodes.length, empty("No matches", "Try a bus number, route code or stop name."));
    // Preserve touch targets and scroll position while GPS ages update.
    for (let i=0; i<nodes.length; i++) {
        const current = results.children[i];
        if (current === nodes[i]) continue;
        if (current && !nodes[i].isConnected) current.replaceWith(nodes[i]);
        else results.insertBefore(nodes[i],current || null);
    }
    while (results.children.length > nodes.length) results.lastElementChild.remove();
}
function selectedDirection() {
    if (!network || !selection) return null;
    if(selection.kind==="route")return directionOption(network,selection.id,routeDirectionIndex);
    const e=selection.kind==="bus"?fleet.get(selection.id):null;
    if(!e)return null;
    return busDirection(network,routeFor(e.fix),{pathId:e.fix.routePath,confidence:e.fix.routeConfidence,fresh:visualState(e)!=="Last known",moving:visualState(e)==="Moving",ambiguous:String(e.fix.destinationConfidence).toLowerCase()==="unknown",pending:e.fix.enrichmentStatus==="pending"});
}
function layers() {
    // Keep a selected bus visible if it stops or loses GPS during follow.
    const selected = selection?.kind === "bus" && fleet.get(selection.id);
    if (selected && !included(selected)) filter = "All";
    updateCounts();
    const route = selection?.kind === "route" ? network?.routes.find(r=>r.id===selection.id) : null;
    const busRoute=selection?.kind==="bus" && fleet.has(selection.id) ? mappedRoute(network,routeFor(fleet.get(selection.id).fix))?.id : null;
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
function speedChart(fix) {
    const end = fix.time / 1000;
    const samples = fix.history.filter(p => Number.isFinite(p?.time) && p.time <= end &&
        p.time >= end - 900 && Number.isFinite(p.speed) && p.speed >= 0).sort((a,b) => a.time-b.time);
    if (samples.length < 3 || samples.at(-1).time === samples[0].time) return null;
    const peak = Math.max(...samples.map(p => p.speed));
    const line = samples.map(({speed, time}, i) => {
        const command = !i || time - samples[i-1].time > 120 ? "M" : "L";
        return command + (300 + (time-end)/5) + " " + (36 - speed*32/Math.max(20,peak));
    }).join(" ");
    if (!line.includes("L")) return null;
    const chart = node("div", "speed-chart");
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 300 40");
    svg.setAttribute("preserveAspectRatio", "none");
    svg.setAttribute("aria-hidden", "true");
    const path = document.createElementNS(svg.namespaceURI, "path");
    path.setAttribute("d", line);
    svg.append(path);
    chart.append(svg, node("small", "", "15 min before fix"), node("small", "", "Peak " + Math.round(peak) + " km/h"));
    return chart;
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
        const panel = node("div", "bus-panel");
        const info = node("div", "bus-info");
        info.append(node("strong", "", busType(id)), node("small", "", "GPS · " + ageText(e.fix.time)));
        panel.append(info);
        if (status !== "Last known" && e.fix.speed != null) {
            const speed = node("strong", "speed", Math.round(e.fix.speed));
            speed.append(node("small", "", " km/h"));
            panel.append(speed);
            const chart = speedChart(e.fix);
            if (chart) panel.append(chart);
        }
        nodes.push(panel, node("p", "detail-body", "Depot · " + e.fix.depot));
        const direction=selectedDirection();
        if(route)nodes.push(node("p","detail-body",direction?"Estimated direction · "+direction.label+" · "+direction.confidence+" confidence"+(direction.status?" · "+direction.status:""):"Direction unconfirmed · corridor only; no directional arrows."));
        if (e.fix.enrichmentStatus === "pending") nodes.push(node("p", "detail-body", "Route and ML estimates updating…"));
        if (e.fix.nextStop) nodes.push(node("p", "detail-body", "Likely next stop · " + e.fix.nextStop));
        if (e.fix.eta) nodes.push(node("p", "detail-body", e.fix.eta));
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
            nodes.splice(1, 0, follow);
        } else following = false;
        if (route) {
            const r = network.routes.find((r) => r.id === route);
            if (r) nodes.push(heading("Reported route"), routeRow(r));
        }
    } else if (kind === "route") {
        const r = network.routes.find((r) => r.id === id);
        nodes.push(
            node("p", "kicker", "Route " + id),
            node("h2", "detail-title", r.name),
            node(
                "p",
                "detail-body",
                r.note || "Road lines are approximate. Select a pinned stop to see it on the map.",
            ),
        );
        if (r.trips) {
            nodes.push(heading("Atal Seva · IST"),
                node("p","detail-body","City departure → airport arrival"),
                node("p","detail-body",r.trips.map(([a,b])=>a+" → "+b).join("   ·   ")),
                node("p","detail-body","Airport departures"),
                node("p","detail-body",r.trips.map(([,,t,to])=>t+(to?" → "+to:"")).join("   ·   ")),
                node("p","detail-body","UPSRTC airport timetable · 24 Dec 2026 PDF. Times may change."));
        }
        const directions = Array.isArray(r.directions) && r.directions.length
            ? r.directions : [{stops:r.stops}];
        if(r.paths.length===directions.length && r.paths.length>1){
            const controls=node("div","route-direction-controls");
            const both=node("button","",r.id==="N-R9"?"Main corridor":"Both directions");both.type="button";both.dataset.item="direction-both";both.setAttribute("aria-pressed",String(routeDirectionIndex===null));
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
    updateCounts();
    const focus = document.activeElement?.dataset.item;
    detail.replaceChildren(...nodes);
    detail.hidden = false;
    $("results").hidden = true;
    if (focus)
        Array.from(detail.querySelectorAll("[data-item]"))
            .find((b) => b.dataset.item === focus)
            ?.focus({ preventScroll: true });
}
function select(kind, id) {
    selection = { kind, id };
    routeDirectionIndex=null;
    following = false;
    expand(true);
    document.querySelector(".list-scroll").scrollTop = 0;
    layers();
    renderDetail();
    if (kind === "bus") {
        const e = fleet.get(id);
        if (!e) return;
        view?.focus(e.point, view.streetZoom);
        window.noidaBusAnalytics?.track("bus_selected", { bus_id: id });
    } else if (kind === "route") {
        const r = network.routes.find((r) => r.id === id);
        const points = r.paths.flat();
        if (points.length) view?.fit(points);
    } else view?.focus(network.stops[id], 16);
    $("detail").querySelector(".back")?.focus({ preventScroll: true });
}
async function readFleet() {
    const response = await fleetResponse();
    if (!response.ok) {
        const body = await response.json().catch(() => null);
        if (body?.maintenance === true) return body;
        fleetPolling.observe(response);
        throw NoidaTrafficPolling.responseError(response.status, body);
    }
    const body = await (window.NoidaApiConfig?.fleetBody?.(response) ?? response.json());
    if (body?.maintenance === true) return body;
    if (!Array.isArray(body?.buses)) throw NoidaTrafficPolling.trackerError("invalid_response");
    fleetPolling.observe(response);
    return body;
}

// Short-lived tab cache, limited to public observations. Never cache a user's
// location, ETA, model output or the 45-minute speed history.
const snapshotKey = "fleet:last-fixes:v1";
function rememberFleet() {
    try {
        const now = Date.now();
        const rows = [];
        for (const {fix,cached} of fleet.values()) {
            if (cached || !fix.time || fix.time>now || stateOf(fix,now)==="Last known") continue;
            rows.push({bus_id:fix.id,depot_name:fix.depot,longitude:fix.point[0],latitude:fix.point[1],
                gps_fix_time:fix.time,heading:fix.heading,speed:fix.speed,route_id:fix.route,
                vehicle_status:fix.parked?"stationary":"live",expires:fix.freshUntil});
        }
        sessionStorage.setItem(snapshotKey,JSON.stringify(rows));
    } catch { /* Private browsing may disable storage. */ }
}
function restoreFleet() {
    try {
        const now=Date.now();
        const rows=JSON.parse(sessionStorage.getItem(snapshotKey)||"[]");
        if (!Array.isArray(rows)) return;
        for (const row of rows) {
            if (!eligibleBus(row) || !Number.isFinite(row.expires) || row.expires<=now) continue;
            const fix=observation(row,now);
            if (!fix.time || fix.time>now || now-fix.time>=120000) continue;
            fix.visibleUntil=Math.min(row.expires,fix.time+120000);
            accept(fix);
            fleet.get(fix.id).cached=true;
        }
        if (fleet.size) $("feed").textContent="Last known positions · checking live GPS…";
    } catch { /* Live fetch remains authoritative. */ }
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
        const body = await readFleet();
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
            fix.visibleUntil = NoidaTrafficPolling.busVisibilityDeadline(raw);
            seen.add(fix.id);
            accept(fix,raw.speed_history);
        }
        for (const [id, e] of fleet)
            if (!seen.has(id)) {
                e.marker?.remove();
                fleet.delete(id);
                busRows.delete(id);
            }
        rememberFleet();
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
        // Static stop/route panels have no GPS-dependent rows. Leave their
        // focus and scroll position intact while a user reads the timetable.
        if (selection?.kind === "bus") renderDetail();
        else if (!selection && (tab === "Buses" || $("query").value.trim())) renderResults();
        scheduleFleetPoll();
    }
}
function fitFleet(instant = false) {
    const points = [...fleet.values()].filter(included).map(entry => entry.point);
    view?.fit(points.length ? points : undefined, instant);
}

let initialFitPending = true;
function fitOnFirstLoad() {
    if (!initialFitPending || !view || !fleet.size) return;
    initialFitPending = false;
    if (!selection && !sharedBus && !query.has("lat")) fitFleet(true);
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
            busRows.delete(id);
            changed = true;
        }
    }
    if (!changed && [...fleet.values()].some(entry => entry.el && visualState(entry) !== entry.lastState)) changed = true;
    if (changed) {
        sourceStatus();
        layers();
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
    for (const button of filters) button.onclick = () => {
        filter = filter === button.dataset.state ? "All" : button.dataset.state;
        toggles.buses = true;
        document.querySelector('#layers input[value="buses"]').checked = true;
        document.querySelector('[data-tab="Buses"]').click();
        document.querySelector(".list-scroll").scrollTop = 0;
    };
    $("quickRoutes").onclick = () => {
        document.querySelector('[data-tab="Routes"]').click();
        expand(true);
    };
    $("quickSearch").onclick = () => {
        clearSelection();
        expand(true);
        $("query").focus();
    };
    const head = document.querySelector(".explorer-head");
    let startY;
    head.onpointerdown = event => {
        if (event.target.closest("button")) return;
        startY = event.clientY;
        head.setPointerCapture(event.pointerId);
    };
    head.onpointerup = event => {
        if (head.hasPointerCapture(event.pointerId) && Math.abs(event.clientY-startY)>24)
            expand(event.clientY < startY);
    };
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
    const lite = query.get("map") === "lite";
    $("mapMode").textContent = lite ? "Switch to 3D map" : "Switch to Lite map";
    $("layersButton").onclick = () => {
        const url = new URL(location.href);
        if (lite) url.searchParams.delete("map");
        else url.searchParams.set("map", "lite");
        if (selection?.kind === "bus") url.searchParams.set("bus",selection.id);
        else url.searchParams.delete("bus");
        $("mapMode").href = url.href;
        const hidden = !$("layers").hidden;
        $("layers").hidden = hidden;
        $("layersButton").setAttribute("aria-expanded", String(!hidden));
    };
    $("layers").onchange = (e) => {
        if (!Object.hasOwn(toggles, e.target.value)) return;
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
    restoreFleet();
    updateCounts();
    renderResults();
    refresh();
    // Either GPS or corridors may arrive first. Install corridors once, even
    // when the fallback map library is still loading.
    const initialNetwork = network;
    loadNetwork().then(data => {
        network = data;
        view?.setNetwork(data);
        layers();
        if (selection) renderDetail(); else renderResults();
    }).catch(() => {
        networkFailed = true;
        if (!selection) renderResults();
        notice("Routes and stops unavailable. Reload to retry.");
    });
    createView(initialNetwork, select, () => {
        if (following) {
            following = false;
            renderDetail();
        }
    })
        .then((v) => {
            view = v;
            if (network !== initialNetwork) view.setNetwork(network);
            if (selection) renderDetail();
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
    let lastDirectionKey=null;
    setInterval(() => { if (!document.hidden) {pruneExpiredFleet();if(selection?.kind==="bus"){const key=selectedDirection()?.key||null;if(key!==lastDirectionKey){lastDirectionKey=key;layers();renderDetail();}}} }, 1000);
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
