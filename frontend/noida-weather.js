(() => {
    "use strict";
    const interval = 15 * 60 * 1000;
    const endpoint = "https://api.open-meteo.com/v1/forecast?latitude=28.57&longitude=77.39" +
        "&current=temperature_2m,relative_humidity_2m,wind_speed_10m,weather_code,visibility,is_day" +
        "&daily=sunset&forecast_days=1&timeformat=unixtime&timezone=Asia%2FKolkata";
    function describe(data, now) {
        const v = data?.current;
        if (!v || !Number.isFinite(v.time) || !Number.isFinite(v.temperature_2m) ||
            !Number.isInteger(v.weather_code) || ![0,1].includes(v.is_day) ||
            now - v.time*1000 > 3600000 || v.time*1000 > now+300000) return null;
        const code = v.weather_code, visibility = v.visibility;
        const limited = Number.isFinite(visibility) && visibility >= 0 && visibility < 1000;
        const sunset = Math.abs(data.daily?.sunset?.[0] - v.time) < 1800;
        let sky = sunset ? "sunset" : v.is_day ? "day" : "night";
        let condition = ["Clear", "Mainly clear", "Partly cloudy", "Overcast"][code] || "Cloudy";
        if (code >= 51) {
            sky = "rain";
            condition = code >= 95 ? "Thunderstorms" : (code >= 71 && code <= 77) || code >= 85 ? "Snow" :
                code < 60 ? "Drizzle" : code >= 80 ? "Showers" : "Rain";
        } else if (limited || code === 45 || code === 48) {
            sky = "fog";
            condition = limited && visibility < 200 ? "Very low visibility" : code === 45 || code === 48 ? "Fog" : "Low visibility";
        } else if (v.temperature_2m < 5) sky = "cold";
        else if (sky === "day" && code === 3) sky = "cloudy";
        const stats = [];
        if (Number.isFinite(visibility) && visibility >= 0)
            stats.push("Visibility " + (visibility < 1000 ? Math.round(visibility)+" m" : (visibility/1000).toFixed(1)+" km"));
        if (Number.isFinite(v.relative_humidity_2m)) stats.push("Humidity " + Math.round(v.relative_humidity_2m)+"%");
        if (Number.isFinite(v.wind_speed_10m)) stats.push("Wind " + Math.round(v.wind_speed_10m)+" km/h");
        return {sky, title: Math.round(v.temperature_2m)+"°C · "+condition, details: stats.join(" · "), time:v.time*1000};
    }
    if (typeof module !== "undefined") { module.exports = describe; return; }
    const card = document.getElementById("noidaWeather");
    const source = document.getElementById("wxSource");
    const clock = new Intl.DateTimeFormat("en-IN",{timeZone:"Asia/Kolkata",hour:"numeric",minute:"2-digit"});
    let open = document.documentElement.dataset.trackerOpen === "true";
    let pending, next = 0, previous;
    function render(data, delayed=false) {
        card.dataset.sky = data?.sky || "neutral";
        document.getElementById("finder-title").textContent = data?.title || "Find your bus";
        document.getElementById("wxDetail").textContent = data?.details || "Choose a starting point below.";
        source.hidden = !open;
        source.querySelector("span").textContent = data ? (delayed ? "Last available" : "Noida estimate") +
            " · " + clock.format(data.time) + " IST" : "Weather unavailable";
    }
    async function update() {
        if (!open || document.hidden || pending) return;
        if (previous && Date.now()-previous.time > 3600000) { previous=null; render(null); }
        if (Date.now()<next) return;
        pending = new AbortController();
        const timer = setTimeout(()=>pending.abort(),8000);
        try {
            const response = await fetch(endpoint,{signal:pending.signal,referrerPolicy:"no-referrer"});
            const data = response.ok && describe(await response.json(),Date.now());
            if (!data) throw Error("No fresh weather");
            if (open) {
                previous = data;
                render(data);
                next = Date.now()+interval;
            }
        } catch {
            if (open) { render(previous,true); next = Date.now()+120000; }
        } finally { clearTimeout(timer); pending=null; }
    }
    window.addEventListener("tracker-availability", e=>{
        open = e.detail;
        if (!open) { pending?.abort(); next=0; render(null); }
        else update();
    });
    document.addEventListener("visibilitychange",update);
    setInterval(update,60000);
    update();
})();
