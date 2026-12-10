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
        if (/^deploy-preview-\d+--noidabus\.netlify\.app$/.test(hostname) || /\.run\.app$/i.test(hostname)) return "/fleet-data";
        return "https://noida-bus-tracker.onrender.com";
    }
    const baseUrl = resolveApiBase(API_BASE_URL,location.hostname);
    const standbyUrl = "https://noida-bus-tracker-standby.vercel.app";
    // Only production web fleet reads; never retry writes, admin, geocoding or analytics.
    function createFleetReader(fetcher, clock = Date.now, random = Math.random) {
        let nextPrimary = 0, nextBackup = 0, standbyActive = false, probe = null;
        const retryWindow = () => 60000 + Math.floor(random()*15000);
        const abort = ms => AbortSignal.timeout(ms);
        function distance(a,b,c,d) {
            const rad = x => x*Math.PI/180;
            const h = Math.sin(rad(c-a)/2)**2 + Math.cos(rad(a))*Math.cos(rad(c))*Math.sin(rad(d-b)/2)**2;
            return 12742*Math.asin(Math.sqrt(Math.min(1,h)));
        }
        async function backup(url, options) {
            if (clock() < nextBackup) return null;
            try {
                const response = await fetcher(standbyUrl+"/api/buses", {method:"GET", cache:"no-store", signal:abort(6000)});
                if (!response.ok) throw Error("standby unavailable");
                const body = await response.json();
                if (!Array.isArray(body?.buses) || body.maintenance === true) throw Error("invalid standby");
                const age = Number(body.snapshot_age_seconds ?? body.age_seconds);
                if (!Number.isFinite(age) || age < 0 || age > 900) throw Error("expired or unverified snapshot");
                let buses = body.buses.filter(bus => {
                    const fix = Number(bus.gps_fix_time);
                    return Number.isFinite(fix) && fix > 946684800 && fix*1000 <= clock()+120000 && clock()-fix*1000 < 3600000;
                }).map(bus => ({...bus, data_stale:true, is_stale:true, snapshot_stale:true,
                    snapshot_age_seconds:age, prediction_available:false,prediction_applied:false,
                    forecast_3m_available:false,forecast_3m:null,movement_is_current:false,
                    movement_label:"Last known movement",location_label:"Last known location",
                    heading:null,gps_heading:null,speed_valid:false}));
                const total = buses.length;
                if (url.pathname === "/api/buses/nearby") {
                    const lat=Number(url.searchParams.get("lat")),lon=Number(url.searchParams.get("lon")),radius=Number(url.searchParams.get("radius"));
                    if (![lat,lon,radius].every(Number.isFinite) || Math.abs(lat)>90 || Math.abs(lon)>180 || radius<=0 || radius>25) return null;
                    buses = buses.map(bus=>({...bus,distance_km:distance(lat,lon,Number(bus.latitude),Number(bus.longitude))}))
                        .filter(bus=>Number.isFinite(bus.distance_km)&&bus.distance_km<=radius).sort((a,b)=>a.distance_km-b.distance_km);
                }
                standbyActive=true;
                return new Response(JSON.stringify({...body,buses,count:buses.length,total_buses:total,
                    data_stale:true,standby:true,feed_state:"standby",fallback:false}),
                    {status:200,headers:{"Content-Type":"application/json","X-Tracker-Poll-After":"45"}});
            } catch (_) {
                standbyActive=false; nextBackup=clock()+30000+Math.floor(random()*10000); return null;
            }
        }
        async function primary(resource, options, timeoutMs) {
            return fetcher(resource,{...options,signal:abort(timeoutMs)});
        }
        return async function read(resource, options={}, timeoutMs=15000) {
            const url = new URL(resource, "https://noidabus.netlify.app");
            if (location.hostname !== "noidabus.netlify.app" || API_BASE_URL ||
                url.origin !== baseUrl || !["/api/buses","/api/buses/nearby"].includes(url.pathname) ||
                (options.method && options.method.toUpperCase()!=="GET") || options.body) {
                return primary(resource, options, timeoutMs);
            }
            if (standbyActive && clock()<nextPrimary) {
                const cached=await backup(url,options); if(cached) return cached;
            }
            let response, error;
            try {
                response = await primary(resource, options, Math.min(timeoutMs,10000));
                // Respect deliberate maintenance, invalid requests and rate limiting.
                if (![500,502,503,504].includes(response.status)) {
                    if(response.ok){standbyActive=false;nextPrimary=0;nextBackup=0;}
                    return response;
                }
                const body = await response.clone().json().catch(()=>null);
                if(body?.maintenance===true || body?.detail?.code==="maintenance" || body?.detail?.code==="traffic_busy") return response;
            } catch(e) {error=e;}
            nextPrimary=clock()+retryWindow();
            const cached = await backup(url,options);
            if(cached) return cached;
            if(response) return response;
            throw error || Error("Primary and standby unavailable");
        };
    }
    const readFleet = typeof window.fetch === "function" ? createFleetReader(window.fetch.bind(window)) : undefined;
    window.NoidaApiConfig = Object.freeze({baseUrl, readFleet, createFleetReader});
})();
