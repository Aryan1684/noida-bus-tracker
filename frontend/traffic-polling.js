/* Shared browser polling policy. No network calls or user data. */
(function (root) {
    "use strict";
    function createPollPolicy(normalMs, clock = Date.now, random = Math.random) {
        let failures = 0, cooldownUntil = 0, recommendedMs = normalMs;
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
        function delay() { return Math.max(recommendedMs, remaining()) + random() * 5000; }
        function enrichmentDelay() { return Math.max(5000, recommendedMs > normalMs ? recommendedMs : 0, remaining()) + random() * 2000; }
        return { observe, fail, remaining, delay, enrichmentDelay };
    }
    root.NoidaTrafficPolling = Object.freeze({ createPollPolicy });
})(globalThis);
