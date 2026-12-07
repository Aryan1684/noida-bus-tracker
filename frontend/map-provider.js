/* Optional, authorized MapTiler standby. Browser keys must be origin-restricted. */
(function (root) {
    "use strict";
    const RETRY_MS = 15 * 60 * 1000;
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
            }).then(data => typeof data?.standby_browser_key === "string" ? data.standby_browser_key.trim() : "").catch(() => "") : Promise.resolve("");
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
        const backup = await config();
        const standby = backup && backup !== primary ? backup : "";
        return {key: standby && readUntil() > Date.now() ? standby : primary, backup:standby};
    }
    function leaflet(layer, primaryUrl) {
        let active = true, switched = false, failures = [], pending = false;
        const primary = new URL(primaryUrl).searchParams.get("key");
        const ready = choose(primary);
        function switchTo(backup) {
            if (!active || switched || !backup || backup === primary) return;
            switched = true;
            markStandby();
            layer.setUrl(withKey(primaryUrl, backup));
        }
        ready.then(({key,backup}) => { if (key === backup && backup) switchTo(backup); });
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
    root.NoidaMapProvider = Object.freeze({choose, leaflet, vector, withKey, isMapFailure});
})(globalThis);
