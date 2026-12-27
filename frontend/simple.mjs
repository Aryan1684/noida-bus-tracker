import { lines, direct, arrivals, fresh } from "./direct-trips.mjs";

const $ = selector => document.querySelector(selector);
const form = $("form"), from = $("#from"), to = $("#to"), locate = $("#locate");
const cards = $("#cards"), more = $("#more");
let network, catalogue, trip, locationPoint, routes, query, request, timer;
let expiry;
let map, layer, results = [], limit, version = 0;

function message(title, detail="") {
    $("h1").textContent = title;
    $("#status").textContent = detail;
}

function initMap() {
    if (!window.L) {
        $("#map").hidden = true;
        $("#mapError").hidden = false;
        return;
    }
    map = L.map("map",{zoomControl:false,preferCanvas:true}).setView([28.54,77.42],11);
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png",{
        attribution:'© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>'
    }).on("tileerror",()=>$("#mapError").hidden=false)
      .on("tileload",()=>$("#mapError").hidden=true).addTo(map);
    layer = L.layerGroup().addTo(map);
}

function text(tag, value) {
    const node = document.createElement(tag);
    node.textContent = value;
    return node;
}

function marker(point, label, color) {
    return L.circleMarker(point,{radius:8,color:"white",weight:2,fillColor:color,fillOpacity:1})
        .bindPopup(text("strong",label)).addTo(layer);
}

function draw(fit) {
    if (!map) return;
    layer.clearLayers();
    const bounds = L.latLngBounds([]);
    if (trip) {
        for (const line of routes) {
            for (const [name,point] of [[from.value,line.origin],[to.value,line.destination]]) {
                const coords = [point[1],point[0]];
                marker(coords,name,name===from.value?"#2457cc":"#c34310").bringToFront();
                bounds.extend(coords);
            }
        }
    } else if (locationPoint) {
        marker(locationPoint,"Your location","#2457cc");
        bounds.extend(locationPoint);
    }
    for (const bus of results) {
        const point = [bus.latitude,bus.longitude];
        bus.pin = marker(point,bus.bus_id+" · "+bus.badge,bus.passed?"#67717c":bus.uncertain?"#a45305":fresh(bus)?"#00675b":"#667275");
        bounds.extend(point);
    }
    if (fit && bounds.isValid()) map.fitBounds(bounds,{padding:[24,24],maxZoom:15,animate:false});
}

function summary() {
    const panel = $("#summary");
    panel.hidden = !routes.length;
    panel.replaceChildren();
    if (!routes.length) return;
    const next = results.find(b=>!b.passed);
    const options = next && !next.shared && !next.uncertain ? [next.line] : routes;
    const fares = [...new Set(options.map(r=>r.fare))].sort((a,b)=>a-b);
    const distances = options.map(r=>r.rideKm.toFixed(1));
    const range = [...new Set([Math.min(...distances),Math.max(...distances)])].join("–");
    if (next) {
        panel.append(text("strong",(next.uncertain?"Possible pickup · ":"Next bus · ")+next.eta),
            text("span",next.bus_id+" → "+from.value+(next.stopped?" · Stopped":"")));
    }
    if (!next && results.length) {
        panel.append(text("strong",results.length+" in this direction"),
            text("span","Already past "+from.value+" · No pickup yet"));
    }
    if (next?.uncertain) panel.append(text("span","Check the destination before boarding."));
    panel.append(text("span",range+" km ride · Est. "+fares.map(f=>"₹"+f).join(" / ")));
}

