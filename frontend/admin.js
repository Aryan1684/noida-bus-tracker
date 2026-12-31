const API = window.NoidaApiConfig.baseUrl;
const KEY = "noidaBusAdminToken";
let token = sessionStorage.getItem(KEY) || "";
let map = null;
let layer = null;
let mobileInstallMapInstance = null;
let mobileInstallHeatLayer = null;

function auth() {
    return {
        Accept: "application/json",
        "X-Admin-Token": token
    };
}

async function request(path, {recovery=false, onRetry=()=>{}}={}) {
    return window.NoidaAdminApi.get(API+path,auth(),{recovery,onRetry});
}

function esc(value) {
    return String(value ?? "").replace(/[&<>"']/g, c => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#039;"
    }[c]));
}

function emptyState(box, text = "No data yet.") {
    box.innerHTML = "<p class='muted'>" + esc(text) + "</p>";
}

function tableRows(id, items, labelKey, options = {}) {
    const box = document.getElementById(id);
    box.innerHTML = "";
    if (!items || !items.length) {
        emptyState(box);
        return;
    }
    const max = Math.max(1, ...items.map(item => Number(item.count) || 0));
    items.forEach(item => {
        const label = item[labelKey] ?? item.name ?? "unknown";
        const count = Number(item.count) || 0;
        const visitors = options.visitors ? " · " + (Number(item.visitors) || 0) + " visitors" : "";
        box.innerHTML +=
            "<div class='row'><div class='row-main'><span>" + esc(label) + "</span>" +
            (visitors ? "<small>" + esc(visitors) + "</small>" : "") +
            "</div><div class='row-value'><i style='width:" + Math.round(count / max * 100) + "%'></i><b>" + count + "</b></div></div>";
    });
}

function platformTable(items) {
    const box = document.getElementById("platformTable");
    box.innerHTML = "";
    const labels = {
        web: "Web browser",
        installed_app: "Installed app (PWA)",
        android: "Android app",
        ios: "iOS app",
        unknown: "Unclassified source"
    };
    if (!Array.isArray(items)) { emptyState(box, "Platform data unavailable."); return; }
    const rows = ["web", "installed_app", "android"].map(name=>items.find(x=>x.name===name)||{name,visitors:0,sessions:0,events:0,views:0,selections:0,visitor_share:0});
    rows.push(...items.filter(x=>["ios","unknown"].includes(x.name) && (Number(x.events)>0 || Number(x.visitors)>0)));
    if (!rows.length) {
        emptyState(box, "No platform data yet. New visits will appear here.");
        return;
    }
    rows.forEach(x => {
        box.innerHTML +=
            "<div class='platform-row'><div><strong>" + esc(labels[x.name] || x.name) + "</strong><small>" +
            (x.views || 0) + " views / opens · " + (x.events || 0) + " events · " +
            (x.sessions || 0) + " sessions · " + (x.selections || 0) + " bus selections</small></div>" +
            "<div><b>" + (x.visitors || 0) + "</b><span> visitors</span><small>" +
            Math.round((Number(x.visitor_share) || 0) * 100) + "% of platform visitor counts</small></div></div>";
    });
}

function renderAudienceDownloads(data, period, mobile) {
    const set=(id,value)=>{ document.getElementById(id).textContent=Number.isFinite(value)?value.toLocaleString("en-IN"):"—"; };
    document.getElementById("audiencePeriod").textContent=period||"Selected period";
    document.getElementById("downloadPeriod").textContent=period||"Selected period";
    set("activeWebsiteUsers",data?.website_active);
    set("activeAndroidUsers",data?.android_active);
    set("clicksToday",data?.download_clicks_today);
    set("visitorsToday",data?.download_visitors_today);
    set("opensToday",mobile?.new_installations_today);
    set("downloadClicks",data?.apk_download_clicks);
    set("downloadVisitors",data?.unique_download_visitors);
    set("downloadTotal",data?.apk_download_clicks_all_time);
    if(document.getElementById("downloadHandoffs"))set("downloadHandoffs",data?.apk_download_handoffs_all_time);
    set("downloadUniqueTotal",data?.unique_download_visitors_all_time);
    const versions=document.getElementById("downloadVersions");
    if(Array.isArray(data?.download_versions)&&data.download_versions.length){versions.innerHTML=data.download_versions.map(v=>`<div class="platform-row"><div><strong>${esc(v.version)}</strong><small>${Number(v.clicks)||0} clicks</small></div><div><b>${Number(v.unique_visitors)||0}</b><small>unique visitors</small></div></div>`).join("");}else emptyState(versions,"No recorded version-specific downloads yet.");
    const models = Array.isArray(mobile?.models) ? mobile.models : null;
    const known = models?.filter(m => Array.isArray(m.codes) && m.codes.some(code => String(code).trim()));
    const modelInstalls = known ? known.reduce((sum,m)=>sum+(Number(m.count)||0),0) : undefined;
    set("downloadFirstOpens",mobile?.tracked_first_opens_all_time);
    set("downloadObservedInstalls",mobile?.observed_installations_all_time ?? mobile?.tracked_first_opens_all_time ?? modelInstalls);
    set("downloadModelInstalls",mobile?.model_reported_installations_all_time ?? modelInstalls);
    set("downloadModelTypes",known?.length);
    const total=(data?.website_active||0)+(data?.android_active||0);
    const web=total?Math.round(data.website_active/total*100):0;
    const app=total?100-web:0;
    document.getElementById("audienceWebBar").style.width=web+"%";
    document.getElementById("audienceAndroidBar").style.width=app+"%";
    document.getElementById("audienceShare").setAttribute("aria-label",total?"Website "+web+"%, Android "+app+"% of platform identifiers":"No measured activity or data unavailable");
    document.getElementById("audienceNote").textContent=data?
        (total?"Website "+web+"% · Android "+app+"% · ":"No active users recorded in this period. ")+"Distinct IDs with recorded activity; not people currently online. The same person may use both platforms."
        :"Active-user breakdown unavailable; backend update or refresh required.";
    let since="";
    if(data?.first_download_event_at) {
        const date=new Date(data.first_download_event_at);
        if(!Number.isNaN(date.getTime())) since=" First recorded click: "+date.toLocaleDateString("en-IN",{timeZone:"Asia/Kolkata"})+".";
    }
    document.getElementById("downloadNote").textContent=data?
        "Counts tracked website and native update APK-link clicks, not completed downloads. Observed installation IDs show app usage, not unique physical phones; reinstalling or clearing data can create another ID. Direct URLs and earlier untracked downloads cannot be recovered. "+(since||"No download clicks recorded yet.")
        :"Download tracking data unavailable; backend update or refresh required. Earlier untracked downloads cannot be recovered.";
}

function dailyChart(items) {
    const box = document.getElementById("dailyChart");
    box.innerHTML = "";
    const data = items || [];
    if (!data.length) {
        emptyState(box, "No traffic recorded in this reporting window.");
        return;
    }
    const max = Math.max(1, ...data.map(x => Math.max(
        Number(x.visitors) || 0,
        Number(x.sessions) || 0,
        Number(x.events) || 0
    )));
    const hourly = data.length > 0 && /^\d{2}:\d{2}$/.test(String(data[0].label || ""));
    box.classList.toggle("hourly-series", hourly);
    data.forEach((x, index) => {
        const col = document.createElement("div");
        col.className = "day-col";
        const bars = document.createElement("div");
        bars.className = "day-bars";
        [
            ["visitors", "bar-visitors", "visitors"],
            ["sessions", "bar-sessions", "sessions"],
            ["events", "bar-events", "events"]
        ].forEach(([key, className, label]) => {
            const value = Number(x[key]) || 0;
            const bar = document.createElement("i");
            bar.className = "day-bar " + className;
            bar.style.height = Math.max(2, Math.round(value / max * 145)) + "px";
            bar.title = (x.date || "") + " · " + (x.label || "") + " · " + value + " " + label;
            bars.appendChild(bar);
        });
        const date = document.createElement("span");
        date.textContent = x.label || (x.date || "").slice(5);
        date.title = x.date || "";
        if (hourly && data.length > 24 && index % 4 !== 0 && index !== data.length - 1) date.hidden = true;
        col.appendChild(bars);
        col.appendChild(date);
        box.appendChild(col);
    });
}
function hourlyChart(items) {
    const box = document.getElementById("hourlyChart");
    box.innerHTML = "";
    const data = items || [];
    const max = Math.max(1, ...data.map(x => Number(x.events) || 0));
    let peak = { hour: null, events: -1 };
    data.forEach(x => {
        if ((Number(x.events) || 0) > peak.events) peak = x;
        const col = document.createElement("div");
        col.className = "hour-col";
        col.innerHTML =
            "<div class='hour-bar' style='height:" + Math.max(3, Math.round((Number(x.events) || 0) / max * 125)) + "px' title='" +
            esc(x.label) + " · " + (x.events || 0) + " events · " + (x.visitors || 0) + " visitors'></div>" +
            "<span>" + esc(String(x.hour).padStart(2, "0")) + "</span>";
        box.appendChild(col);
    });
    document.getElementById("peakHour").textContent = peak.hour == null ? "No activity yet" : "Peak " + String(peak.hour).padStart(2, "0") + ":00";
}

