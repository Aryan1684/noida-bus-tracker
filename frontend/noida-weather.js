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
        const intensity = !rain ? 0 : code < 60 ? .45 : [61,66,80].includes(code) ? .7 :
            [63,81].includes(code) ? 1 : 1.55;
        return {sky, fog, rain, intensity, wind:v.wind_speed_10m, frost, night, title: Math.round(v.temperature_2m)+"°C · "+condition, details: stats.join(" · "), time:v.time*1000};
    }
    if (typeof module !== "undefined") { module.exports = describe; return; }
    const card = document.getElementById("noidaWeather");
    // One small surface behind the readings. No full-page animation or per-drop DOM.
    function rainfall(scene) {
        const canvas = document.createElement("canvas");
        canvas.className = "rain-glass";
        const ctx = canvas.getContext("2d");
        if (!ctx) return () => {};
        const reduce = matchMedia("(prefers-reduced-motion: reduce)");
        let strength=0, wind=0, width=0, height=0, drops=[], beads=[];
        let frame=0, last=0, seconds=0, visible=true;

        // A dark upper meniscus, bright lower rim and a sky glint, painted once.
        const bead = document.createElement("canvas");
        bead.width=32; bead.height=40;
        const g=bead.getContext("2d");
        const glass=g.createLinearGradient(0,2,0,38);
        glass.addColorStop(0,"#061827cc");
        glass.addColorStop(.54,"#8cc8ec15");
        glass.addColorStop(.85,"#a2d6ff85");
        glass.addColorStop(1,"#eeffffed");
        g.fillStyle=glass;
        g.beginPath(); g.ellipse(16,20,14,18,0,0,Math.PI*2); g.fill();
        g.fillStyle="#f6ffffe0";
        g.beginPath(); g.ellipse(11,10,4,2,-.5,0,Math.PI*2); g.fill();

        function reset(d, initial) {
            const depth=Math.random()**1.6;
            d.x=Math.random()*(width+height*.4);
            d.y=initial ? Math.random()*height : -Math.random()*24;
            d.speed=(90+depth*200)*(.8+strength*.45);
            d.len=(2+depth*7)*(.6+strength*.55);
            d.alpha=.16+depth*.46;
            d.tilt=.04+wind*.009+Math.random()*.055;
            d.depth=depth;
            d.floor=height-2-Math.random()*(width<760?8:15);
        }
        function resize() {
            width=scene.clientWidth; height=scene.clientHeight;
            const ratio=Math.min(devicePixelRatio||1,1.5);
            canvas.width=Math.round(width*ratio); canvas.height=Math.round(height*ratio);
            ctx.setTransform(ratio,0,0,ratio,0,0);
            const area=width*height;
            drops=Array.from({length:Math.min(280,Math.ceil(area*strength/490))},()=>{
                const d={}; reset(d,true); return d;
            });
            beads=Array.from({length:Math.min(90,Math.ceil(area/1700))},()=>({
                x:Math.random()*width,y:Math.random()*height,r:.6+Math.random()**2*2.25,
                phase:Math.random()*12, period:6+Math.random()*7
            }));
            paint(0);
        }
        function paint(dt) {
            seconds+=dt;
            ctx.clearRect(0,0,width,height);
            ctx.lineCap="round";
            ctx.strokeStyle="#d2eeff";
            const gust=Math.sin(seconds*1.3)*.04+Math.sin(seconds*.46)*.035;
            for (const d of drops) {
                const tilt=d.tilt+gust;
                d.y+=d.speed*dt;
                ctx.beginPath();
                if (d.y<d.floor) {
                    d.x-=tilt*d.speed*dt;
                    ctx.globalAlpha=d.alpha;
                    ctx.lineWidth=.55+.6*d.depth;
                    ctx.moveTo(d.x,d.y);
                    ctx.lineTo(d.x+tilt*d.len,d.y-d.len);
                } else {
                    const t=(d.y-d.floor)/d.speed/.28;
                    if (t>=1 || d.depth<.45) { reset(d,false); continue; }
                    ctx.globalAlpha=(1-t)*.56;
                    ctx.lineWidth=.8;
                    ctx.ellipse(d.x,d.floor,1+t*8,.45+t,0,0,Math.PI*2);
                }
                ctx.stroke();
            }
            for (const b of beads) {
                // Surface tension holds small beads still. Larger ones slip in short bursts.
                const slip=b.r>1.8 ? Math.max(0,Math.sin((seconds+b.phase)*Math.PI*2/b.period)-.72)*3.57 : 0;
                b.y+=slip*slip*dt*32;
                if (b.y>height+5) { b.y=-5; b.x=Math.random()*width; }
                const x=b.x+Math.sin(b.y*.11+b.phase)*.8;
                if (slip>.15) {
                    ctx.globalAlpha=.14*slip;
                    ctx.lineWidth=b.r;
                    ctx.beginPath(); ctx.moveTo(x,b.y); ctx.lineTo(x,b.y-slip*15); ctx.stroke();
                }
                ctx.globalAlpha=.76;
                const h=b.r*(2.3+slip*.7);
                ctx.drawImage(bead,x-b.r,b.y-h/2,2*b.r,h);
            }
            ctx.globalAlpha=1;
        }
        function tick(now) {
            if (now-last>=32) {
                paint(last ? Math.min((now-last)/1000,.065) : 0);
                last=now;
            }
            frame=requestAnimationFrame(tick);
        }
        function sync() {
            cancelAnimationFrame(frame);
            last=0;
            const root=document.documentElement;
            if (strength && visible && !document.hidden && !reduce.matches &&
                !root.hasAttribute("data-reveal") && !root.classList.contains("christmas-motion-off") &&
                !document.body.classList.contains("christmas-motion-off")) frame=requestAnimationFrame(tick);
        }
        const size=new ResizeObserver(resize);
        const view=new IntersectionObserver(([entry])=>{visible=entry.isIntersecting;sync();});
        const state=new MutationObserver(sync);
        return data=>{
            wind=Math.min(26,Math.max(0,Number(data?.wind)||0));
            const next=data?.intensity||0;
            if (strength===next) return;
            strength=next;
            size.disconnect(); view.disconnect(); state.disconnect();
            document.removeEventListener("visibilitychange",sync);
            reduce.removeEventListener?.("change",sync);
            if (strength) {
                scene.append(canvas);
                size.observe(scene); view.observe(scene);
                state.observe(document.documentElement,{attributeFilter:["class","data-reveal"]});
                state.observe(document.body,{attributeFilter:["class"]});
                document.addEventListener("visibilitychange",sync);
                reduce.addEventListener?.("change",sync);
            } else {
                canvas.remove(); canvas.width=canvas.height=0; drops=[]; beads=[];
            }
            sync();
        };
    }
    let updateRain;
    const source = document.getElementById("wxSource");
    const clock = new Intl.DateTimeFormat("en-IN",{timeZone:"Asia/Kolkata",hour:"numeric",minute:"2-digit"});
    let open = document.documentElement.dataset.trackerOpen === "true";
    let pending, next = 0, previous, snapshot, delayed = false;
    function render(data, delayed=false) {
        if (data?.rain && !updateRain && typeof ResizeObserver !== "undefined" &&
            typeof IntersectionObserver !== "undefined") updateRain=rainfall(card.querySelector(".weather-scene"));
        updateRain?.(data);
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
        const samples = {dense:[180,8,45,0],light:[700,12,45,1],drizzle:[3500,19,53,1],storm:[2100,17,65,0],rain:[3500,15,63,0],frost:[600,3,45,0],night:[6000,18,0,0]};
        if (Object.hasOwn(samples,mode)) {
            const [visibility,temperature_2m,weather_code,is_day] = samples[mode];
            render(describe({current:{visibility,temperature_2m,weather_code,is_day,wind_speed_10m:mode==="storm"?24:8,time:Date.now()/1000}},Date.now()));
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