function list() {
    summary();
    cards.replaceChildren();
    let lastGroup = "";
    for (const bus of results.slice(0,limit)) {
        if (trip) {
            const group = bus.passed ? "Already past your stop" : bus.uncertain ? "Same direction · Check destination" : "Approaching your stop";
            if (group!==lastGroup) cards.append(text("h2",group));
            lastGroup = group;
        }
        const card = document.createElement(map?"button":"div");
        card.className = "card"+(bus.passed?" passed":bus.uncertain?" possible":"");
        const info = text("span",bus.bus_id);
        const age = bus.gps_age_seconds;
        const time = Number.isFinite(age) ? (age<60?age+"s":Math.floor(age/60)+"m")+" ago" : "age unknown";
        info.append(text("small",bus.uncertain ? "Same direction · Destination unconfirmed" : bus.shared ? "Shared corridor to "+to.value : bus.line?.label || bus.nearby_place || "GPS location"),
            text("small",(fresh(bus)?"GPS":"Last known")+" · "+time));
        if (bus.line) {
            const progress = bus.passed ? (bus.line.rideKm-bus.remaining).toFixed(1)+" km past "+from.value : bus.km.toFixed(1)+" km to start";
            info.append(text("small",progress+(bus.stopped?" · Stopped":"")));
            if (!bus.shared && !bus.uncertain && !bus.passed) info.append(text("small",bus.line.rideKm.toFixed(1)+" km ride · Est. ₹"+bus.line.fare));
        }
        card.append(info,text("b",bus.badge));
        card.onclick = () => {
            if (!map) return;
            $("#map").scrollIntoView({block:"nearest"});
            map.setView(bus.pin.getLatLng(),16,{animate:false});
            bus.pin.openPopup();
        };
        cards.append(card);
    }
    more.hidden = results.length <= limit;
}
more.onclick = () => { limit += 10; list(); };

function reset() {
    version++;
    clearTimeout(timer);
    clearTimeout(expiry);
    request?.abort();
    query = null;
    results = [];
    routes = [];
    limit = 10;
    layer?.clearLayers();
    locate.disabled = false;
    cards.removeAttribute("aria-busy");
    list();
}

async function load(first=false) {
    if (!query || document.hidden) return;
    clearTimeout(timer);
    request?.abort();
    const current = request = new AbortController();
    const timeout = setTimeout(()=>current.abort(),12000);
    const token = version;
    if (first) {
        summary();
        cards.replaceChildren();
        more.hidden = true;
        cards.setAttribute("aria-busy","true");
        message("Finding buses…");
    }
    try {
        const res = await fetch(window.NoidaApiConfig.baseUrl+query,{signal:current.signal,cache:"no-store"});
        if (!res.ok) throw Error();
        const data = await res.json();
        if (token!==version || current!==request) return;
        if (!Array.isArray(data.buses) || (data.feed_state && data.feed_state!=="available")) throw Error();
        const now = Date.now();
        const buses = data.buses.filter(b=>b.bus_id && Number.isFinite(b.latitude) && Number.isFinite(b.longitude)
            && window.NoidaTrafficPolling.busVisible(b,now));
        for (const b of buses) {
            if (b.gps_fix_time > 0) b.gps_age_seconds = Math.max(b.gps_age_seconds??0,Math.floor(now/1000-b.gps_fix_time));
        }
        clearTimeout(expiry);
        if (trip) {
            // Keep the GPS freshness cutoff even when the next refresh is delayed.
            const estimates = arrivals(network,routes,buses,{includeDirection:true});
            const update = () => {
                if (version!==token) return;
                const elapsed = Math.floor((Date.now()-now)/1000);
                results = estimates.map(b=>({
                    ...b,gps_age_seconds:b.gps_age_seconds==null ? null : Number(b.gps_age_seconds)+elapsed
                })).filter(fresh);
                for (const b of results) b.badge = b.eta;
                if (results.length && results.every(b=>b.passed)) {
                    message("No pickup at "+from.value+" yet","These buses have passed your stop. Checking again in a minute.");
                } else {
                    message(results.length ? results.length+" in this direction" : "No approaching buses confirmed",
                        "Mapped routes · "+routes.map(r=>r.id).join(", ")+" · GPS estimates only");
                }
                if (elapsed) { draw(false); list(); }
                if (results.length) {
                    const seconds = Math.min(...results.map(b=>120-b.gps_age_seconds));
                    expiry = setTimeout(update,seconds*1000+50);
                }
            };
            update();
        } else {
            results = buses.filter(b=>Number.isFinite(b.distance_km)).sort((a,b)=>a.distance_km-b.distance_km);
            for (const b of results) b.badge = b.distance_km < 1 ? Math.round(b.distance_km*1000)+" m" : b.distance_km.toFixed(1)+" km";
            message(results.length ? "Within 5 km · "+results.length : "No buses within 5 km",
                results.length ? (map ? "Nearest first · Tap a bus to locate it" : "Nearest first") : "We’ll check again in a minute.");
        }
        draw(first);
    } catch {
        if (token!==version || current!==request) return;
        clearTimeout(expiry);
        results = [];
        draw(false);
        message("Live GPS unavailable","Trying again in a minute.");
    } finally {
        clearTimeout(timeout);
        if (token===version && current===request) {
            cards.removeAttribute("aria-busy");
            list();
            timer = setTimeout(()=>load(),60000);
        }
    }
}

