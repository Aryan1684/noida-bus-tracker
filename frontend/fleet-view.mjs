import { fleetCanvas } from "./fleet-canvas.mjs";
import { routeArrowSpacing, visibleRouteArrows, arrowElement, leafletDirectionLayer } from "./fleet-direction.mjs?v=2";
// MapTiler's public browser key is shared with the existing nearby map.
const mapKey = "";
import { routeColors } from "./route-colors.mjs?v=6";
import { mappedRoutes, routeColor, visibleStopEntries } from "./fleet-catalogue.mjs";
export { routeColors, visibleStopEntries };
const region = [
    [77.31, 28.35],
    [77.595, 28.64],
];
const toLatLng = ([x, y]) => [y, x];

// MapLibre counts 512px world tiles. Leaflet counts 256px tiles, one zoom level apart.
export function streetScale(zoom, tilePixels, latitude) {
    const metresPerPixel = 40075017 * Math.cos(latitude * Math.PI / 180) / (tilePixels * 2 ** zoom);
    const lengthPixels = 12 / metresPerPixel;
    return Math.min(5, 0.78 + lengthPixels / 48);
}

function coachScale(zoom,tilePixels,latitude) {
    const level = zoom + Math.log2(tilePixels/256);
    const overview = Math.min(1, Math.max(.52, .52 + (level-11)*.16));
    return streetScale(zoom,tilePixels,latitude)*overview;
}

