/* Optional, authorized MapTiler standby. Browser keys must be origin-restricted. */
(function (root) {
    "use strict";
    // MapTiler may return a valid image containing "Invalid key", bypassing tileerror.
    // Web-only incident switch. Leave the packaged Android WebView on its own provider.
    const useStreetTiles = /^https?:$/.test(root.location?.protocol) &&
        !["appassets.androidplatform.net", "localhost", "127.0.0.1"].includes(root.location.hostname);
    const streetUrl = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
    const credit = '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>';
    function streetStyle() {
        return {
            version: 8,
            sources: { osm: { type: "raster", tiles: [streetUrl], tileSize: 256, maxzoom: 19, attribution: credit } },
            layers: [{ id: "osm-streets", type: "raster", source: "osm" }]
        };
    }
    const RETRY_MS = 2 * 60 * 1000;
    const STORAGE = "noida-map-standby-until";
    let configPromise;
    function config() {
        if (!configPromise) {
            const base = root.NoidaApiConfig?.baseUrl;
            configPromise = base ? Promise.resolve().then(() => {
                const controller = new AbortController();
                const timer = setTimeout(() => controller.abort(), 2500);
                return fetch(base + "/api/map-config", {cache:"no-store", signal:controller.signal})
                    .then(r => r.ok ? r.json() : {})
                    .finally(() => clearTimeout(timer));
            }).then(data => ({key: typeof data?.standby_browser_key === "string" ? data.standby_browser_key.trim() : "", active: data?.active_provider === "secondary"})).catch(() => ({})) : Promise.resolve({});
        }
        return configPromise;
    }
    function readUntil() {
        try { return Number(root.localStorage.getItem(STORAGE)) || 0; } catch (_) { return 0; }
    }
    function markStandby() {
        try { root.localStorage.setItem(STORAGE, String(Date.now() + RETRY_MS)); } catch (_) {}
    }
    function withKey(url, key) {
        // Preserve Leaflet's {z}/{x}/{y} placeholders and all other options.
        return url.replace(/([?&]key=)[^&]+/, (_, prefix) => prefix + encodeURIComponent(key));
    }
    async function choose(primary) {
        const configured = await config();
        const backup = configured.key;
        if ((configured.active || !primary) && backup) return {key:backup, backup:""};
        const standby = backup && backup !== primary ? backup : "";
        return {key: standby && readUntil() > Date.now() ? standby : primary, backup:standby};
    }
    async function leaflet(layer, primaryUrl, map) {
        if (useStreetTiles) {
            Object.assign(layer.options, { tileSize: 256, zoomOffset: 0, maxNativeZoom: 19, attribution: credit });
            layer.setUrl(streetUrl, true);
            if (map) layer.addTo(map);
            return layer;
        }
        let active = true, switched = false, failures = [], pending = false;
        const primary = new URL(primaryUrl).searchParams.get("key");
        const ready = choose(primary);
        const chosen = await ready;
        if (!chosen.key) {
            Object.assign(layer.options, {tileSize:256, zoomOffset:0, maxNativeZoom:19, attribution:credit});
            layer.setUrl(streetUrl, true);
            if (map) layer.addTo(map);
            return layer;
        }
        if (chosen.key !== primary) layer.setUrl(withKey(primaryUrl, chosen.key));
        function switchTo(backup) {
            if (!active || switched || !backup || backup === primary) return;
            switched = true;
            markStandby();
            layer.setUrl(withKey(primaryUrl, backup));
        }
        if (chosen.key === chosen.backup && chosen.backup) switched = true;
        layer.on("remove", () => { active = false; });
        layer.on("tileerror", () => {
            if (!active || switched || pending) return;
            const now = Date.now();
            failures = failures.filter(t => now - t <= 10000);
            failures.push(now);
            if (failures.length < 3) return;
            pending = true;
            ready.then(({backup}) => switchTo(backup)).finally(() => { pending = false; });
        });
        if (map) layer.addTo(map);
        return layer;
    }
    function isMapFailure(event) {
        const error = event?.error || event;
        const status = Number(error?.status);
        const context = String(error?.url || "") + " " + String(error?.message || "");
        // Do not rotate keys for custom GeoJSON or unrelated application errors.
        return /(?:https?:\/\/)?api\.maptiler\.com\//i.test(context) &&
            ([401,403,429].includes(status) || (status >= 500 && status <= 599) ||
             /\b(?:401|403|429|5\d\d)\b|failed to fetch|networkerror/i.test(context));
    }
    function vector(map, primaryUrl, chosen) {
        if (!chosen.backup || chosen.key === chosen.backup) return;
        let switched = false;
        map.on("error", event => {
            if (switched || !isMapFailure(event)) return;
            switched = true;
            markStandby();
            map.setStyle(withKey(primaryUrl, chosen.backup), {diff:false});
        });
    }
    root.NoidaMapProvider = Object.freeze({useStreetTiles, streetStyle, choose, leaflet, vector, withKey, isMapFailure});
})(globalThis);
