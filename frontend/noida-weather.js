(() => {
    "use strict";
    const interval = 15 * 60 * 1000;
    const endpoint = "https://api.open-meteo.com/v1/forecast?latitude=28.57&longitude=77.39" +
        "&current=temperature_2m,relative_humidity_2m,wind_speed_10m,weather_code,visibility,is_day,cloud_cover,precipitation,wind_direction_10m" +
        "&daily=sunrise,sunset&forecast_days=1&timeformat=unixtime&timezone=Asia%2FKolkata";
    function describe(data, now) {
        const v = data?.current;
        if (!v || !Number.isFinite(v.time) || !Number.isFinite(v.temperature_2m) ||
            !Number.isInteger(v.weather_code) || ![0,1].includes(v.is_day) ||
            now - v.time*1000 > 3600000 || v.time*1000 > now+300000) return null;
        const code = v.weather_code, visibility = v.visibility;
        const measured = Number.isFinite(visibility) && visibility >= 0;
        // WMO fog and horizontal visibility are independent model outputs.
        // Keep reported fog when the visibility estimate is higher or missing.
        const reportedFog = code === 45 || code === 48;
        const fog = measured && visibility < 300 ? "dense" :
            reportedFog || (measured && visibility <= 1000) ? "light" : "";
        const distance = measured ? Math.max(0, 1 - visibility / 8000) : 0;
        const haze = fog === "dense" ? .94 : fog ? .68 : .48 * distance ** 2;
        const cover = Number.isFinite(v.cloud_cover) ? Math.max(0, Math.min(100,v.cloud_cover)) : 0;
        const cloud = Math.max(cover, [0,20,50,90][code] || 0);
        const wind = Number.isFinite(v.wind_speed_10m) ? Math.max(0,v.wind_speed_10m) : 0;
        // A positive component comes from the east, driving rain to the left.
        const crosswind = Number.isFinite(v.wind_direction_10m)
            ? Math.round(wind * Math.sin(v.wind_direction_10m * Math.PI/180)) : 0;
        const storm = [95,96,99].includes(code);
        const amount = Number.isFinite(v.precipitation) ? Math.max(0,v.precipitation) : 0;
        const rain = (code <= 48 && amount > 0) || (code >= 51 && code <= 67) || (code >= 80 && code <= 82) || storm;
        const frost = v.temperature_2m < 5;
        const sunrise = data.daily?.sunrise?.[0], sunset = data.daily?.sunset?.[0];
        const night = Number.isFinite(sunrise) && Number.isFinite(sunset) && sunrise < sunset
            ? now < sunrise*1000 || now >= sunset*1000 : !v.is_day;
        const dawn = Number.isFinite(sunrise) && Math.abs(sunrise*1000-now) < 1800000;
        const dusk = Number.isFinite(sunset) && Math.abs(sunset*1000-now) < 1800000;
        const phase = dawn ? "dawn" : dusk ? "sunset" : night ? "night" : "day";
        const sky = fog ? "fog" : rain ? "rain" : frost ? "cold" : dusk ? "sunset"
            : night ? "night" : cloud >= 80 ? "cloudy" : "day";
        const conditions = [];
        if (fog) conditions.push(fog === "dense" ? "Dense fog" : "Light fog");
        if (rain) conditions.push(storm ? "Thunderstorms" : code >= 51 && code < 60 ? "Drizzle" : code >= 80 ? "Showers" : "Rain");
        if (!conditions.length) conditions.push(([71,73,75,77,85,86].includes(code) ? "Snow" :
            ["Clear", "Mainly clear", "Partly cloudy", "Overcast"][code]) || "Cloudy");
        const condition = conditions.join(" · ");
        const stats = [];
        if (Number.isFinite(visibility) && visibility >= 0)
            stats.push("Visibility " + (visibility < 1000 ? Math.round(visibility)+" m" : (visibility/1000).toFixed(1)+" km"));
        if (Number.isFinite(v.relative_humidity_2m)) stats.push("Humidity " + Math.round(v.relative_humidity_2m)+"%");
        if (Number.isFinite(v.wind_speed_10m)) stats.push("Wind " + Math.round(v.wind_speed_10m)+" km/h");
        const base = code <= 48 ? .5 : code < 60 ? .45 : [61,66,80].includes(code) ? .7 :
            [63,81].includes(code) ? 1 : 1.55;
        const intensity = rain ? Math.max(base, Math.min(1.9, Math.sqrt(amount))) : 0;
        return {phase, sky, fog, rain, storm, intensity, wind, crosswind, cloud, haze, frost, night,
            title: Math.round(v.temperature_2m)+"°C · "+condition, details: stats.join(" · "), time:v.time*1000};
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

        // Rasterize one discharge behind the skyline. Only its opacity changes during decay.
        const sky=document.createElement("canvas");
        sky.className="storm-sky";
        let storm=false, strikeAt=0, nextStrike=0, origin=0, first=true;
        function strike() {
            const c=sky.getContext("2d");
            if (!c) return;
            const scale=canvas.width/width;
            sky.width=canvas.width; sky.height=canvas.height;
            c.scale(scale,scale);
            origin=width*(width<760 ? .76+Math.random()*.14 : .48+Math.random()*.29);
            const radius=Math.min(width*.38,height*1.25);
            function glow(x,y,r,alpha) {
                const light=c.createRadialGradient(x,y,0,x,y,r);
                light.addColorStop(0,"#eef5ff");
                light.addColorStop(.4,"#a7bfff85");
                light.addColorStop(1,"#829aff00");
                c.globalAlpha=alpha;
                c.fillStyle=light;
                c.fillRect(x-r,y-r,r*2,r*2);
            }
            glow(origin,8,radius,.56);
            for(let i=0;i<9;i++) glow(origin+(Math.random()-.5)*radius,Math.random()*28-10,30+Math.random()*40,.22);
            if (first || Math.random()<.68) {
                const bolt=new Path2D(), forks=new Path2D();
                function arc(path,x,y,end,drift,branch) {
                    path.moveTo(x,y);
                    while(y<end) {
                        const step=2+Math.random()*5;
                        x+=drift*step+(Math.random()-.5)*10;
                        y+=step;
                        path.lineTo(x,y);
                        if (!branch && y<height*.45 && Math.random()<.15)
                            arc(forks,x,y,y+15+Math.random()*35,Math.random()<.5?-.8:.8,true);
                    }
                }
                arc(bolt,origin,-3,height*.71,(Math.random()-.5)*.38,false);
                c.lineJoin="round";
                c.strokeStyle="#b6d6ff";
                c.globalAlpha=.23; c.lineWidth=5; c.stroke(bolt);
                c.globalAlpha=.61; c.lineWidth=.65; c.stroke(forks);
                c.strokeStyle="#f7fcff";
                c.globalAlpha=1; c.lineWidth=1.25; c.stroke(bolt);
            }
            first=false;
        }
        function lightning() {
            if (!storm || reduce.matches || !width || !height) return;
            if (seconds>=nextStrike) {
                strikeAt=seconds;
                nextStrike=seconds+6+Math.random()*10;
                strike();
            }
            const age=seconds-strikeAt;
            if (age<0 || age>1.1) return;
            const value=age>.95 ? 0 : Math.min(1,age/.085)*Math.exp(-Math.max(0,age-.085)*4.8);
            sky.style.opacity=String(value);
            ctx.globalAlpha=value*.45;
            ctx.fillStyle="#c5deff";
            const road=width<760?10:18;
            for(let i=0;i<road;i+=2)
                ctx.fillRect(origin-10+Math.sin(i*5)*6,height-road+i,18+Math.cos(i)*9,1);
            ctx.globalAlpha=1;
        }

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
            d.x=Math.random()*(width+height*.45)-height*(wind<0 ? .4 : .05);
            d.y=initial ? Math.random()*height : -Math.random()*24;
            d.speed=(90+depth*200)*(.8+strength*.45);
            d.len=(2+depth*7)*(.6+strength*.55);
            d.alpha=.18+depth*.51;
            d.tilt=wind*.012+(Math.random()-.5)*.055;
            d.depth=depth;
            d.floor=height-2-Math.random()*(width<760?8:15);
        }
        function resize() {
            width=scene.clientWidth; height=scene.clientHeight;
            const ratio=Math.min(devicePixelRatio||1,1.5);
            canvas.width=Math.round(width*ratio); canvas.height=Math.round(height*ratio);
            ctx.setTransform(ratio,0,0,ratio,0,0);
            const area=width*height;
            drops=Array.from({length:Math.min(280,Math.ceil(area*strength/410))},()=>{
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
            lightning();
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
            if (reduce.matches && storm) {
                sky.style.opacity="0";
                strikeAt=nextStrike=seconds+2;
                paint(0);
            }
            if (strength && visible && !document.hidden && !reduce.matches &&
                !root.hasAttribute("data-reveal")) frame=requestAnimationFrame(tick);
        }
        const size=new ResizeObserver(resize);
        const view=new IntersectionObserver(([entry])=>{visible=entry.isIntersecting;sync();});
        const state=new MutationObserver(sync);
        return data=>{
            const direction=Math.max(-26,Math.min(26,data?.crosswind||0));
            const next=data?.intensity||0;
            if (strength===next && storm===!!data?.storm && (!next || direction===wind)) return;
            wind=direction;
            storm=!!data?.storm;
            if (storm) {
                sky.style.opacity="0";
                scene.insertBefore(sky, scene.querySelector(".city-towers") || scene.firstChild);
                first=true;
                strikeAt=nextStrike=seconds+1.8;
            } else {
                sky.remove();
                sky.width=sky.height=0;
            }
            strength=next;
            size.disconnect(); view.disconnect(); state.disconnect();
            document.removeEventListener("visibilitychange",sync);
            reduce.removeEventListener?.("change",sync);
            if (strength) {
                scene.append(canvas);
                size.observe(scene); view.observe(scene);
                state.observe(document.documentElement,{attributeFilter:["data-reveal"]});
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
    const symbols = {
        Visibility: "M2 12Q12 -3 22 12Q12 27 2 12ZM15 12a3 3 0 1 1-6 0a3 3 0 1 1 6 0",
        Humidity: "M12 2Q5 11 5 15a7 7 0 1 0 14 0Q19 11 12 2ZM9 15q0 3 3 3",
        Wind: "M3 9h10a3 3 0 1 0-3-3M2 13h17a3 3 0 1 0-3-3M5 17h9a2.5 2.5 0 1 1-2.5 2.5"
    };
    function weatherDetails(detail, data) {
        if (!data) {
            detail.textContent = "Choose a starting point below.";
            return;
        }
        detail.replaceChildren();
        for (const stat of data.details.split(" · ").filter(Boolean)) {
            const name = stat.split(" ")[0];
            const metric = document.createElement("span");
            const label = document.createElement("span");
            label.textContent = name + " ";
            const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
            icon.setAttribute("viewBox","0 0 24 24");
            icon.setAttribute("width","16");
            icon.setAttribute("height","16");
            icon.setAttribute("aria-hidden","true");
            const path = document.createElementNS(icon.namespaceURI,"path");
            path.setAttribute("d", symbols[name]);
            icon.append(path);
            metric.title = name;
            metric.append(icon,label,stat.slice(name.length+1));
            detail.append(metric);
        }
    }
    function render(data, delayed=false) {
        if (data?.rain && !updateRain && typeof ResizeObserver !== "undefined" &&
            typeof IntersectionObserver !== "undefined") updateRain=rainfall(card.querySelector(".weather-scene"));
        updateRain?.(data);
        card.dataset.phase = data?.phase || "";
        card.dataset.sky = data?.sky || "neutral";
        card.dataset.fog = data?.fog || "";
        card.dataset.haze = (data?.haze || 0).toFixed(2);
        card.dataset.cloud = String(data?.cloud || 0);
        card.dataset.covered = String(data?.cloud >= 80);
        card.dataset.crosswind = String(data?.crosswind || 0);
        for (const key of ["rain","storm","frost","night"]) card.dataset[key] = String(!!data?.[key]);
        const heading = document.getElementById("finder-title");
        if (data && heading.replaceChildren) {
            const [degrees, ...conditions] = data.title.split(" · ");
            const value = document.createElement("span");
            value.className = "temperature";
            value.textContent = degrees;
            const condition = document.createElement("span");
            condition.textContent = conditions.join(" · ");
            heading.replaceChildren(value, " ", condition);
        } else heading.textContent = data?.title || "Find your bus";
        const detail = document.getElementById("wxDetail");
        if (detail.replaceChildren) weatherDetails(detail, data);
        else detail.textContent = data?.details || "Choose a starting point below.";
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
        if (!previous) {
            source.hidden = false;
            source.querySelector("span").textContent = "Checking weather…";
        }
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
            if (open) {
                delayed = true;
                previous = describe(snapshot,Date.now());
                render(previous,true);
                next = Date.now()+120000;
            }
        } finally { clearTimeout(timer); pending=null; }
    }
    // Visual QA links are limited to Netlify previews and never report simulated data as live.
    if (typeof location !== "undefined" && /^deploy-preview-\d+--(?:noidabustt|noidabus)\.netlify\.app$/.test(location.hostname)) {
        const mode = new URLSearchParams(location.search).get("weather");
        const samples = {
            day:[8000,21,1,1], cloudy:[4000,18,3,1], mist:[1800,16,2,1],
            dense:[180,8,45,0], fog:[200,10,48,1], light:[700,12,45,1], mix:[240,11,63,1],
            drizzle:[3500,19,53,1], heavy:[2100,17,65,0], storm:[2100,17,95,0],
            rain:[3500,15,63,0], frost:[600,3,45,0], night:[9000,18,0,0]
        };
        if (Object.hasOwn(samples,mode)) {
            const [visibility,temperature_2m,weather_code,is_day] = samples[mode];
            render(describe({current:{visibility,temperature_2m,weather_code,is_day,
                wind_speed_10m:["storm","heavy"].includes(mode)?24:8,wind_direction_10m:110,
                relative_humidity_2m:visibility<=1000?96:70,time:Date.now()/1000}},Date.now()));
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
