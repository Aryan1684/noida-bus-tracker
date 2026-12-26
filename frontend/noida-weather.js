(() => {
    "use strict";
    const interval = 15 * 60 * 1000;
    const endpoint = "https://api.open-meteo.com/v1/forecast?latitude=28.57&longitude=77.39" +
        "&current=temperature_2m,relative_humidity_2m,wind_speed_10m,weather_code,visibility,is_day" +
        "&daily=sunrise,sunset&forecast_days=1&timeformat=unixtime&timezone=Asia%2FKolkata";
    function describe(data, now) {
        const v = data?.current;
        if (!v || !Number.isFinite(v.time) || !Number.isFinite(v.temperature_2m) ||
            !Number.isInteger(v.weather_code) || ![0,1].includes(v.is_day) ||
            now - v.time*1000 > 3600000 || v.time*1000 > now+300000) return null;
        const code = v.weather_code, visibility = v.visibility;
        const measured = Number.isFinite(visibility) && visibility >= 0;
        const fog = measured ? (visibility < 300 ? "dense" : visibility <= 1000 ? "light" : "")
            : (code === 45 || code === 48 ? "light" : "");
        const rain = (code >= 51 && code <= 67) || (code >= 80 && code <= 82) || code >= 95;
        const frost = v.temperature_2m < 5;
        const sunrise = data.daily?.sunrise?.[0], sunset = data.daily?.sunset?.[0];
        const night = Number.isFinite(sunrise) && Number.isFinite(sunset) && sunrise < sunset
            ? now < sunrise*1000 || now >= sunset*1000 : !v.is_day;
        const dusk = Number.isFinite(sunset) && Math.abs(sunset*1000-now) < 1800000;
        const sky = fog ? "fog" : rain ? "rain" : frost ? "cold" : dusk ? "sunset"
            : night ? "night" : code === 3 ? "cloudy" : "day";
        const conditions = [];
        if (fog) conditions.push(fog === "dense" ? "Dense fog" : "Light fog");
        if (rain) conditions.push(code >= 95 ? "Thunderstorms" : code < 60 ? "Drizzle" : code >= 80 ? "Showers" : "Rain");
        if (!conditions.length) conditions.push(([71,73,75,77,85,86].includes(code) ? "Snow" :
            ["Clear", "Mainly clear", "Partly cloudy", "Overcast"][code]) || "Cloudy");
        const condition = conditions.join(" · ");
        const stats = [];
        if (Number.isFinite(visibility) && visibility >= 0)
            stats.push("Visibility " + (visibility < 1000 ? Math.round(visibility)+" m" : (visibility/1000).toFixed(1)+" km"));
        if (Number.isFinite(v.relative_humidity_2m)) stats.push("Humidity " + Math.round(v.relative_humidity_2m)+"%");
        if (Number.isFinite(v.wind_speed_10m)) stats.push("Wind " + Math.round(v.wind_speed_10m)+" km/h");
        return {sky, fog, rain, frost, night, title: Math.round(v.temperature_2m)+"°C · "+condition, details: stats.join(" · "), time:v.time*1000};
    }
    if (typeof module !== "undefined") { module.exports = describe; return; }
    const card = document.getElementById("noidaWeather");
    const source = document.getElementById("wxSource");
    const clock = new Intl.DateTimeFormat("en-IN",{timeZone:"Asia/Kolkata",hour:"numeric",minute:"2-digit"});
    let open = document.documentElement.dataset.trackerOpen === "true";
    let pending, next = 0, previous, snapshot, delayed = false;
    function render(data, delayed=false) {
        card.dataset.sky = data?.sky || "neutral";
        card.dataset.fog = data?.fog || "";
        for (const key of ["rain","frost","night"]) card.dataset[key] = String(!!data?.[key]);
        document.getElementById("finder-title").textContent = data?.title || "Find your bus";
        document.getElementById("wxDetail").textContent = data?.details || "Choose a starting point below.";
        source.hidden = !open;
        source.querySelector("span").textContent = data ? (delayed ? "Last available" : "Noida estimate") +
            " · " + clock.format(data.time) + " IST" : "Weather unavailable";
    }
    async function update() {
        if (!open || document.hidden || pending) return;
        if (snapshot) {
            // Recompute sunset between polls without fetching another forecast.
            previous = describe(snapshot,Date.now());
            if (!previous) snapshot = null;
            render(previous,delayed);
        }
        if (Date.now()<next) return;
        pending = new AbortController();
        const timer = setTimeout(()=>pending.abort(),8000);
        try {
            const response = await fetch(endpoint,{signal:pending.signal,referrerPolicy:"no-referrer"});
            const raw = response.ok && await response.json();
            const data = describe(raw,Date.now());
            if (!data) throw Error("No fresh weather");
            if (open) {
                snapshot = raw; delayed = false; previous = data;
                render(data);
                next = Date.now()+interval;
            }
        } catch {
            if (open) { delayed = true; render(previous,true); next = Date.now()+120000; }
        } finally { clearTimeout(timer); pending=null; }
    }
    // Visual QA links are limited to Netlify previews and never report simulated data as live.
    if (typeof location !== "undefined" && /^deploy-preview-\d+--(?:noidabustt|noidabus)\.netlify\.app$/.test(location.hostname)) {
        const mode = new URLSearchParams(location.search).get("weather");
        const samples = {dense:[180,8,45,0],light:[700,12,45,1],rain:[3500,15,63,0],frost:[600,3,45,0],night:[6000,18,0,0]};
        if (Object.hasOwn(samples,mode)) {
            const [visibility,temperature_2m,weather_code,is_day] = samples[mode];
            render(describe({current:{visibility,temperature_2m,weather_code,is_day,time:Date.now()/1000}},Date.now()));
            source.hidden=false;
            source.textContent="Weather preview · Simulated conditions";
            return;
        }
    }
    window.addEventListener("tracker-availability", e=>{
        open = e.detail;
        if (!open) { pending?.abort(); previous=snapshot=null; next=0; render(null); }
        else update();
    });
    document.addEventListener("visibilitychange",update);
    setInterval(update,60000);
    update();
})();