let demandData = {};
let searchDemandData = {};
let legacyDemandData = [];
let demandHeat = null;
function renderSelectedDemand() {
    const mode = document.getElementById("demandPlatform")?.value || "web";
    demandMap(mode === "legacy" ? legacyDemandData : mode.startsWith("search_") ? searchDemandData[mode.slice(7)] : demandData[mode], mode);
}
function demandMap(cells, mode = "legacy") {
    const summary = document.getElementById("heatmapSummary");
    if (typeof L === "undefined" || !globalThis.NoidaMapProvider) {
        if (summary) summary.textContent = "Map unavailable; usage counts are unaffected.";
        return;
    }
    if (!map) {
        map = L.map("map").setView([28.5355, 77.3910], 11);
        globalThis.NoidaMapProvider.leaflet(L.tileLayer("https://api.maptiler.com/maps/streets/{z}/{x}/{y}.png?key=", {
            tileSize: 512,
            zoomOffset: -1,
            attribution: "&copy; MapTiler &copy; OpenStreetMap contributors"
        }), "https://api.maptiler.com/maps/streets/{z}/{x}/{y}.png?key=", map);
        layer = L.layerGroup().addTo(map);
    }
    layer.clearLayers();
    if (demandHeat) { map.removeLayer(demandHeat); demandHeat = null; }
    const points = [];
    const valid = (cells || []).filter(x => {
        const lat = Number(x.latitude);
        const lon = Number(x.longitude);
        const shares = Number(x.shares);
        return Number.isFinite(lat) && Number.isFinite(lon) && Number.isFinite(shares) && shares >= (mode.startsWith("search_") ? 1 : 3);
    });
    const metric = mode.startsWith("search_") ? "selected place searches" : "unique consenting identifiers";
    const maxShares = Math.max(1, ...valid.map(x => Number(x.shares)));
    valid.forEach(x => {
        const lat = Number(x.latitude);
        const lon = Number(x.longitude);
        const shares = Number(x.shares);
        const intensity = Math.max(0.25, shares / maxShares);
        points.push([lat, lon]);
        if (mode !== "legacy") {
            const label = shares > 9 ? "9+" : String(shares);
            L.marker([lat, lon], {icon: L.divIcon({className: "demand-count", html: '<span style="display:grid;place-items:center;background:' + (mode.endsWith("web") ? "#2563eb" : "#9333ea") + ';color:white;border:2px solid white;border-radius:50%;width:30px;height:30px;font-weight:bold;box-shadow:0 2px 7px #0005">' + label + '</span>', iconSize: [30,30], iconAnchor: [15,15]})}).bindPopup("Broad area · " + shares + " " + metric).addTo(layer);
        }
        if (typeof L.heatLayer !== "function") {
            L.circle([lat, lon], {
                radius: 350 + Math.min(800, shares * 25),
                weight: 1,
                fillOpacity: 0.2 + intensity * 0.3
            }).bindPopup("Approximate area · " + shares + " " + metric).addTo(layer);
        } else {
            L.circleMarker([lat, lon], {
                radius: Math.min(18, 5 + Math.sqrt(shares) * 2),
                weight: 1,
                fillOpacity: 0.18,
                opacity: 0.35
            }).bindPopup("Approximate area · " + shares + " " + metric).addTo(layer);
        }
    });
    if (typeof L.heatLayer === "function" && valid.length) {
        demandHeat = L.heatLayer(valid.map(x => [
            Number(x.latitude),
            Number(x.longitude),
            Math.max(0.2, Number(x.shares) / maxShares)
        ]), {
            radius: 34,
            blur: 26,
            maxZoom: 13,
            max: 1,
            minOpacity: 0.28
        }).addTo(map);
    }
    if (points.length) {
        map.fitBounds(points, { padding: [20, 20], maxZoom: 13 });
        if (summary) summary.textContent = valid.length + " areas shown · " + metric + " in selected reporting window.";
    } else if (summary) {
        summary.textContent = mode === "legacy" ? "No area has reached 3 consented shares." : (mode.startsWith("search_") ? "No selected search areas in this reporting window yet." : "No GPS demand cell has reached 3 distinct consented identifiers in this reporting window.");
    }
    window.setTimeout(() => map && map.invalidateSize(), 100);
}


function renderMobileInstallMap(cells) {
    const box = document.getElementById("mobileInstallMap");
    const summary = document.getElementById("mobileInstallMapSummary");
    if (!box) return;
    if (typeof L === "undefined") {
        if (summary) summary.textContent = "Map unavailable; installation counts are unaffected.";
        return;
    }
    if (!mobileInstallMapInstance) {
        mobileInstallMapInstance = L.map(box).setView([28.5355, 77.3910], 10);
        L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
            maxZoom: 18,
            attribution: "&copy; OpenStreetMap contributors"
        }).addTo(mobileInstallMapInstance);
        mobileInstallHeatLayer = L.layerGroup().addTo(mobileInstallMapInstance);
    }
    mobileInstallHeatLayer.clearLayers();
    const valid = (cells || []).filter(item =>
        Number.isFinite(Number(item.latitude)) &&
        Number.isFinite(Number(item.longitude)) &&
        Number(item.count) >= 3
    );
    const max = Math.max(1, ...valid.map(item => Number(item.count)));
    const bounds = [];
    valid.forEach(item => {
        const lat = Number(item.latitude);
        const lon = Number(item.longitude);
        const count = Number(item.count);
        bounds.push([lat, lon]);
        L.circleMarker([lat, lon], {
            radius: Math.min(20, 6 + Math.sqrt(count) * 2),
            color: "#5c8b28",
            weight: 1,
            fillColor: "#b8f26b",
            fillOpacity: 0.35 + 0.45 * count / max
        }).bindPopup("Approximate first-open area · " + count + " installation(s)").addTo(mobileInstallHeatLayer);
    });
    if (typeof L.heatLayer === "function" && valid.length) {
        L.heatLayer(valid.map(item => [
            Number(item.latitude),
            Number(item.longitude),
            Math.max(0.2, Number(item.count) / max)
        ]), {radius: 34, blur: 26, maxZoom: 13, max: 1, minOpacity: 0.25}).addTo(mobileInstallHeatLayer);
    }
    if (bounds.length) {
        mobileInstallMapInstance.fitBounds(bounds, {padding: [18, 18], maxZoom: 12});
        summary.textContent = valid.length + " approximate areas shown; only cells with at least 3 tracked installation IDs are displayed.";
    } else {
        summary.textContent = "No area has reached 3 tracked installation IDs with a successful IP lookup yet.";
    }
    window.setTimeout(() => mobileInstallMapInstance && mobileInstallMapInstance.invalidateSize(), 100);
}

// Google Play catalogue, generated offline by scripts/build_phone_catalogue.py.
// Only the admin downloads this file. No installation data leaves the dashboard.
let modelCatalogue;
function modelLabels(item, directory) {
    const reported = value => !/^(?:unknown(?: phone)?(?: model)?|null|undefined|n\/a|none|not reported)?$/i.test(value);
    const raw = String(item.name || "").trim();
    const codes = (Array.isArray(item.codes) ? item.codes : []).map(c=>String(c).trim()).filter(reported);
    const key = c=>c.toUpperCase().replace(/\s+/g," ").replace(/\/DS(?:N)?$/,"").trim();
    const existing = reported(raw) && !codes.some(c=>key(c)===key(raw));
    const lookups = codes.length ? codes : [raw];
    const labels = new Set(lookups.map(c=>{
        const k = key(c);
        const short = k.replace(/^(?:SAMSUNG|ONEPLUS|OPPO|REALME|VIVO|XIAOMI|REDMI|MOTOROLA|TECNO|INFINIX|GOOGLE) /,"");
        return directory?.[k] || directory?.[short];
    }));
    const mapped = labels.size===1 ? [...labels][0] : null;
    const name = existing && codes.length ? raw : mapped || (reported(raw) ? raw : codes[0] || "Not reported");
    const detail = codes.filter(c=>c.toLowerCase()!==name.toLowerCase());
    return esc(name)+(detail.length ? "<small>"+esc(detail.join(" · "))+"</small>" : "");
}