function roadFeatures(network) {
    // Wide R1 base and narrower orange R2 overlay preserve both colours on shared roads.
    const ordered = mappedRoutes(network).sort((a,b) => Number(a.id === "R2") - Number(b.id === "R2"));
    return ordered.flatMap((route) =>
        route.paths.map((path,index) => ({
            type: "Feature",
            properties: { direction:index, id: route.id, color: route.color || routeColors[route.id] || routeColor(route), width: route.id === "R1" || route.id === "Ek Murti" ? 6 : 3.1, priority: route.id === "R2" ? 1 : 0 },
            geometry: { type: "LineString", coordinates: path },
        })),
    );
}
// Only display stops listed by a mapped route, not unserved approach references.
// Shared road-centre pins may sit between lanes.
function stopButton(name, select) {
    const el = document.createElement("button");
    el.className = "stop-pin";
    el.type = "button";
    el.title = name;
    el.setAttribute("aria-label", name + ", mapped stop");
    el.addEventListener("click", (event) => {
        event.stopPropagation();
        select("stop", name);
    });
    return el;
}
function glView(map, network, select, onDrag) {
    // Opening the mobile sheet changes the map height before the camera
    // flight starts. Keep the GL viewport and the overlay in sync.
    if (globalThis.ResizeObserver) {
        const observer = new ResizeObserver(() => {
            const box = map.getContainer();
            if (map.getCanvas().clientHeight !== box.clientHeight ||
                map.getCanvas().clientWidth !== box.clientWidth) map.resize();
        });
        observer.observe(map.getContainer());
        map.on("remove",()=>observer.disconnect());
    }
    const markers = [];
    const projectPin = fleetCanvas(map,true,coachScale);
    let roads = roadFeatures(network);
    const visible = { routes: true, stops: true };
    let selectedRoute = null, selectedDirection = null, directionMarkers=[], directionKey=null, directionTimer=null, arrowSignature=null, animateNextArrows=false;
    function renderArrows(animate=false){
        if(!directionKey||!selectedDirection)return;
        const bounds=map.getBounds(),spacing=routeArrowSpacing(map.getZoom(),512,map.getCenter().lat);
        const points=visibleRouteArrows(selectedDirection.path,spacing,p=>bounds.contains(p));
        const signature=points.map(a=>a.point.join(",")).join("|");
        if(signature===arrowSignature)return;arrowSignature=signature;
        directionMarkers.forEach(marker=>marker.remove());
        directionMarkers=points.map(({point,heading},i)=>new maplibregl.Marker({element:arrowElement(0,i,animate||animateNextArrows),rotation:heading,rotationAlignment:"map",pitchAlignment:"map"}).setLngLat(point).addTo(map));
        if(points.length)animateNextArrows=false;
    }
    function syncDirection(){
        const key=visible.routes?selectedDirection?.key||null:null;
        if(key===directionKey)return;
        directionKey=key;arrowSignature=null;animateNextArrows=Boolean(key);clearTimeout(directionTimer);
        directionMarkers.forEach(marker=>marker.remove());directionMarkers=[];
        if(key)renderArrows(true);
    }
    map.on("moveend",()=>{if(directionKey){clearTimeout(directionTimer);directionTimer=setTimeout(()=>renderArrows(false),180);}});
    map.on("remove",()=>clearTimeout(directionTimer));
    function styleRoads() {
        if (!map.getLayer("fleet-roads")) return;
        const filter = selectedDirection ? ["all",["==","id",selectedDirection.routeId],["==","direction",selectedDirection.index]] : selectedRoute ? ["==", "id", selectedRoute] : null;
        for (const layer of ["fleet-casing", "fleet-roads"]) {
            map.setFilter(layer, filter);
            map.setLayoutProperty(layer, "visibility", visible.routes ? "visible" : "none");
        }
    }
    let streetLayers = [];
    function addRoads() {
        streetLayers = map.getStyle().layers.filter(l=>l.type==="line" && l["source-layer"]==="transportation").map(l=>l.id);
        if (map.getSource("fleet-roads")) return;
        map.addSource("fleet-roads", {
            type: "geojson",
            data: { type: "FeatureCollection", features: roads },
        });
        const before = map.getStyle().layers.find((layer) => layer.type === "symbol")?.id;
        const layout = { "line-cap": "round", "line-join": "round", "line-sort-key": ["get","priority"] };
        map.addLayer(
            {
                id: "fleet-casing",
                source: "fleet-roads",
                type: "line",
                layout,
                paint: { "line-color": "#fff", "line-width": 8, "line-opacity": 0.83 },
            },
            before,
        );
        map.addLayer(
            {
                id: "fleet-roads",
                source: "fleet-roads",
                type: "line",
                layout,
                paint: { "line-color": ["get", "color"], "line-width": ["get","width"], "line-opacity": 0.95 },
            },
            before,
        );
        styleRoads();
    }
    map.on("style.load", addRoads);
    if (map.isStyleLoaded()) addRoads();
    map.on("click", "fleet-roads", (e) => { if (e.features?.length) select("route", e.features[0].properties.id); });
    map.on("dragstart", (event) => {
        if (event.originalEvent) onDrag();
    });
    function mountStops(data) {
        for (const [name, point] of visibleStopEntries(data)) {
            const el = stopButton(name, select);
            el.hidden = !visible.stops;
            markers.push({el, pin:projectPin(el,point)});
        }
    }
    mountStops(network);
    map.fitBounds(region, { padding: 36, duration: 0 });
    const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
    return {
        setNetwork(data) {
            roads = roadFeatures(data);
            map.getSource("fleet-roads")?.setData({ type: "FeatureCollection", features: roads });
            mountStops(data);
        },
        marker(el, point, vehicle = false, heading = -55) {
            return projectPin(el,point,heading);
        },
        onStreetViewChange(refresh) {
            let changed = true;
            map.on("moveend", () => { changed = true; });
            map.on("idle", () => {
                if (changed && streetLayers.length) {
                    changed = false;
                    refresh();
                }
            });
        },
        nearbyRoads(point) {
            if (map.getZoom()<14 || !map.isStyleLoaded() || !map.getBounds().contains(point)) return [];
            const layers = streetLayers;
            if (!layers.length) return [];
            const center=map.project(point);
            const radius=24*512*2**map.getZoom()/(40075017*Math.cos(point[1]*Math.PI/180));
            const box=[[center.x-radius,center.y-radius],[center.x+radius,center.y+radius]];
            return map.queryRenderedFeatures(box,{layers}).filter(f=>
                ["motorway","trunk","primary","secondary","tertiary","minor","residential","service","unclassified"].includes(f.properties.class)
            ).flatMap(f=>f.geometry.type==="MultiLineString" ? f.geometry.coordinates :
                f.geometry.type==="LineString" ? [f.geometry.coordinates] : []);
        },
        streetZoom: 18.75,
        focus(point, zoom) {
            map.resize();
            const target = zoom ?? map.getZoom();
            map.flyTo({ center: point, zoom: target, duration: reduced() ? 0 : 850,
                pitch: target >= 18 ? Math.max(map.getPitch(), 42) : map.getPitch() });
            document.getElementById("pitch").setAttribute("aria-pressed", String(target >= 18 || map.getPitch() > 0));
        },
        track(point) {
            // Avoid cancelling the focus flight or resetting the camera on
            // every animation tick for a bus barely moving on screen.
            if (map.isMoving()) return;
            const here = map.project(map.getCenter());
            if (here.dist(map.project(point)) > 0.75) map.jumpTo({ center: point });
        },
        fit(points, instant = false) {
            const bounds = new maplibregl.LngLatBounds();
            (points || region).forEach((p) => bounds.extend(p));
            map.fitBounds(bounds, { padding: 45, maxZoom: 15, duration: instant || reduced() ? 0 : 420 });
        },
        zoom(delta) {
            map.easeTo({ zoom: map.getZoom() + delta, duration: reduced() ? 0 : 170 });
        },
        pitch(enabled) {
            map.easeTo({
                pitch: enabled ? 53 : 0,
                bearing: enabled ? -18 : 0,
                duration: reduced() ? 0 : 550,
            });
        },
        layers(toggles, route, direction=null) {
            const roadsChanged = visible.routes !== toggles.routes || route !== selectedRoute
                || direction?.key !== selectedDirection?.key;
            const stopsChanged = visible.stops !== toggles.stops;
            Object.assign(visible, toggles);
            selectedRoute = route;
            selectedDirection=direction;
            if (roadsChanged) { styleRoads(); syncDirection(); }
            if (stopsChanged) markers.forEach(({el,pin}) => {
                el.hidden = !visible.stops;
                pin.redraw();
            });
        },
    };
}

