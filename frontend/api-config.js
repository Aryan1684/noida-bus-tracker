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
    const backupURL = "https://noida-bus-tracker.vercel.app/api/gps-backup";
    function showBackup(active) {
        if (typeof document === "undefined" || !document.body) return;
        let note = document.getElementById("backupGpsStatus");
        if (!active) { note?.remove(); return; }
        if (note) return;
        note = document.createElement("div");
        note.id = "backupGpsStatus";
        note.setAttribute("role","status");
        note.textContent = "Backup GPS · Predictions unavailable";
        note.style.cssText = "position:fixed;top:calc(5px + env(safe-area-inset-top));left:50%;transform:translateX(-50%);background:#192342;color:#fffbed;padding:5px 11px;border-radius:20px;font:600 11px system-ui;white-space:nowrap;pointer-events:none;z-index:9999";
        document.body.append(note);
    }

    function distance(lat, lon, bus) {
        const rad = Math.PI / 180;
        const a = Math.sin((bus.latitude-lat)*rad/2)**2 +
            Math.cos(lat*rad)*Math.cos(bus.latitude*rad)*Math.sin((bus.longitude-lon)*rad/2)**2;
        return 12742 * Math.asin(Math.min(1,Math.sqrt(a)));
    }

    // Keep user coordinates on the device during failover. Only public fleet data
    // comes from Vercel. No location, credentials, referrer or cache buster follows.
    async function backup(path, signal, silent=false) {
        const response = await fetch(backupURL, {
            signal, cache:"no-store", credentials:"omit", redirect:"error", referrerPolicy:"no-referrer"
        });
        if (!response.ok) { if (!silent) showBackup(false); return response; }
        const data = await response.json();
        if (data.mode !== "gps-only" || data.feed_state !== "available" ||
            !Array.isArray(data.buses) || !data.buses.length) throw Error("GPS unavailable");
        const now = Date.now()/1000;
        data.buses = data.buses.filter(b => b?.bus_id && Number.isFinite(b.latitude) &&
            Number.isFinite(b.longitude) && Number.isFinite(b.gps_fix_time) &&
            b.gps_fix_time <= now + 30 && now - b.gps_fix_time < 120);
        if (!data.buses.length) throw Error("Expired GPS backup");
        if (path.startsWith("/api/buses/nearby")) {
            const q = new URL(path, location.origin).searchParams;
            const lat = Number(q.get("lat")), lon = Number(q.get("lon")), radius = Number(q.get("radius") ?? 5);
            if (!q.get("lat") || !q.get("lon") || !(Math.abs(lat)<=90 && Math.abs(lon)<=180 &&
                radius>0 && radius<=25)) throw Error("Invalid nearby search");
            data.total_buses = data.buses.length;
            data.radius_km = radius;
            data.buses = data.buses.filter(b => {
                const km = distance(lat, lon, b);
                b.distance_km = Math.round(km*100)/100;
                return km <= radius;
            }).sort((a,b)=>a.distance_km-b.distance_km);
        }
        data.count = data.buses.length;
        if (!silent) showBackup(true);
        return new Response(JSON.stringify(data), {headers:{
            "Content-Type":"application/json","Cache-Control":"no-store","X-Tracker-Poll-After":"30"
        }});
    }

    async function timed(ms, parent, action) {
        const controller = new AbortController();
        const stop = () => controller.abort();
        if (parent?.aborted) stop();
        parent?.addEventListener("abort", stop, {once:true});
        const timer = setTimeout(stop, ms);
        try { return await action(controller.signal); }
        finally {
            clearTimeout(timer);
            parent?.removeEventListener("abort", stop);
        }
    }

    // The main feed has already been parsed to validate the primary response.
    // Let the fleet map consume that result once without parsing GPS history twice.
    const checkedBodies = new WeakMap();
    function fleetBody(response) {
        const body = checkedBodies.get(response);
        checkedBodies.delete(response);
        return body || response.json();
    }
    // A healthy HTTP snapshot can still contain only old GPS timestamps.
    // Probe the public standby off the critical path and reuse fresh fixes on
    // the next map tick. Never forward search coordinates to the standby.
    let nextProbe = 0, recentBackup = [];
    function supplementFleet(body) {
        const now = Date.now();
        const rows = body?.buses;
        if (!rows?.length || body.maintenance ||
            !rows.every(b=>Number.isFinite(b?.gps_fix_time) && now-b.gps_fix_time*1000>=120000)) return false;
        if (now >= nextProbe) {
            nextProbe = now + 45000;
            timed(7000, undefined, signal=>backup("/api/buses",signal,true))
                .then(res=>res.ok ? res.json() : null)
                .then(data=>{recentBackup=data?.buses || [];})
                .catch(()=>{recentBackup=[];});
        }
        const fresh = recentBackup.filter(b=>now-b.gps_fix_time*1000<120000 && b.gps_fix_time*1000<=now+30000);
        if (!fresh.length) return false;
        const merged = new Map(rows.map(b=>[b.bus_id,b]));
        for (const b of fresh) merged.set(b.bus_id,{...b,gps_age_seconds:Math.max(0,now/1000-b.gps_fix_time)});
        body.buses = [...merged.values()];
        body.count = body.buses.length;
        return true;
    }
    async function fetchFleet(resource, options = {}) {
        const path = resource.startsWith(baseUrl + "/") ? resource.slice(baseUrl.length) : "";
        if (!/^\/api\/buses(?:\/nearby)?(?:\?|$)/.test(path) ||
            (options.method && options.method !== "GET") || options.headers ||
            options.body || options.signal?.aborted) return fetch(resource, options);
        // Probe Render first on every normal polling cycle, including after recovery.
        try {
            const primary = await timed(7000, options.signal, async signal => {
                const res = await fetch(resource, {...options,signal});
                if (!res.ok && ![500,502,503,504,521,522,523,524,530].includes(res.status)) return res;
                const body = await res.clone().json().catch(()=>null);
                if (body?.maintenance || body?.kind === "sleep" || body?.detail?.code === "traffic_busy") return res;
                if (!res.ok || !Array.isArray(body?.buses) ||
                    (body.feed_state && !["available","empty"].includes(body.feed_state)) ||
                    (body.buses.length && body.buses.every(bus=>bus?.snapshot_stale))) return null;
                if (path === "/api/buses") checkedBodies.set(res,body);
                return res;
            });
            if (primary) {
                const data = checkedBodies.get(primary);
                showBackup(Boolean(data && supplementFleet(data)));
                return primary;
            }
        } catch (error) {
            if (options.signal?.aborted) throw error;
        }
        if (options.signal?.aborted) throw options.signal.reason;
        try { return await timed(11000, options.signal, signal=>backup(path,signal)); }
        catch (error) { showBackup(false); throw error; }
    }
    window.NoidaApiConfig = Object.freeze({baseUrl, fetchFleet, fleetBody});
})();