function renderPhoneModels(items, period) {
    const box = document.getElementById("mobileModelTable");
    document.getElementById("modelPeriod").textContent = "Active users: " + (period || "selected period") + " · Versions: latest reported per installation · Last active: IST.";
    if (!Array.isArray(items) || !items.length) {
        emptyState(box, "No phone-model activity recorded.");
        return;
    }
    const num = value => Number.isFinite(value) ? value.toLocaleString("en-IN") : "—";
    box.innerHTML = '<div class="model-table-wrap"><table class="model-table"><thead><tr><th scope="col">Phone model</th><th scope="col">Installs</th><th scope="col">Active users</th><th scope="col">Last reported app version</th><th scope="col">Last active (IST)</th></tr></thead><tbody>' +
        items.map(item => {
            const last = item.last_active_at ? new Date(item.last_active_at) : null;
            const date = last && Number.isFinite(last.getTime()) ? last.toLocaleString("en-IN", {timeZone:"Asia/Kolkata",day:"numeric",month:"short",year:"numeric",hour:"2-digit",minute:"2-digit"}) : "—";
            const versions=Array.isArray(item.versions)&&item.versions.length?item.versions.map(v=>'<span class="model-version">'+esc(v.version==="Unknown"?"Unknown":"v"+v.version)+' <small>'+num(v.count)+'</small></span>').join(""):"—";
            return '<tr><th scope="row">'+modelLabels(item)+'</th><td>'+num(item.count)+'</td><td>'+num(item.active_users)+'</td><td class="model-versions">'+versions+'</td><td>'+esc(date)+'</td></tr>';
        }).join("") + '</tbody></table></div>';
    const cells = box.querySelectorAll("tbody th");
    if (!modelCatalogue) {
        modelCatalogue = fetch("assets/phone-models.json?v=1",{credentials:"omit"})
            .then(response=>response.ok ? response.json() : null).catch(()=>null);
    }
    modelCatalogue.then(directory=>{
        if (directory) cells.forEach((cell,i)=>{
            if (cell.isConnected) cell.innerHTML = modelLabels(items[i],directory);
        });
    });
}

function renderMobileAnalytics(data) {
    document.getElementById("mobileAnalyticsStatus").textContent =
        data.storage === "sqlite-ephemeral" ? "TEMPORARY STORAGE" : (data.period_label || "Mobile analytics");
    document.getElementById("activityOnlyInstalls").textContent = data.activity_only_installations ?? "—";
    document.getElementById("mobileInstalls").textContent = data.observed_installations_all_time ?? data.tracked_first_opens_all_time ?? "—";
    for(const [id,key] of [["mobileDau","daily_active_installations"],["mobileMau","monthly_active_installations"],["mobileNewToday","new_installations_today"],["mobileOnline","recently_active_installations"]]){const el=document.getElementById(id);if(el)el.textContent=data[key]??"—";}
    document.getElementById("mobileActive").textContent = data.active_installations ?? "0";
    document.getElementById("mobileSessions").textContent = data.active_sessions ?? "0";
    document.getElementById("mobileOpens").textContent = data.app_opens ?? "0";
    document.getElementById("mobileNewInstalls").textContent = data.tracked_first_opens_in_window ?? "0";
    document.getElementById("mobileFeatureEvents").textContent = data.feature_events ?? "0";
    document.getElementById("mobileTrackingNote").textContent = data.tracking_note ||
        "First opens are a proxy for installation instances, not exact Play Store install counts or unique physical phones. Area map contains historical IP-derived first-open aggregates only; use the GPS demand map for new consented areas.";
    dailyChartInto("mobileDailyChart", data.daily);
    tableRows("mobileBrandTable", data.brands, "name");
    tableRows("mobileManufacturerTable", data.manufacturers, "name");
    renderPhoneModels(data.models, data.period_label);
    tableRows("mobileAndroidTable", data.android_versions, "name");
    tableRows("mobileAppVersionTable", data.app_versions, "name");
    tableRows("mobileDistributionTable", data.distribution_builds, "name");
    tableRows("mobileEventTable", data.event_breakdown, "name");
    tableRows("mobileInstallAreaTable", (data.install_areas || []).map(item => ({
        name: item.name + " · " + Number(item.latitude).toFixed(2) + ", " + Number(item.longitude).toFixed(2),
        count: item.count
    })), "name");
    renderMobileInstallMap(data.install_areas);
}

function dailyChartInto(id, items) {
    const box = document.getElementById(id);
    if (!box) return;
    box.innerHTML = "";
    const data = items || [];
    if (!data.length) {
        emptyState(box, "No Android activity recorded in this reporting window.");
        return;
    }
    const max = Math.max(1, ...data.map(item => Math.max(
        Number(item.visitors) || 0,
        Number(item.sessions) || 0,
        Number(item.events) || 0
    )));
    const hourly = data.length > 0 && /^\d{2}:\d{2}$/.test(String(data[0].label || ""));
    box.classList.toggle("hourly-series", hourly);
    data.forEach((item, index) => {
        const column = document.createElement("div");
        column.className = "day-col";
        const bars = document.createElement("div");
        bars.className = "day-bars";
        [["visitors", "bar-visitors", "active installations"], ["sessions", "bar-sessions", "sessions"], ["events", "bar-events", "events"]].forEach(([key, className, label]) => {
            const value = Number(item[key]) || 0;
            const bar = document.createElement("i");
            bar.className = "day-bar " + className;
            bar.style.height = Math.max(2, Math.round(value / max * 145)) + "px";
            bar.title = (item.date || item.label || "") + " · " + value + " " + label;
            bars.appendChild(bar);
        });
        const date = document.createElement("span");
        date.textContent = item.label || (item.date || "").slice(5);
        date.title = item.date || "";
        if (hourly && data.length > 24 && index % 4 !== 0 && index !== data.length - 1) date.hidden = true;
        column.appendChild(bars);
        column.appendChild(date);
        box.appendChild(column);
    });
}

function renderForecastModel(data) {
    const status = document.getElementById("forecastModelStatus");
    const trainingStatus = document.getElementById("forecastTrainingStatus");
    const button = document.getElementById("trainForecastButton");
    const lastAttempt = data.last_attempt_status || data.status;
    const ev = data.last_evaluation || data.evaluation;
    const activeEv = data.model_evaluation;
    document.getElementById("forecastEvaluation").textContent = ev ? `Latest candidate (${ev.provider}, ${ev.evaluated_at}): mean ${ev.model_mean_km} km vs ${ev.baseline_mean_km} km; median ${ev.model_median_km} km vs ${ev.baseline_median_km} km; ${ev.validation_samples} validation samples across ${ev.validation_span_minutes} min, ${ev.validation_bus_count} buses; ${ev.promoted ? "promoted" : "not promoted"}. Short-window result only.` : "No dated evaluation recorded yet. Active model metrics may be from a migrated legacy artifact.";
    if(activeEv) document.getElementById("forecastEvaluation").textContent += ` Active model evaluated ${activeEv.evaluated_at} (${activeEv.provider}).`;
    request("/api/admin/health").then(h=>{const d=h.database_health||{};document.getElementById("forecastStorage").textContent = `ML: ${d.ml?.provider||"unknown"} / ${d.ml?.state||"unknown"}; latest GPS fix: ${d.ml?.latest_event_at ? new Date(d.ml.latest_event_at*1000).toLocaleString() : "unknown"} · Analytics: ${d.analytics?.provider||"unknown"} / ${d.analytics?.state||"unknown"}`;}).catch(()=>{document.getElementById("forecastStorage").textContent="Database health unavailable";});
    status.textContent = data.active ? "ACTIVE" : String(data.status || "Unavailable").replaceAll("_", " ").toUpperCase();
    document.getElementById("forecastModelType").textContent = data.model_type || "Random Forest";
    document.getElementById("forecastTrainingSamples").textContent = data.training_samples ?? data.samples ?? "—";
    document.getElementById("forecastValidationSamples").textContent = data.validation_samples ?? "—";
    document.getElementById("forecastModelMae").textContent = data.model_mae_km == null ? "—" : Number(data.model_mae_km).toFixed(3) + " km";
    document.getElementById("forecastBaselineMae").textContent = data.baseline_mae_km == null ? "—" : Number(data.baseline_mae_km).toFixed(3) + " km";
    document.getElementById("forecastImprovement").textContent = data.improvement_percent == null ? "—" : Number(data.improvement_percent).toFixed(1) + "%";
    if (data.error) trainingStatus.textContent = "Model status unavailable: " + data.error;
    else if (lastAttempt === "not_promoted_baseline_better") trainingStatus.textContent = "Latest candidate did not beat the baseline by at least 3%, so it was not promoted.";
    else if (lastAttempt === "promoted") trainingStatus.textContent = "A model passed time-based validation and was promoted.";
    else if (data.status === "collecting_data") trainingStatus.textContent = "Collecting timestamped GPS history. Minimum sample target: " + (data.minimum_samples ?? "—") + ".";
    else if (data.active) trainingStatus.textContent = "The active model is evaluated against later GPS timestamps before any replacement.";
    else trainingStatus.textContent = String(data.status || "Model unavailable").replaceAll("_", " ");
    button.disabled = data.status === "training_in_progress";
}

async function loadForecastModel() {
    try {
        renderForecastModel(await request("/api/admin/forecast-model"));
    } catch (error) {
        document.getElementById("forecastModelStatus").textContent = "UNAVAILABLE";
        document.getElementById("forecastTrainingStatus").textContent = error.message;
    }
}

