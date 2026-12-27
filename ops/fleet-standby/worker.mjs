// Read-only adapter for one trusted split processing service. No public proxy.
export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin");
    const url = new URL(request.url);
    const nearby = url.pathname === "/api/buses/nearby";
    if (!origin || !env.WEB_ORIGINS?.split(",").map(s => s.trim()).includes(origin) ||
        request.method !== "GET" || (!nearby && url.pathname !== "/api/buses")) {
      return new Response(null, {status: 403});
    }
    const headers = new Headers({"access-control-allow-origin": origin, "vary":"Origin",
      "access-control-expose-headers":"Retry-After, X-Tracker-Poll-After",
      "cache-control":"private, no-store", "content-type":"application/json",
      "x-content-type-options":"nosniff"});
    const error = status => Response.json({detail:"Standby unavailable"}, {status, headers});
    if (!/^https:\/\/[a-z0-9.-]+$/i.test(env.PROCESSING_ORIGIN || "") ||
        !(env.STANDBY_READ_TOKEN?.length >= 32)) return error(503);
    const target = new URL(url.pathname, env.PROCESSING_ORIGIN);
    if (nearby) {
      for (const [key, min, max] of [["lat",-90,90],["lon",-180,180],["radius",0,25]]) {
        const raw = url.searchParams.get(key);
        if (!raw || !raw.trim() || !Number.isFinite(+raw) || +raw < min || +raw > max ||
            (key === "radius" && +raw === 0)) return error(400);
        target.searchParams.set(key, String(+raw));
      }
    }
    try {
      const upstream = await fetch(target, {redirect:"manual", signal:AbortSignal.timeout(7000),
        headers:{"x-tracker-worker-token":env.STANDBY_READ_TOKEN, "accept":"application/json"}});
      if (![200, 429, 503].includes(upstream.status) ||
          !upstream.headers.get("content-type")?.startsWith("application/json")) return error(503);
      for (const name of ["retry-after","x-tracker-poll-after"]) {
        if (upstream.headers.has(name)) headers.set(name, upstream.headers.get(name));
      }
      return new Response(upstream.body, {status:upstream.status, headers});
    } catch { return error(503); }
  }
};
