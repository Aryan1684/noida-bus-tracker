/* Shared browser polling policy. No network calls or user data. */
(function (root) {
    "use strict";
    function createPollPolicy(normalMs, clock = Date.now, random = Math.random) {
        let failures = 0, cooldownUntil = 0, recommendedMs = normalMs;
        // A common epoch grid with a fixed per-client phase within each web polling cycle.
        // Spread network I/O across the cycle instead of a synchronized burst.
        const phase = [5000, 10000].includes(normalMs) ? Math.floor(random() * normalMs) : null;
        function fail(retryAfter) {
            failures = Math.min(failures + 1, 5);
            const seconds = Number(retryAfter);
            const retryMs = Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds * 1000, 300000) : 0;
            const backoff = Math.min(120000, normalMs * 2 ** failures);
            cooldownUntil = Math.max(cooldownUntil, clock() + Math.max(retryMs, backoff) + random() * 5000);
        }
        function observe(response) {
            if (response.status === 429 || response.status === 503) {
                fail(response.headers.get("Retry-After"));
                return false;
            }
            if (response.ok) {
                failures = 0;
                cooldownUntil = 0;
                const hint = Number(response.headers.get("X-Tracker-Poll-After"));
                recommendedMs = Number.isFinite(hint) ? Math.max(normalMs, Math.min(120000, hint * 1000)) : normalMs;
            }
            return true;
        }
        function remaining() { return Math.max(0, cooldownUntil - clock()); }
        function delay() {
            if (phase === null) return Math.max(recommendedMs, remaining()) + random() * 5000;
            // Honor a 30/45s pressure hint directly, without rounding 45s up to 50s.
            if (recommendedMs > normalMs) return Math.max(recommendedMs, remaining());
            const now = clock();
            const earliest = now + Math.max(1, remaining());
            return Math.ceil((earliest - phase) / normalMs) * normalMs + phase - now;
        }
        function enrichmentDelay() { return Math.max(5000, recommendedMs > normalMs ? recommendedMs : 0, remaining()) + random() * 2000; }
        return { observe, fail, remaining, delay, enrichmentDelay };
    }
    const messages = Object.freeze({
        traffic_busy: "We're experiencing high demand right now. Please try again in a little while.",
        warming: "The tracker is starting up and waiting for its first GPS update.",
        expired: "The upstream bus GPS feed has not refreshed in time.",
        gps_unavailable: "Live bus GPS data is temporarily unavailable.",
        server_unavailable: "The tracking service is temporarily unavailable. Please try again in a little while.",
        timeout: "The tracking server took too long to respond.",
        offline: "Your device appears to be offline. Check your internet connection.",
        connection: "Could not reach the tracking server. Check your connection and try again.",
        network_map: "The route map could not load. Bus tracking may still be available.",
        invalid_request: "This search could not be processed. Check the selected location and radius.",
        invalid_response: "The tracking server returned an incomplete or unexpected response.",
        endpoint_unavailable: "The nearby tracking endpoint is unavailable.",
        maintenance: "The tracker is temporarily under maintenance.",
    });
    function trackerError(code) {
        const error = new Error(messages[code] || messages.server_unavailable);
        error.trackerCode = code;
        return error;
    }
    function responseError(status, body) {
        const code = body?.detail?.code;
        if (body?.maintenance === true) return trackerError("maintenance");
        if (status === 429 || code === "traffic_busy") return trackerError("traffic_busy");
        if (status === 503) {
            if (code === "warming" || code === "expired") return trackerError(code);
            if (code === "available" || code === "empty") return trackerError("gps_unavailable");
            return trackerError("server_unavailable");
        }
        if (status >= 500) return trackerError("server_unavailable");
        if (status === 404 || status === 405) return trackerError("endpoint_unavailable");
        if (status >= 400) return trackerError("invalid_request");
        return trackerError("invalid_response");
    }
    function describeFailure(error, { online = true, retained = false, retryMs = 0 } = {}) {
        let code = error?.trackerCode;
        if (!code) {
            code = !online ? "offline" : ["AbortError", "TimeoutError"].includes(error?.name)
                ? "timeout" : error instanceof SyntaxError ? "invalid_response" : "connection";
        }
        const message = messages[code] || messages.server_unavailable;
        const suffix = retained ? " Showing last known positions, not live GPS." : " Live bus positions are not available yet.";
        const retry = retryMs > 0 ? " We will retry automatically in about " + Math.ceil(retryMs / 1000) + " seconds." : "";
        return {code, message: message + suffix + retry};
    }
    function shouldFallback(error) {
        return error?.trackerCode === "endpoint_unavailable";
    }
    function busVisibilityDeadline(bus, now = Date.now()) {
        // Only the server may extend visibility for a stale recovery fix.
        if (bus?.data_stale === true && bus.is_stale === true &&
            Number.isFinite(bus.last_known_until) && bus.last_known_until * 1000 > now)
            return bus.last_known_until * 1000;
        const raw = bus?.gps_fix_time;
        let fix = raw == null || raw === "" ? NaN : Number(raw);
        if (fix >= 1e15) fix /= 1e6;
        else if (fix >= 1e12) fix /= 1000;
        if (Number.isFinite(fix) && fix >= 946684800 && fix * 1000 <= now + 120000)
            return fix * 1000 + 3600000;
        const previous = bus?._visibilityDeadline;
        if (Number.isFinite(previous)) return previous;
        const value = bus?.gps_age_seconds;
        const age = value == null || value === "" ? NaN : Number(value);
        const snapshot = Number(bus?.snapshot_age_seconds || 0);
        return Number.isFinite(age) && age >= 0 && Number.isFinite(snapshot) && snapshot >= 0
            ? now + (3600 - age - snapshot) * 1000 : Infinity;
    }
    function busVisible(bus, now = Date.now()) { return now < busVisibilityDeadline(bus, now); }
    // A genuine GPS fix can always be displayed, even when reverse geocoding,
    // route enrichment or a newer backend is unavailable.
    function busPlaceLabel(bus, landmarks = [], cachedLabel = null) {
        const clean = value => {
            const label = String(value || "").trim();
            return /^(unknown|unavailable|gps location|last known location|nearby location(?: is)? being resolved|finding nearest landmark\.*)$/i.test(label) ? "" : label;
        };
        const cached = clean(cachedLabel);
        if (cached) return cached;
        const supplied = clean(bus?.nearby_place);
        if (supplied && bus?.nearby_place_source !== "area_fallback") return supplied;
        const lat = bus?.latitude == null || bus.latitude === "" ? NaN : Number(bus.latitude);
        const lon = bus?.longitude == null || bus.longitude === "" ? NaN : Number(bus.longitude);
        if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
            return supplied || clean(bus?.location_label) || "GPS location unavailable";
        }
        let best = null, distance = 1.5;
        for (const point of landmarks) {
            const name = clean(point?.name);
            const pLat = point?.latitude, pLon = point?.longitude;
            if (!name || !Number.isFinite(pLat) || !Number.isFinite(pLon)) continue;
            const km = Math.hypot((pLat-lat)*111.19,(pLon-lon)*111.19*Math.cos(lat*Math.PI/180));
            if (km <= distance) { best = name; distance = km; }
        }
        if (best) return "Near " + best;
        return supplied || clean(bus?.location_label) ||
            (lat >= 28.58 && lat <= 28.66 && lon >= 77.36 && lon <= 77.47
                ? "Greater Noida West (approx.)" : "GPS " + lat.toFixed(5) + ", " + lon.toFixed(5));
    }
    root.NoidaTrafficPolling = Object.freeze({ createPollPolicy, trackerError, responseError, describeFailure, shouldFallback, busVisible, busVisibilityDeadline, busPlaceLabel });
})(globalThis);