async function trainForecastModelNow() {
    const button = document.getElementById("trainForecastButton");
    const note = document.getElementById("forecastTrainingStatus");
    button.disabled = true;
    button.textContent = "Training…";
    note.textContent = "Starting training request…";
    let reading=false, trainingActive=true;
    const progressTimer=setInterval(async()=>{if(reading)return;reading=true;try{const data=await request("/api/admin/forecast-model/progress");if(trainingActive&&data.running)note.textContent="Training: "+data.phase.replaceAll("_"," ")+" (current server process)";}catch(_){}finally{reading=false;}},2500);
    try {
        const response = await fetch(API + "/api/admin/forecast-model/train", {
            method: "POST",
            headers: auth(),
            cache: "no-store"
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.detail || "Training failed (HTTP " + response.status + ").");
        renderForecastModel(data);
        await loadForecastModel();
    } catch (error) {
        note.textContent = error.message;
        button.disabled = false;
    } finally {
        trainingActive=false;clearInterval(progressTimer);
        button.textContent = "Train / retrain model";
    }
}

function fleet(data) {
    document.getElementById("fleetTotal").textContent = data.total ?? "—";
    document.getElementById("fleetLive").textContent = data.live ?? "—";
    document.getElementById("fleetMoving").textContent = data.moving ?? "—";
    document.getElementById("fleetStationary").textContent = data.stationary ?? "—";
    document.getElementById("fleetNoSignal").textContent = data.no_signal ?? "—";
    document.getElementById("fleetAnomalies").textContent = data.gps_anomalies ?? "—";
    document.getElementById("fleetPredictions").textContent = data.predictions_available ?? "—";
    document.getElementById("fleetCorrected").textContent = data.predictions_applied ?? "—";
    document.getElementById("fleetConfidence").textContent =
        data.average_prediction_confidence == null ? "—" : Math.round(Number(data.average_prediction_confidence) * 100) + "%";
    document.getElementById("collectorStatus").textContent =
        data.live_gps_collector_running ? "RUNNING" : "STOPPED";
    const trustCounts = data.position_confidence_counts || {};
    const trustEl = document.getElementById("fleetTrust");
    if (trustEl) {
        trustEl.textContent =
            (trustCounts.high ?? 0) + "H / " + (trustCounts.medium ?? 0) + "M / " + (trustCounts.low ?? 0) + "L";
    }

    const box = document.getElementById("fleetTable");
    box.innerHTML = "";
    const buses = data.buses || [];
    document.getElementById("fleetUpdated").textContent = buses.length + " buses in latest response";
    if (!buses.length) {
        emptyState(box);
        return;
    }

    buses.forEach(bus => {
        const speed = Number(bus.speed);
        const status = bus.vehicle_status || "unknown";
        const anomaly = bus.gps_anomaly ? "GPS anomaly" : "GPS normal";
        const prediction = bus.prediction_applied ? "AI corrected" : (bus.prediction_available ? "Forecast ready" : "No forecast");
        box.innerHTML +=
            "<div class='fleet-row'>" +
            "<strong>" + esc(bus.bus_id) + "</strong>" +
            "<span>" + esc(status) + "</span>" +
            "<span>" + (Number.isFinite(speed) ? speed.toFixed(0) + " km/h" : "—") + "</span>" +
            "<span class='" + (bus.gps_anomaly ? "bad" : "good") + "'>" + esc(anomaly) + "</span>" +
            "<span>" + esc(prediction) + "</span>" +
            "<span>" + (bus.prediction_confidence == null ? "—" : Math.round(Number(bus.prediction_confidence) * 100) + "%") + "</span>" +
            "</div>";
    });

    const byDepot = new Map();
    for (const bus of buses) {
        const depot = String(bus.depot_name || "Depot unavailable").trim().toUpperCase();
        byDepot.set(depot, (byDepot.get(depot) || 0) + 1);
    }
    document.getElementById("fleetUpdated").textContent = [...byDepot]
        .map(([depot, count]) => depot + " · " + count).join("  /  ");
}

function renderPageActivity(analytics) {
    const pages = Array.isArray(analytics?.page_activity) ? analytics.page_activity : null;
    const support = pages?.find(page => page.path === "/support.html");
    const simple = pages?.find(page => page.path === "/simple.html");
    const number = value => value == null ? "—" : Number(value).toLocaleString("en-IN");
    document.getElementById("simpleVisitors").textContent = number(simple?.visitors);
    document.getElementById("simpleViews").textContent = simple
        ? number(simple.views) + (simple.views === 1 ? " view" : " views") : "Views unavailable";
    document.getElementById("supportVisitors").textContent = number(support?.visitors);
    document.getElementById("supportViews").textContent = support
        ? number(support.views) + (support.views === 1 ? " view" : " views") : "Views unavailable";
    document.getElementById("publicViews").textContent = number(pages?.reduce((sum, page) => sum + page.views, 0));
    document.getElementById("pagePeriod").textContent = analytics?.period_label || "";
    document.getElementById("pageActivityStatus").textContent = pages
        ? "Visitors count distinct browser IDs per page. Repeat visits add views. Support views do not confirm payments." +
          (analytics.page_window_capped ? " Limited to the latest 1,00,000 events." : "")
        : "Page statistics unavailable. Refresh to retry.";
    const rows = document.getElementById("pageActivityRows");
    rows.innerHTML = (pages || []).map(page =>
        "<tr><td>" + esc(page.name) + "</td><td>" + number(page.visitors) + "</td><td>" + number(page.views) + "</td></tr>"
    ).join("");
}

function renderPlatformActivity(analytics) {
    renderPageActivity(analytics);
    const streams = ["web","android","installed_app","other"];
    const ids = [["webEventBreakdown","recentWeb"],["androidEventBreakdown","recentAndroid"],["pwaEventBreakdown","recentPwa"],["otherEventBreakdown","recentOther"]];
    const picker = document.getElementById("activityLimit");
    const status = document.getElementById("activityStatus");
    const groups = Object.fromEntries(streams.map(key=>[key,[]]));
    const full = analytics?.recent_events_by_platform;
    if (full) {
        streams.forEach(key => {groups[key] = Array.isArray(full[key]) ? full[key] : [];});
    } else {
        for (const row of analytics?.recent_events || []) {
            const source = String(row.source || "").toLowerCase();
            groups[streams.includes(source)?source:"other"].push(row);
        }
    }
    const breakdown = analytics?.event_breakdown_by_platform;
    function paint() {
        const limit = Number(picker.value) || 200;
        streams.forEach((key,i) => {
            const [countsId, listId] = ids[i];
            const box = document.getElementById(listId);
            const counts = breakdown?.[key];
            if (Array.isArray(counts)) tableRows(countsId, counts, "event");
            else emptyState(document.getElementById(countsId), "Full-period counts unavailable.");
            const shown = groups[key].slice(0,limit);
            if (!shown.length) {emptyState(box,"No recorded events in this stream."); return;}
            box.innerHTML = shown.map(x => {
                const time = x.time ? new Date(x.time).toLocaleString("en-IN",{timeZone:"Asia/Kolkata"}) : "—";
                const view = x.page_name || {"/fleet.html":"Fleet Map","/nearby.html":"Nearby Buses","/mobile":"Native app","/mobile/fleet":"Native Fleet Map"}[x.path] || x.path;
                const subject = [view,x.bus_id].filter(Boolean).join(" · ") || "—";
                return '<div class="activity-event"><div><strong>'+esc(x.event)+'</strong><small>'+esc(subject)+'</small></div><div><span>'+esc(time)+'</span><small>'+esc([x.device,x.app_version].filter(Boolean).join(" · ") || "—")+'</small></div></div>';
            }).join("");
        });
        document.getElementById("otherActivitySection").hidden = !groups.other.length && !breakdown?.other?.length;
        status.textContent = !analytics ? "Activity unavailable. Refresh to retry." : full ?
            "Latest records per platform · IST · Counts for "+(analytics.period_label || "selected period")+". Showing up to "+limit+" records per stream." :
            "Older backend: displaying the available mixed-event sample split by source. Full-period counts and extended history require the backend update.";
    }
    picker.onchange = paint;
    paint();
}

function renderDailyUsers(data) {
    const website = document.getElementById("dailyWebsiteUsers");
    const android = document.getElementById("dailyAndroidUsers");
    const status = document.getElementById("dailyUsersStatus");
    const date = document.getElementById("dailyUsersDate");
    const history = document.getElementById("dailyUsersHistory");
    history.replaceChildren();
    document.getElementById("uniqueUsersChart").replaceChildren();
    website.textContent = android.textContent = "—";
    date.textContent = "Today · IST";
    if (!Array.isArray(data?.days) || !data.days.length) {
        status.textContent = "Daily usage unavailable. Refresh after the backend is ready.";
        return;
    }
    NoidaAdminCharts.chart(document.getElementById("uniqueUsersChart"), [...data.days].reverse().map(day=>({...day,label:day.date.slice(5)})), [{key:"website",label:"Website",css:"metric-admitted"},{key:"android",label:"Android",css:"metric-cache"}], {label:"Daily unique website and APK users"});
    const today = data.days[0];
    website.textContent = today.website;
    android.textContent = today.android;
    date.textContent = today.date + " · IST";
    status.textContent = "Today updates as activity arrives. Previous days are completed IST calendar days. History is independent of the reporting window above.";
    for (const day of data.days) {
        const row = document.createElement("tr");
        for (const value of [day.date, day.website, day.android]) {
            const cell = document.createElement("td");
            cell.textContent = value;
            row.appendChild(cell);
        }
        history.appendChild(row);
    }
}

async function load() {
    const errorBox = document.getElementById("error");
    const warningBox = document.getElementById("warning");
    const fleetError = document.getElementById("fleetError");
    const refreshButton = document.getElementById("refresh");
    errorBox.hidden = true;
    warningBox.hidden = true;
    fleetError.hidden = true;
    const started = Date.now();
    let audienceRendered = false;
    refreshButton.disabled = true;
    refreshButton.textContent = "Loading…";
    let syncSummary=document.getElementById('ux-admin-sync');
    if(!syncSummary){syncSummary=document.createElement('p');syncSummary.id='ux-admin-sync';syncSummary.setAttribute('role','status');refreshButton.insertAdjacentElement('afterend',syncSummary);}
    const names=['Usage','Fleet','Mobile','Model','Ingestion'], states=names.map(()=> 'loading');
    const paintSync=()=>{syncSummary.textContent=names.map((n,i)=>n+': '+states[i]).join(' · ');};
    paintSync();
    const observe=(promise,i)=>promise.then(value=>{states[i]='synced '+new Date().toLocaleTimeString();paintSync();return value;},error=>{states[i]='unavailable';paintSync();throw error;});

    (async () => {
        try {
            const days = document.getElementById("days").value;
            const results = await Promise.allSettled([
                observe(request("/api/admin/analytics?period=" + encodeURIComponent(days)),0),
                observe(request("/api/admin/fleet"),1),
                observe(request("/api/admin/mobile-analytics?period=" + encodeURIComponent(days)),2),
                observe(request("/api/admin/forecast-model"),3),
                observe(request("/api/admin/ingestion"),4)
            ]);

            if (results[0].status === "rejected") throw results[0].reason;
            const analytics = results[0].value;
            renderDailyUsers(analytics.daily_platform_usage);
            platformTable(analytics.platforms);
            renderAudienceDownloads(analytics.audience_downloads, analytics.period_label, results[2].status==="fulfilled"?results[2].value:null);
            audienceRendered = true;

            document.getElementById("uniqueVisitors").textContent = analytics.unique_visitors ?? "0";
            document.getElementById("sessions").textContent = analytics.unique_sessions ?? "0";
            document.getElementById("returning").textContent = analytics.returning_visitors ?? "0";
            document.getElementById("views").textContent = analytics.page_views ?? "0";
            document.getElementById("events").textContent = analytics.total_events ?? "0";
            document.getElementById("avgSession").textContent = (analytics.average_session_minutes ?? 0) + " min";
            document.getElementById("engaged").textContent = analytics.engaged_sessions ?? "0";
            document.getElementById("bounce").textContent =
                (analytics.bounce_sessions ?? 0) + " · " + Math.round((Number(analytics.bounce_rate) || 0) * 100) + "%";

            document.getElementById("refreshes").textContent = analytics.refreshes ?? "0";
            document.getElementById("selections").textContent = analytics.bus_selections ?? "0";
            document.getElementById("busShares").textContent = analytics.bus_shares ?? "0";
            document.getElementById("locationUses").textContent = analytics.location_uses ?? "0";
            document.getElementById("locations").textContent = analytics.location_shares ?? "0";
            document.getElementById("installs").textContent = analytics.pwa_installs ?? "0";
            document.getElementById("feedback").textContent = analytics.feedback_submitted ?? "0";
            document.getElementById("reports").textContent = analytics.reports_submitted ?? "0";

            const storageLabels = {
                "supabase-postgresql": "Supabase PostgreSQL",
                "postgresql": "PostgreSQL",
                "sqlite-ephemeral": "SQLite (temporary)"
            };
            document.getElementById("storage").textContent =
                "Storage: " + (storageLabels[analytics.storage] || analytics.storage || "unknown");

            const latestEvent = analytics.latest_event_at
                ? new Date(analytics.latest_event_at).toLocaleString([], {dateStyle:"medium",timeStyle:"short"})
                : "No events in this window";
            document.getElementById("lastLoaded").textContent =
                (analytics.period_label || days) + " · Latest event: " + latestEvent +
                " · Loaded in " + (Date.now() - started) + " ms";

            if (analytics.storage === "sqlite-ephemeral") {
                warningBox.textContent = "Analytics is using temporary SQLite storage. Events can disappear after a service restart or redeploy. Configure DATABASE_URL for persistent Supabase/PostgreSQL history.";
                warningBox.hidden = false;
            } else if (analytics.storage === "postgresql") {
                warningBox.textContent = "The backend is connected to PostgreSQL, but its hostname was not recognized as Supabase. If you expected Supabase, check Render's DATABASE_URL host. The connection string is not displayed here.";
                warningBox.hidden = false;
            }

            const title = document.getElementById("trafficTitle");
            if (title) {
                title.textContent = analytics.series_granularity === "hour"
                    ? "Hourly visitors, sessions and events"
                    : analytics.series_granularity === "week"
                    ? "Weekly visitors, sessions and events"
                    : "Daily visitors, sessions and events";
            }
            dailyChart(analytics.daily);
            hourlyChart(analytics.hourly);
            tableRows("eventTable", analytics.event_breakdown, "event");
            tableRows("deviceTable", analytics.devices, "name", { visitors: true });
            tableRows("browserTable", analytics.browsers, "name", { visitors: true });
            tableRows("osTable", analytics.oses, "name", { visitors: true });
            tableRows("versionTable", analytics.app_versions, "name", { visitors: true });
            tableRows("busTable", analytics.top_buses, "bus_id");
            tableRows("sharedBusTable", analytics.top_shared_buses, "bus_id");
            tableRows("searchTable", analytics.top_search_areas || [], "name");
            tableRows("referrerTable", analytics.referrers, "name");
            renderPlatformActivity(analytics);
            demandData = analytics.demand_cells_by_platform || {};
            searchDemandData = analytics.search_cells_by_platform || {};
            legacyDemandData = analytics.location_cells || [];
            const demandSelect = document.getElementById('demandPlatform');
            if (demandSelect) demandSelect.onchange = renderSelectedDemand;
            renderSelectedDemand();

            if (results[4] && results[4].status === "fulfilled") {
                renderIngestion(results[4].value);
            } else {
                const badge = document.getElementById("ingestionHealth");
                if (badge) badge.textContent = "UNAVAILABLE";
            }
            if (results[3].status === "fulfilled") {
                renderForecastModel(results[3].value);
            } else {
                document.getElementById("forecastModelStatus").textContent = "UNAVAILABLE";
                document.getElementById("forecastTrainingStatus").textContent = results[3].reason?.message || "Could not load forecast model status.";
            }

            if (results[2].status === "fulfilled") {
                renderMobileAnalytics(results[2].value);
            } else {
                renderPhoneModels(null, null);
                document.getElementById("mobileAnalyticsStatus").textContent = "Unavailable";
                document.getElementById("mobileTrackingNote").textContent = "Mobile analytics could not be loaded. Check that the backend with the mobile analytics endpoint has deployed successfully.";
                ["mobileInstalls", "mobileActive", "mobileSessions", "mobileOpens", "mobileNewInstalls", "mobileFeatureEvents"].forEach(id => {
                    document.getElementById(id).textContent = "—";
                });
            }

            if (results[1].status === "fulfilled") {
                fleet(results[1].value);
            } else {
                fleetError.textContent = "Fleet data did not load (" + (results[1].reason?.message || "request failed") + "). Usage analytics above are still up to date; retry to reload fleet data.";
                fleetError.hidden = false;
                ["fleetTotal", "fleetLive", "fleetMoving", "fleetStationary", "fleetNoSignal", "fleetAnomalies",
                 "fleetPredictions", "fleetCorrected", "fleetConfidence", "collectorStatus"].forEach(id => {
                    document.getElementById(id).textContent = "—";
                });
                emptyState(document.getElementById("fleetTable"), "Fleet data is temporarily unavailable.");
                document.getElementById("fleetUpdated").textContent = "Unavailable";
            }
        } catch (error) {
            if (!audienceRendered) {
                renderDailyUsers(null);
                platformTable(null);
                renderAudienceDownloads(null,null,null);
                renderPlatformActivity(null);
            }
            errorBox.textContent = error.message || "Analytics failed to load.";
            errorBox.hidden = false;
            if (error.message === "Invalid admin token.") {
                sessionStorage.removeItem(KEY);
                token = "";
                document.getElementById("dash").hidden = true;
                document.getElementById("login").hidden = false;
                document.getElementById("loginStatus").textContent = "Your admin token was rejected. Log in again.";
            }
        } finally {
            refreshButton.disabled = false;
            refreshButton.textContent = "Refresh data";
        }
    })();
}



function maintenanceDurationMinutes() {
    const hours = Math.max(0, Math.min(168, Number(document.getElementById("maintenanceHours").value) || 0));
    const minutes = Math.max(0, Math.min(59, Number(document.getElementById("maintenanceMinutes").value) || 0));
    return Math.floor(hours * 60 + minutes);
}

let currentAndroidPolicy = null;
function renderAndroidPolicy(policy) {
    currentAndroidPolicy = policy;
    document.getElementById("androidPublished").textContent = policy.published_version || "Unknown";
    document.getElementById("androidWebsite").textContent = policy.website_version || "Unavailable";
    document.getElementById("androidAnnounced").textContent = policy.announced_version || "None";
    document.getElementById("androidReleaseState").textContent = policy.release_ready ? "Website APK synchronized. Choose whether to announce this release." : "Waiting for Netlify to serve the matching APK. No new announcement or mandatory rule can be sent.";
    const send = document.getElementById("androidSendNotice");
    send.disabled = !policy.release_ready || policy.announced_version === policy.website_version;
    send.textContent = policy.website_version ? "Send notification for v" + policy.website_version : "Send notification";
    document.getElementById("androidClearNotice").disabled = !policy.announced_version;
    document.getElementById("androidLegacyVersion").textContent = policy.legacy_notice_version || "None";
    document.getElementById("androidSendLegacy").disabled = !policy.legacy_notice_configured || !policy.release_ready || policy.legacy_notice_version === policy.website_version;
    document.getElementById("androidClearLegacy").disabled = !policy.legacy_notice_configured;
    document.getElementById("androidLegacyStatus").textContent = policy.legacy_notice_configured ? "" : "Backend GitHub permission is not configured. Older-app notices are unavailable.";
}
async function sendAndroidNotice(clear) {
    const status = document.getElementById("androidNoticeStatus");
    const version = clear ? null : currentAndroidPolicy?.website_version;
    if (!clear && (!version || !currentAndroidPolicy?.release_ready)) return;
    if (!clear && !window.confirm("Preview optional announcement for v"+version+":\n\n"+(document.getElementById("androidNoticeMessage").value.trim()||"(Default notice)")+"\n\nPublish this announcement?")) return;
    const buttons = [document.getElementById("androidSendNotice"),document.getElementById("androidClearNotice")];
    buttons.forEach(b=>b.disabled=true);
    try {
        const response = await fetch(API + "/api/admin/android-notice",{method:"POST",headers:{...auth(),"Content-Type":"application/json"},body:JSON.stringify({version,message:document.getElementById("androidNoticeMessage").value.trim()})});
        const data = await response.json();
        if(!response.ok)throw new Error(data.detail || "Update notice failed");
        renderAndroidPolicy(data);
        status.textContent=clear ? "Optional announcement withdrawn." : "Optional announcement enabled for v" + version + ". Users see it in the updated app on next launch; minimum unchanged.";
    } catch(error) { status.textContent=error.message; if(currentAndroidPolicy)renderAndroidPolicy(currentAndroidPolicy); }
}
document.getElementById("androidSendNotice").onclick=()=>sendAndroidNotice(false);
document.getElementById("androidClearNotice").onclick=()=>sendAndroidNotice(true);

async function sendLegacyAndroidNotice(clear) {
    const status = document.getElementById("androidLegacyStatus");
    const version = clear ? null : currentAndroidPolicy?.website_version;
    if (!currentAndroidPolicy?.legacy_notice_configured || (!clear && (!version || !currentAndroidPolicy.release_ready))) return;
    if (!clear && !confirm("Send optional update to all older apps? Their popup may repeat on each launch until withdrawn.")) return;
    document.getElementById("androidSendLegacy").disabled = true;
    document.getElementById("androidClearLegacy").disabled = true;
    try {
        const response = await fetch(API + "/api/admin/android-legacy-notice", {method:"POST", headers:{...auth(),"Content-Type":"application/json"}, body:JSON.stringify({version,message:document.getElementById("androidNoticeMessage").value.trim()})});
        const data = await response.json();
        if (!response.ok) throw new Error(typeof data.detail === "string" ? data.detail : "Legacy notice failed");
        renderAndroidPolicy(data);
        status.textContent = clear ? "Older-app notice withdrawn." : "Older-app notice enabled for v" + version + ". No APK released; minimum unchanged.";
    } catch(error) {
        if(currentAndroidPolicy)renderAndroidPolicy(currentAndroidPolicy);
        status.textContent = error.message;
    }
}
document.getElementById("androidSendLegacy").onclick=()=>sendLegacyAndroidNotice(false);
document.getElementById("androidClearLegacy").onclick=()=>sendLegacyAndroidNotice(true);

async function androidVersionPolicy(save, version) {
    const form = document.getElementById("androidVersionForm");
    const input = document.getElementById("androidVersion");
    const status = document.getElementById("androidVersionStatus");
    for (const control of form.elements) control.disabled = true;
    try {
        let policy;
        if (save) {
            const response = await fetch(API + "/api/admin/android-version", {
                method: "POST", headers: {...auth(), "Content-Type": "application/json"},
                body: JSON.stringify({minimum_version: version, required_versions: document.getElementById("androidTargets").value.split(",").map(v => v.trim()).filter(Boolean)})
            });
            policy = await response.json();
            if (!response.ok) throw new Error(typeof policy.detail === "string" ? policy.detail : "Enter a version such as 1.9.0.");
        } else {
            policy = await request("/api/admin/android-version");
        }
        renderAndroidPolicy(policy);
        input.value = policy.configured_minimum || "";
        document.getElementById("androidTargets").value = (policy.configured_targets || []).join(", ");
        status.textContent = "Effective minimum: " + policy.minimum_version + " · Target update: " + (policy.target_version || "not set") + " · APK publication never changes these rules.";
    } catch (error) {
        status.textContent = error.message;
    } finally {
        for (const control of form.elements) control.disabled = false;
    }
}
document.getElementById("androidVersionForm").onsubmit = event => {
    event.preventDefault();
    androidVersionPolicy(true, document.getElementById("androidVersion").value.trim() || null);
};
document.getElementById("androidDefault").onclick = () => { document.getElementById("androidTargets").value = ""; androidVersionPolicy(true, null); };

async function loadMaintenance() {
    void loadNightSleep();
    const state = document.getElementById("maintenanceState");
    const message = document.getElementById("maintenanceMessage");
    const status = document.getElementById("maintenanceStatus");
    try {
        const data = await request("/api/admin/maintenance");
        state.textContent = data.enabled ? "ENABLED" : "DISABLED";
        state.classList.toggle("maintenance-on", data.enabled);
        message.value = data.message || "We are making a few improvements. Please check back shortly.";
        document.getElementById("maintenanceToggle").disabled = false;
        document.getElementById("maintenanceDisable").disabled = !data.enabled;
        if (data.expires_at) {
            const remaining = Math.max(0, Math.ceil((data.expires_at - Date.now()) / 60000));
            document.getElementById("maintenanceHours").value = Math.floor(remaining / 60);
            document.getElementById("maintenanceMinutes").value = remaining % 60;
            status.textContent = data.enabled ? "Auto-disable scheduled. Remaining: " + remaining + " minute(s)." : "The tracker is visible to visitors.";
        } else {
            status.textContent = data.enabled ? "Maintenance is enabled without an expiry." : "The tracker is visible to visitors.";
        }
    } catch (error) {
        state.textContent = "Unavailable";
        status.textContent = error.message + " If this persists, check whether the backend has deployed the maintenance API.";
    }
}

async function setMaintenance(enabled) {
    const status = document.getElementById("maintenanceStatus");
    const toggle = document.getElementById("maintenanceToggle");
    const disable = document.getElementById("maintenanceDisable");
    const duration = maintenanceDurationMinutes();
    if (enabled && duration < 1) {
        status.textContent = "Enter a duration of at least 1 minute.";
        return;
    }
    toggle.disabled = true;
    disable.disabled = true;
    status.textContent = enabled ? "Saving maintenance schedule…" : "Disabling maintenance…";
    try {
        const response = await fetch(API + "/api/admin/maintenance", {
            method: "POST",
            headers: { ...auth(), "Content-Type": "application/json" },
            cache: "no-store",
            body: JSON.stringify({
                enabled,
                message: document.getElementById("maintenanceMessage").value.trim(),
                duration_minutes: duration
            })
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.detail || "Could not update maintenance mode (HTTP " + response.status + ").");
        await loadMaintenance();
        status.textContent = enabled ? "Maintenance enabled. Auto-disable is scheduled." : "Maintenance disabled. The tracker is available again.";
    } catch (error) {
        status.textContent = error.message + " Check backend deployment and API logs.";
        toggle.disabled = false;
        disable.disabled = false;
    }
}

document.getElementById("maintenanceToggle").addEventListener("click", () => setMaintenance(true));
document.getElementById("maintenanceDisable").addEventListener("click", () => setMaintenance(false));
document.getElementById("trainForecastButton").addEventListener("click", trainForecastModelNow);

let trafficLoading = false;
async function loadTraffic() {
    if (!token || trafficLoading || document.hidden || document.getElementById("dash").hidden) return;
    trafficLoading = true;
    const button = document.getElementById("trafficRefresh");
    button.disabled = true;
    try {
        const data = await request("/api/admin/traffic");
        tableRows("androidRequestVersions", Object.entries(data.admission?.android_requests || {})
            .map(([name, count]) => ({name, count})).sort((a,b) => b.count - a.count), "name");
        loadTrafficHistory();
        const entries = Object.entries(data.admission?.groups || {});
        const sum = key => entries.reduce((n, [, value]) => n + (Number(value[key]) || 0), 0);
        document.getElementById("trafficActive").textContent = sum("in_flight");
        document.getElementById("trafficAccepted").textContent = sum("accepted");
        document.getElementById("trafficRejected").textContent = sum("rejected");
        const hits = Number(data.fleet_cache?.hits) || 0, misses = Number(data.fleet_cache?.misses) || 0;
        document.getElementById("trafficCache").textContent = hits + misses ? Math.round(100 * hits / (hits + misses)) + "%" : "—";
        const fleet = data.admission?.groups?.fleet;
        const ratio = fleet?.limit ? fleet.in_flight / fleet.limit : 0;
        document.getElementById("trafficState").textContent = !data.admission?.enabled ? "DISABLED" : ratio >= .9 ? "HIGH PRESSURE" : ratio >= .75 ? "ELEVATED" : "NORMAL";
        const box = document.getElementById("trafficGroups");
        box.replaceChildren();
        entries.forEach(([name, value]) => {
            const row = document.createElement("p");
            row.textContent = name + ": " + value.in_flight + "/" + value.limit + " active · " + value.accepted + " admitted · " + value.rejected + " rejected";
            box.append(row);
        });
        document.getElementById("trafficStatus").textContent = "Updated " + new Date().toLocaleTimeString() + " · Process-local counters";
    } catch (error) {
        document.getElementById("trafficState").textContent = "UNAVAILABLE";
        document.getElementById("trafficStatus").textContent = error.message;
        ["trafficActive", "trafficAccepted", "trafficRejected", "trafficCache"].forEach(id => document.getElementById(id).textContent = "—");
        document.getElementById("androidRequestVersions").replaceChildren();
        document.getElementById("trafficGroups").replaceChildren();
    } finally {
        trafficLoading = false;
        button.disabled = false;
    }
}
let historyLoading=false, historyLoadedAt=0, historyWindow=null;
const formatMetric = value => value==null ? "—" : Number(value).toLocaleString("en-IN");
const istTime = (seconds, hourly=false) => seconds==null ? "—" : new Date(seconds*1000).toLocaleString("en-IN", {timeZone:"Asia/Kolkata",day:"2-digit",month:"short",...(hourly?{hour:"2-digit",minute:"2-digit",hour12:false}:{})});
function historyCell(id,value){document.getElementById(id).textContent=value;}
function renderTrafficHistory(data) {
    const duration=Number(data.uptime_seconds)||0;
    historyCell("historyUptime", Math.floor(duration/3600)+"h "+Math.floor(duration%3600/60)+"m");
    historyCell("lastRestart","Current process started: "+istTime(data.process_started_at,true)+" IST");
    if(!data.available){
        for(const id of ["historyTotal","historyToday","historyRejected","historyCache","historyStarts"])historyCell(id,"—");
        for(const id of ["requestHistoryChart","cacheHistoryChart","groupHistoryChart","restartHistory","historyTable"])document.getElementById(id).replaceChildren();
        historyCell("trafficHistoryStatus", data.message||"History unavailable.");return;
    }
    const chart=NoidaAdminCharts;
    const history=data.lifetime||{},today=data.today||{};
    const rate=chart.rate(history.hits,history.misses);
    historyCell("historyTotal",formatMetric(chart.total(history)));
    historyCell("historyToday",formatMetric(chart.total(today)));
    historyCell("historyRejected",formatMetric(history.rejected));
    historyCell("historyCache",rate===null?"—":rate.toFixed(1)+"%");
    historyCell("historyStarts",formatMetric(data.process_starts));
    historyCell("trafficHistoryStatus", (data.message?data.message+" · ":"")+"Recorded since "+istTime(data.coverage_started_at,true)+" IST · last saved "+istTime(data.history_saved_at,true)+" IST. Checkpoints every minute; current bucket is partial. Missing buckets are unrecorded, not zero. Hard crashes may lose uncheckpointed requests.");
    const rows=(data.series||[]).map(row=>({...row,label:istTime(row.time,data.window==="24h"),rate:chart.rate(row.hits,row.misses)}));
    chart.chart(document.getElementById("requestHistoryChart"),rows,[{key:"accepted",label:"Admitted",css:"metric-admitted"},{key:"rejected",label:"Rejected",css:"metric-rejected"}],{label:"Saved admitted and rejected requests"});
    chart.chart(document.getElementById("cacheHistoryChart"),rows,[{key:"rate",label:"Hit rate",css:"metric-cache"}],{max:100,label:"Saved cache hit rate"});
    tableRows("groupHistoryChart",(data.groups||[]).map(g=>({name:g.name+" · "+formatMetric(g.accepted)+" admitted / "+formatMetric(g.rejected)+" rejected",count:chart.total(g)})),"name");
    const starts=document.getElementById("restartHistory");starts.replaceChildren();
    (data.starts||[]).forEach(stamp=>{const item=document.createElement("p");item.textContent=istTime(stamp,true)+" IST";starts.append(item);});
    const table=document.getElementById("historyTable");table.replaceChildren();
    for(const row of [...rows].reverse()){
        const tr=document.createElement("tr");
        for(const value of [row.label,formatMetric(row.accepted),formatMetric(row.rejected),formatMetric(row.hits),formatMetric(row.misses)]){
            const td=document.createElement("td");td.textContent=value;tr.append(td);
        }
        table.append(tr);
    }
}
async function loadTrafficHistory(force=false){
    const window=document.getElementById("trafficWindow").value;
    if(!token||document.hidden||document.getElementById("dash").hidden||historyLoading||(!force&&historyWindow===window&&Date.now()-historyLoadedAt<60000))return;
    historyLoading=true;
    try{
        const data=await request("/api/admin/traffic/history?window="+encodeURIComponent(window));
        if(document.getElementById("trafficWindow").value!==window)return;
        renderTrafficHistory(data);historyWindow=window;historyLoadedAt=Date.now();
    }catch(error){historyCell("trafficHistoryStatus","History refresh failed. Previously shown values may be stale. "+error.message);}
    finally{historyLoading=false;if(document.getElementById("trafficWindow").value!==window)loadTrafficHistory(true);}
}
document.getElementById("trafficWindow").onchange=()=>loadTrafficHistory(true);
document.getElementById("trafficRefresh").onclick = () => {loadTraffic();loadTrafficHistory(true);};
setInterval(loadTraffic, 15000);
document.addEventListener("visibilitychange", () => { if (!document.hidden) loadTraffic(); });

async function login() {
    const input=document.getElementById("token"),button=document.getElementById("loginBtn"),status=document.getElementById("loginStatus");
    if(button.disabled)return;
    const value=input.value.trim();
    if(!value){status.textContent="Enter the admin token.";return;}
    button.disabled=true;
    status.textContent="Connecting securely to the backend…";
    token=value;
    try {
        // Authenticate with a lightweight protected endpoint, not a full analytics aggregation.
        await request("/api/admin/maintenance",{recovery:true,onRetry:()=>{status.textContent="Backend is reconnecting. Retrying automatically…";}});
        sessionStorage.setItem(KEY,value);
        document.getElementById("login").hidden=true;
        document.getElementById("dash").hidden=false;
        status.textContent="";
        loadTraffic();
        load();
        androidVersionPolicy(false);
        loadPush();
        loadMaintenance();
    }catch(error){
        if(error.status===401){sessionStorage.removeItem(KEY);token="";}
        else token=sessionStorage.getItem(KEY)||"";
        status.textContent=error.message;
    }finally{button.disabled=false;}
}

document.getElementById("loginBtn").onclick = login;
document.getElementById("token").onkeydown = event => {
    if (event.key === "Enter") login();
};
document.getElementById("refresh").onclick = load;
document.getElementById("days").onchange = load;
document.getElementById("logout").onclick = () => {
    sessionStorage.removeItem(KEY);
    location.reload();
};

if (token) {
    document.getElementById("login").hidden = true;
    document.getElementById("dash").hidden = false;
    loadTraffic();
    load();
    androidVersionPolicy(false);
    loadMaintenance();
}


function renderIngestion(data) {
    const badge = document.getElementById("ingestionHealth");
    if (badge) badge.textContent = String(data.last_source_health || "unknown").toUpperCase();
    document.getElementById("ingestCycles").textContent = data.cycles ?? "0";
    document.getElementById("ingestReceived").textContent = data.buses_received ?? "0";
    document.getElementById("ingestAccepted").textContent = data.buses_accepted ?? "0";
    document.getElementById("ingestRejected").textContent = data.buses_rejected ?? "0";
    document.getElementById("ingestAvgAge").textContent =
        data.last_avg_gps_age_seconds == null ? "—" : data.last_avg_gps_age_seconds + " s";
    document.getElementById("ingestLatency").textContent =
        data.last_upstream_latency_ms == null ? "—" : data.last_upstream_latency_ms + " ms";
    const reasons = Object.entries(data.reject_reasons || {}).map(([name, count]) => ({ name, count }));
    tableRows("ingestRejectReasons", reasons, "name");
}

const feedbackForm=document.getElementById("feedbackStatusForm");
if(feedbackForm){
 const stage=document.getElementById("feedbackStage"), reason=document.getElementById("feedbackRejectionReason"), fields=document.getElementById("feedbackRejectionFields");
 function syncRejectionFields(){const rejected=stage.value==="rejected";fields.hidden=!rejected;reason.disabled=!rejected;reason.required=rejected;reason.setCustomValidity("");}
 stage.addEventListener("change",syncRejectionFields);reason.addEventListener("input",()=>reason.setCustomValidity(""));syncRejectionFields();
 feedbackForm.onsubmit=async event=>{
 event.preventDefault();
 if(stage.value==="rejected"&&!reason.value.trim()){reason.setCustomValidity("Enter a rejection reason.");reason.reportValidity();return;}
 const button=feedbackForm.querySelector("button"), status=document.getElementById("feedbackStatusResult");button.disabled=true;status.textContent="Saving feedback status…";
 try{const response=await fetch(API+"/api/admin/feedback-status",{method:"POST",headers:{...auth(),"Content-Type":"application/json"},body:JSON.stringify({reference:document.getElementById("feedbackRef").value.trim(),status:stage.value,rejection_reason:stage.value==="rejected"?reason.value.trim():null})});const data=await response.json();if(!response.ok)throw Error(typeof data.detail==="string"?data.detail:"Unable to save");status.textContent="Saved: "+data.status.replaceAll("_"," ")+(data.status==="rejected"?" — the reason is visible on the tracking link.":"");}catch(error){status.textContent=error.message||"Unable to save";}finally{button.disabled=false;}
 };
}


function renderNightSleep(data) {
    const c=data.config;
    document.getElementById("nightSleepEnabled").checked=c.enabled;
    document.getElementById("nightSleepStart").value=c.start;
    document.getElementById("nightSleepEnd").value=c.end;
    document.getElementById("nightSleepLines").value=c.lines.join("\n");
    document.getElementById("nightSleepState").textContent=data.active?"SLEEPING":c.wake_until>Date.now()?"MANUALLY AWAKE":c.enabled?"AUTO · AWAKE":"DISABLED";
    document.getElementById("nightSleepSave").disabled=false;
    document.getElementById("nightSleepAuto").disabled=false;
    document.getElementById("nightSleepWake").disabled=!data.in_window;
}
async function loadNightSleep(){
    try{renderNightSleep(await request("/api/admin/night-sleep"));}
    catch(e){document.getElementById("nightSleepStatus").textContent=e.message;}
}
async function saveNightSleep(action){
    const status=document.getElementById("nightSleepStatus");
    const buttons=["nightSleepSave","nightSleepWake","nightSleepAuto"].map(id=>document.getElementById(id));
    buttons.forEach(b=>b.disabled=true);
    status.textContent="Saving…";
    try{
        const body=action?{action}:{enabled:document.getElementById("nightSleepEnabled").checked,start:document.getElementById("nightSleepStart").value,end:document.getElementById("nightSleepEnd").value,lines:document.getElementById("nightSleepLines").value.split("\n").map(s=>s.trim()).filter(Boolean)};
        const r=await fetch(API+"/api/admin/night-sleep",{method:"POST",headers:{...auth(),"Content-Type":"application/json"},body:JSON.stringify(body)});
        if(!r.ok)throw new Error("Could not save sleep settings (HTTP "+r.status+")");
        renderNightSleep(await r.json());status.textContent="Saved. Other clients will pick up the change automatically.";
    }catch(e){status.textContent=e.message;buttons.forEach(b=>b.disabled=false);}
}
document.getElementById("nightSleepSave").onclick=()=>saveNightSleep();
document.getElementById("nightSleepWake").onclick=()=>saveNightSleep("wake");
document.getElementById("nightSleepAuto").onclick=()=>saveNightSleep("auto");

function pushElement(id) { return document.getElementById(id); }

async function loadPush() {
    const send = pushElement("pushSend");
    send.disabled = true;
    pushElement("pushState").textContent = "Verifying Firebase without sending a notification…";
    try {
        const data = await request("/api/admin/push");
        const counts = pushElement("permissionCounts");
        counts.replaceChildren();
        const reported = Object.values(data.permissions).some(n => n > 0);
        for (const [label, number] of Object.entries(data.permissions)) {
            const tile = document.createElement("div");
            const name = document.createElement("span");
            const value = document.createElement("b");
            name.textContent = label;
            value.textContent = reported ? number : "—";
            tile.append(name, value);
            counts.append(tile);
        }
        pushElement("pushState").textContent = (data.configured
            ? "Firebase configured. Acceptance does not confirm delivery."
            : (data.setup_issue || "Firebase setup incomplete. Sending disabled.")) + (reported ? "" : " No permission reports yet.");
        const history = pushElement("pushHistory");
        history.replaceChildren();
        for (const row of data.history) {
            const item = document.createElement("li");
            item.textContent = [new Date(row.created).toLocaleString("en-IN",{timeZone:"Asia/Kolkata"})+" IST",row.status,row.title,row.body].join(" · ");
            history.append(item);
        }
        send.disabled = !data.configured;
    } catch (error) {
        pushElement("pushState").textContent = "Push service unavailable. " + error.message;
    }
}

pushElement("pushRefresh").onclick = loadPush;
(function initPush(form) {
    if (!form) return;
    const fields = form.elements;
    const result = document.getElementById("pushResult");
    let target = fields.body;
    for (const input of [fields.title, fields.body]) input.onfocus = () => { target = input; };
    for (const emoji of ["🚌","📍","🚧","⏳","⚠️","🎉","✅","🔔"]) {
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = emoji;
        button.onclick = () => {
            target.setRangeText(emoji,target.selectionStart,target.selectionEnd,"end");
            target.focus();
        };
        document.getElementById("pushEmoji").append(button);
    }
    function updateFields() {
        for (const [name,kind] of [["deadline","countdown"],["progress","progress"]]) {
            fields[name].required = fields.kind.value === kind;
            fields[name].parentElement.hidden = !fields[name].required;
        }
    }
    const tapLabel = () => "Open on tap · " + fields.destination.selectedOptions[0].text;
    fields.destination.onchange = () => {
        fields.version.required = fields.destination.value === "fare_calculator";
    };
    fields.destination.onchange();
    fields.kind.onchange = updateFields;
    updateFields();
    const submit = form.querySelector('[type="submit"]');
    pushElement("pushPreview").onclick = () => {
        pushElement("pushPreviewText").textContent = [fields.title.value.trim() || "Title",fields.body.value.trim() || "Message",
            "Audience · " + (fields.version.value.trim() || "All subscribed versions"), tapLabel(), "Preview only"].join(" · ");
    };
    form.addEventListener("submit", async event => {
        event.preventDefault();
        if (submit.disabled) return;
        const payload = {id:crypto.randomUUID(),kind:fields.kind.value,title:fields.title.value.trim(),body:fields.body.value.trim(),
            version:fields.version.value.trim() || null,silent:fields.silent.checked};
        if (fields.destination.value === "fare_calculator") payload.destination = fields.destination.value;
        if (payload.kind === "progress") payload.progress = Number(fields.progress.value);
        if (payload.kind === "countdown") payload.deadline = Math.floor(new Date(fields.deadline.value).getTime()/1000);
        if (payload.kind === "list" && payload.body.split("\n").length > 7) {
            result.textContent = "Use 7 lines or fewer."; return;
        }
        const audience = payload.version ? "version "+payload.version : "all subscribed versions";
        const extra = payload.deadline ? new Date(payload.deadline*1000).toLocaleString() : payload.progress != null ? payload.progress+"%" : "";
        if (!confirm(["Send now to "+audience+"?",payload.title,payload.body,tapLabel(),extra].join("\n"))) return;
        submit.disabled = true; pushElement("pushRefresh").disabled = true;
        result.textContent = "Sending…";
        try {
            const response = await fetch(API+"/api/admin/push", {method:"POST", headers:{...auth(),"Content-Type":"application/json"}, body:JSON.stringify(payload)});
            const data = await response.json();
            if (!response.ok || !data.accepted) throw new Error(typeof data.detail === "string" ? data.detail : "Check the notification fields.");
            result.textContent = "Firebase accepted the message. Delivery is not yet confirmed.";
            fields.title.value = fields.body.value = "";
        } catch (error) {
            result.textContent = error.message || "Could not confirm the send. Check before resending.";
        } finally { await loadPush(); pushElement("pushRefresh").disabled = false; }
    });
})(document.getElementById("pushForm"));

if (token) loadPush();
