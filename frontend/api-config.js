/* Public deployment setting. Do not place secrets here.
   Set API_BASE_URL to an HTTPS backend URL or a same-origin proxy path.
   Empty means auto-select by hostname. This is not a URL-query override. */
(function () {
    "use strict";
    const API_BASE_URL = "";
    function resolveApiBase(configured, hostname) {
        if (typeof configured === "string" && configured.trim()) {
            const raw = configured.trim().replace(/\/+$/, "");
            if (raw.startsWith("/") && !raw.startsWith("//") && !/[?#\\\s]/.test(raw)) return raw;
            try {
                const u = new URL(raw);
                const local = ["localhost","127.0.0.1","[::1]"].includes(u.hostname);
                if ((u.protocol === "https:" || (u.protocol === "http:" && local)) &&
                    !u.username && !u.password && !u.search && !u.hash) return u.href.replace(/\/+$/, "");
            } catch (_) {}
            throw new Error("Invalid configured tracker API base URL");
        }
        if (["localhost","127.0.0.1","[::1]"].includes(hostname)) return "http://127.0.0.1:8000";
        if (/^deploy-preview-\d+--(?:noidabus|noidabustt)\.netlify\.app$/.test(hostname) || /\.run\.app$/i.test(hostname)) return "/fleet-data";
        return "https://noida-bus-tracker-processing.onrender.com";
    }
    const baseUrl = resolveApiBase(API_BASE_URL,location.hostname);
    // Enable only after the standby passes the deployment health checks.
    const STANDBY_ORIGIN = "";
    async function fetchFleet(resource, options = {}) {
        const path = resource.startsWith(baseUrl + "/") ? resource.slice(baseUrl.length) : "";
        if (!/^https:\/\/[a-z0-9.-]+$/i.test(STANDBY_ORIGIN) ||
            !/^\/api\/buses(?:\/nearby)?(?:\?|$)/.test(path) ||
            (options.method && options.method !== "GET") || options.headers ||
            options.body || !AbortSignal.any || !AbortSignal.timeout) return fetch(resource, options);
        let primary;
        try {
            const timeout = AbortSignal.timeout(5500);
            const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
            primary = await fetch(resource, {...options, signal});
            if (primary.ok) {
                await primary.clone().arrayBuffer();
                return primary;
            }
            if (![500,502,503,504,521,522,523,524,530].includes(primary.status)) return primary;
            if (primary.status === 503) {
                const body = await primary.clone().json().catch(() => null);
                if (body?.maintenance || body?.kind === "sleep" || body?.detail?.code === "traffic_busy")
                    return primary;
            }
        } catch (error) {
            if (options.signal?.aborted || error.name === "AbortError") throw error;
        }
        const deadline = AbortSignal.timeout(8000);
        try {
            const response = await fetch(STANDBY_ORIGIN + path, {
                signal: options.signal ? AbortSignal.any([options.signal, deadline]) : deadline,
                cache:"no-store", credentials:"omit", redirect:"error", referrerPolicy:"no-referrer"
            });
            if (response.ok || !primary || response.status === 429 || response.status === 503) return response;
            return primary;
        } catch (error) {
            if (primary && !options.signal?.aborted) return primary;
            throw error;
        }
    }
    window.NoidaApiConfig = Object.freeze({baseUrl, fetchFleet});
})();