// The template keeps the WebGL bundle out of the mobile download path.
// Only start fetching the renderer requested for this page.
export function preferLite() {
    const mode = new URLSearchParams(location.search).get("map");
    return mode === "lite" || (mode !== "3d" && matchMedia("(pointer: coarse), (max-width: 690px)").matches);
}
async function load3D() {
    if (globalThis.maplibregl) return;
    const assets = document.getElementById("map3D").content;
    const script = document.createElement("script");
    for (const {name,value} of assets.querySelector("script").attributes) script.setAttribute(name,value);
    await new Promise((resolve,reject)=>{
        script.onload = resolve;
        script.onerror = reject;
        document.head.append(assets.querySelector("link").cloneNode(),script);
    });
}
async function loadLite() {
    if (globalThis.L) return;
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = "https://unpkg.com/leaflet@1.9.4/dist/leaflet.css";
    link.integrity = "sha384-sHL9NAb7lN7rfvG5lfHpm643Xkcjzp4jFvuavGOndn6pjVqS6ny56CAt3nsEVT4H";
    link.crossOrigin = "anonymous";
    document.head.append(link);
    await new Promise((resolve, reject) => {
        const script = document.createElement("script");
        script.src = "https://unpkg.com/leaflet@1.9.4/dist/leaflet.js";
        script.onload = resolve;
        script.onerror = reject;
        script.integrity = "sha384-cxOPjt7s7Iz04uaHJceBmS+qpjv2JkIHNVcuOrM+YHwZOmJGBXI00mdUXEq65HTH";
        script.crossOrigin = "anonymous";
        document.head.append(script);
    });
}
async function flatView(network, select, onDrag) {
    await loadLite();
    const map = L.map("map", { preferCanvas: true, zoomControl: false, minZoom: 2, zoomSnap: 0.25, wheelPxPerZoomLevel: 100 }).fitBounds(
        region.map(toLatLng),
    );
    const tileUrl = "https://api.maptiler.com/maps/streets/{z}/{x}/{y}.png?key=" + mapKey;
    globalThis.NoidaMapProvider.leaflet(L.tileLayer(tileUrl, {
        tileSize: 512,
        zoomOffset: -1,
        maxNativeZoom: 20,
        maxZoom: 22,
        attribution:
            '© <a href="https://www.maptiler.com/copyright/">MapTiler</a> · © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    }), tileUrl, map);
    const projectPin = fleetCanvas(map,false,coachScale);
    map.on("dragstart", onDrag);
    if (globalThis.ResizeObserver) {
        const resize = new ResizeObserver(()=>map.invalidateSize({pan:false}));
        resize.observe(map.getContainer());
        map.on("unload",()=>resize.disconnect());
    }
    const stops = [],
        roads = L.layerGroup().addTo(map);
    const makeLines = data => roadFeatures(data).map((f) => {
        // Only simplify the displayed overview, never the matching geometry.
        // Keep full junction detail when a user zooms in.
        const full = f.geometry.coordinates.map(toLatLng);
        const projected = full.map(p => map.project(p,14));
        const overview = L.LineUtil.simplify(projected,0.65).map(p => map.unproject(p,14));
        const line = L.polyline(map.getZoom()>14 ? full : overview, {
            weight: f.properties.width,
            opacity: .95,
            color: f.properties.color,
        });
        line.on("click", () => select("route", f.properties.id)).addTo(roads);
        return [f.properties.id, line, full, overview];
    });
    let lines;
    let street = map.getZoom()>14;
    map.on("zoomend", () => {
        if (street === (map.getZoom()>14)) return;
        street = !street;
        for (const [,line,full,overview] of lines) line.setLatLngs(street ? full : overview);
    });
    function setNetwork(data) {
        lines = makeLines(data);
        for (const [name, point] of visibleStopEntries(data)) {
            const el = stopButton(name,select);
            stops.push({el,pin:projectPin(el,point)});
        }
    }
    setNetwork(network);
    const pitchButton = document.getElementById("pitch");
    pitchButton.title = "Tilt electric bus models";
    pitchButton.textContent = "Tilt";
    pitchButton.setAttribute("aria-label", pitchButton.title);
    let directionalLayer=null,directionalKey=null;
    return {
        setNetwork,
        marker: (el, p, v, angle) => projectPin(el,p,angle),
        streetZoom: 19.75,
        focus: (p, z) => {
            map.invalidateSize({pan:false});
            if (matchMedia("(prefers-reduced-motion: reduce)").matches) map.setView(toLatLng(p), z ?? map.getZoom(), {animate:false});
            else map.flyTo(toLatLng(p), z ?? map.getZoom(), {duration:0.75});
        },
        track: (p) => {
            const point = toLatLng(p);
            if (map.project(point).distanceTo(map.project(map.getCenter())) >= 1)
                map.panTo(point, {animate:false});
        },
        fit: (points) =>
            map.fitBounds((points || region).map(toLatLng), {
                padding: [28, 28],
                maxZoom: 15,
                animate: false,
            }),
        zoom: (delta) => map.setZoom(map.getZoom() + delta),
        pitch: enabled => { map.getContainer().classList.toggle("model-view", enabled); map.fire("coachpitch"); },
        layers(toggles, route, direction=null) {
            const key=toggles.routes?direction?.key||null:null;
            if(key!==directionalKey){directionalLayer?.remove();directionalLayer=null;directionalKey=key;if(key)directionalLayer=leafletDirectionLayer(L,direction).addTo(map);}
            lines.forEach(([id, line]) => {
                const show = toggles.routes && !key && (!route || route === id);
                if (show !== roads.hasLayer(line)) {
                    if (show) roads.addLayer(line);
                    else roads.removeLayer(line);
                }
            });
            for (const {el,pin} of stops) {
                if (el.hidden === !toggles.stops) continue;
                el.hidden = !toggles.stops;
                pin.redraw();
            }
        },
    };
}

export async function createView(network, select, onDrag, lite = preferLite()) {
    if (!lite) {
        let map;
        try {
            await load3D();
            const styleUrl = "https://api.maptiler.com/maps/streets-v2/style.json?key=" + mapKey;
            const provider = globalThis.NoidaMapProvider;
            const chosen = provider.useStreetTiles ? null : await provider.choose(mapKey);
            map = new maplibregl.Map({
                container: "map",
                style: chosen?.key ? provider.withKey(styleUrl, chosen.key) : provider.streetStyle(),
                center: [77.431, 28.525],
                zoom: 11,
                minZoom: 2,
                maxZoom: 21,
                pixelRatio: Math.min(window.devicePixelRatio || 1, matchMedia("(pointer: coarse)").matches ? 1.25 : 2),
                attributionControl: { compact: Boolean(chosen) },
            });
            if (chosen?.key) provider.vector(map, styleUrl, chosen);
            return glView(map, network, select, onDrag);
        } catch (_) {
            map?.remove();
        }
    }
    try {
        return await flatView(network,select,onDrag);
    } catch (error) {
        if (!lite || globalThis.L) throw error;
        return createView(network,select,onDrag,false);
    }
}