locate.onclick = () => {
    reset();
    const token = version;
    const denied = () => {
        if (token!==version) return;
        locate.disabled = false;
        message("Location unavailable","Allow location and retry, or use Plan trip to choose stops.");
    };
    if (!navigator.geolocation) return denied();
    locate.disabled = true;
    message("Finding your location…");
    navigator.geolocation.getCurrentPosition(({coords})=>{
        if (token!==version) return;
        locate.disabled = false;
        locationPoint = [coords.latitude,coords.longitude];
        query = "/api/buses/nearby?lat="+coords.latitude.toFixed(4)+"&lon="+coords.longitude.toFixed(4)+"&radius=5";
        draw(true);
        load(true);
    },denied,{maximumAge:30000,timeout:10000,enableHighAccuracy:true});
};

function edit() {
    reset();
    message("Choose two different stops","Direct journeys only");
}
form.onchange = edit;
$("#swap").onclick = () => {
    [from.value,to.value] = [to.value,from.value];
    edit();
    if (from.value && to.value) form.requestSubmit();
};
form.onsubmit = event => {
    event.preventDefault();
    edit();
    if (from.value===to.value) return;
    routes = direct(catalogue,from.value,to.value);
    if (!routes.length) return message("No direct route mapped","Try another start or destination.");
    summary();
    query = "/api/buses";
    draw(true);
    load(true);
};

async function mode() {
    reset();
    trip = location.hash==="#trip";
    for (const link of document.querySelectorAll("nav a")) {
        if (link.hash===(trip?"#trip":"#nearby")) link.setAttribute("aria-current","page");
        else link.removeAttribute("aria-current");
    }
    locate.hidden = trip;
    form.hidden = !trip;
    $("#map").classList.toggle("trip-map",trip);
    map?.invalidateSize({pan:false});
    $("footer span").hidden = !trip;
    map?.setView([28.54,77.42],11,{animate:false});
    if (!trip) return message("Buses near you","Use your location to see buses within 5 km.");
    if (catalogue) return edit();
    const token = version;
    message("Loading stops…");
    form.hidden = true;
    try {
        const res = await fetch("assets/noida-network.json",{signal:AbortSignal.timeout(12000)});
        if (!res.ok) throw Error();
        const data = await res.json();
        if (token!==version) return;
        network = data;
        catalogue = lines(network);
        const names = [...new Set(catalogue.flatMap(line=>line.stops.map(s=>s.name)))].sort();
        for (const select of [from,to]) {
            select.replaceChildren(new Option("Choose stop",""),...names.map(name=>new Option(name,name)));
        }
        form.hidden = false;
        edit();
    } catch {
        if (token===version) message("Stops unavailable","Check your connection and reload.");
    }
}

if (await trackerReady) {
    initMap();
    window.addEventListener("hashchange",mode);
    document.addEventListener("visibilitychange",()=>{
        clearTimeout(timer);
        clearTimeout(expiry);
        if (document.hidden) { request?.abort(); request=null; }
        if (!document.hidden && query) { results=[]; draw(true); load(true); }
    });
    mode();
}
