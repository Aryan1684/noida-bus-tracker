// Cloudflare Worker for public snapshots only. Never call the provider here.
const origin = "https://noida-bus-tracker.onrender.com/api/buses";
const publicSite = "https://noidabus.netlify.app";
const headers = {
    "Access-Control-Allow-Origin": publicSite,
    "Access-Control-Expose-Headers": "X-Tracker-Poll-After, Retry-After",
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
};
function reply(response) {
    const out = new Headers(headers);
    for (const key of ["Retry-After", "X-Tracker-Poll-After"]) {
        const value = response.headers.get(key);
        if (value) out.set(key, value);
    }
    return new Response(response.body, { status: response.status, headers: out });
}

export default {
    async fetch(request, env, ctx) {
        const url = new URL(request.url);
        if (request.method !== "GET" || url.pathname !== "/api/buses" || url.search ||
            request.headers.has("Authorization") || request.headers.has("Cookie") ||
            request.headers.has("X-App-Version")) {
            return new Response("{}", {status: 400, headers});
        }
        const key = new Request(url.href);
        const cache = caches.default;
        const hit = await cache.match(key).catch(() => null);
        if (hit) return reply(hit);
        try {
            // Fixed destination, no incoming cookies, location, tokens or request headers.
            const response = await fetch(origin, {redirect: "manual", signal: AbortSignal.timeout(12000)});
            if (!response.headers.get("Content-Type")?.includes("application/json") ||
                response.status >= 300 && response.status < 400) {
                return new Response("{}", {status: 502, headers});
            }
            if (response.status === 200 && !response.headers.has("Set-Cookie")) {
                const snapshot = await response.clone().json();
                if (snapshot.feed_state === "available" && snapshot.buses?.length &&
                    !snapshot.maintenance && !snapshot.buses.some(bus=>bus.snapshot_stale)) {
                    const entry = reply(response.clone());
                    entry.headers.set("Cache-Control", "public, max-age=5");
                    ctx.waitUntil(cache.put(key, entry).catch(() => {}));
                }
            }
            return reply(response);
        } catch {
            return new Response("{}", {status: 503, headers});
        }
    },
};
