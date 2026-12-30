"""Bind the APK's private copy of the existing 3D viewer to Android config.

Do not edit shared website assets. Fail the build if an integration point moved.
"""
from pathlib import Path
import re

ROOT = Path(__file__).resolve().parents[1]
ASSETS = ROOT / "mobile/android/app/src/main/assets/fleet"


def replace(text, original, replacement):
    if text.count(original) != 1:
        raise ValueError(f"Review the Android fleet binding for {original}")
    return text.replace(original, replacement)


def prepare(dest):
    def edit(file, pairs):
        path = dest / file
        source = path.read_text()
        for old, new in pairs:
            source = replace(source, old, new)
        path.write_text(source)

    path = dest / "api-config.js"
    text = path.read_text()
    start = text.index("    const API_BASE_URL")
    end = text.index("    function showBackup", start)
    text = text[:start] + """    const baseUrl = window.NoidaMobile.origin;
    const backupURL = window.NoidaMobile.backup;
""" + text[end:]
    # Preserve the browser's backup selection logic and logical route names.
    text = replace(text, "await fetch(resource, {...options,signal})",
                   "await fetch(window.NoidaMobile.fleetBuses, {...options,signal,redirect:'error'})")
    path.write_text(text)
    (dest / "fleet-sleep.html").write_bytes((ROOT / "mobile/fleet-sleep.html").read_bytes())
    edit("site-status.js", [
        ('const trackerReady =', """function openFleetSleep(state) {
    const url = new URL("./fleet-sleep.html", location.href);
    url.search = location.search;
    url.hash = new URLSearchParams({until: String(state.expires_at ?? ""),
        lang: window.NoidaMobile.hindi ? "hi" : "en"}).toString();
    location.replace(url.href);
}
const trackerReady ="""),
        ('location.replace((status.kind === "sleep" ? "./sleep.html" : "./maintenance.html") + suffix);',
         'if (status.kind === "sleep") openFleetSleep(status); else location.replace("./maintenance.html" + suffix);'),
        ('TRACKER_API + "/api/web-status"', "window.NoidaMobile.fleetStatus"),
        ("setInterval(check, 15000)", "setInterval(check, window.NoidaMobile.statusPoll)")])
    edit("fleet-map.mjs", [
        ('location.replace("./maintenance.html");',
         'if (body.kind === "sleep") openFleetSleep(body); else location.replace("./maintenance.html");'),
        ('el.append(coach);', 'coach.dataset.deck = window.NoidaMobile.decks.includes(entry.fix.id) ? "2" : "1"; el.append(coach);'),
        ('entry.fix.id + " · " + status', 'entry.fix.id + (window.NoidaMobile.decks.includes(entry.fix.id) ? " · DD · " : " · ") + status'),
        ("createPollPolicy(5000)", "createPollPolicy(window.NoidaMobile.poll)")])
    edit("coach-model.mjs", [
        ("function coachArtwork(heading, tilt)", "function coachArtwork(heading, tilt, upper=false)"),
        ('const key = heading + "/" + tilt;', 'const key = heading + "/" + tilt + "/" + upper;'),
        ('const u = x*c-y*s', 'if (upper && z>=3.2 && z<=3.25) z+=1.85; const u = x*c-y*s'),
        ('    top(3.2,', """    if (upper) {
        side(x,-5.9,5.9,3.15,5.03,"#dd632f");
        end(y,-1.42,1.42,3.15,5.03,"#b8481f");
        end(y,-1.25,1.25,3.38,4.80,"#263f50");
        for(let j=0;j<7;j++) {
            const a=-5.52+j*1.57;
            side(x,a,a+1.46,3.38,4.80,j%2?"#223d52":"#375771");
        }
    }
    top(3.2,"""),
        ('const frame = angle+"/"+pitch;', 'const frame = angle+"/"+pitch+"/"+el.dataset.deck;'),
        ('"coach-frame-" + angle', '"coach-frame-" + el.dataset.deck + "-" + angle'),
        ('coachArtwork(angle,pitch);', 'coachArtwork(angle,pitch,el.dataset.deck==="2");')])
    edit("fleet-motion.mjs", [
        ('new URL("./assets/noida-network.json", import.meta.url)', "window.NoidaMobile.catalogue")])
    # Both MapLibre and the 2D fallback use configured tile URLs. Do not
    # ship the website's MapTiler browser key or any provider-specific calls.
    path = dest / "map-provider.js"
    provider = path.read_text()
    style = provider[provider.index("    const credit ="):provider.index("    const RETRY_MS")]
    path.write_text("(() => { const streetUrl = window.NoidaMobile.tiles;\n" + style +
                    "window.NoidaMapProvider = {streetStyle, leaflet(layer, url, map) {"
                    "Object.assign(layer.options, {tileSize:256, zoomOffset:0,maxNativeZoom:19, attribution:credit});"
                    "layer.setUrl(streetUrl,true); layer.addTo(map); }}; })();\n")
    path = dest / "fleet-view.mjs"
    view = path.read_text()
    view = re.sub(r"^const mapKey = .+$", "", view, flags=re.M)
    view = re.sub(r"const tileUrl = .+? \+ mapKey;", "const tileUrl = window.NoidaMobile.tiles;", view)
    view = re.sub(r"^ +const (styleUrl|chosen) = .+?mapKey.*$|^ +if \(chosen\?\.key\) provider.vector.*$",
                  "", view, flags=re.M)
    view = replace(view, "chosen?.key ? provider.withKey(styleUrl, chosen.key) : provider.streetStyle()",
                   "provider.streetStyle()")
    view = replace(view, "Boolean(chosen)", "false")
    if "mapKey" in view or "api.maptiler.com" in view:
        raise ValueError("Unexpected provider code in Android fleet view")
    path.write_text(view)
    path = dest / "fleet.html"
    html = re.sub(r'^.*(?:rel="canonical"|support-prompt\.css|src="support\.js).*?$', '',
                  path.read_text(), flags=re.M)
    # The app's embedded map uses the same low-floor coach styling at icon size.
    html = replace(html, '<span class="fleet-transit-loader" aria-hidden="true"><svg><use href="#i-bus"/></svg></span>', """
    <span class="fleet-transit-loader" aria-hidden="true">
      <svg viewBox="0 0 100 42" style="stroke:none;left:2px;width:34px;top:1px">
        <defs><linearGradient id="coachBody" x2="0" y2="1"><stop stop-color="#dbfff7"/><stop offset="1" stop-color="#007363"/></linearGradient></defs>
        <rect x="16" y="2" width="47" height="5" rx="2" fill="#97afb3"/>
        <rect x="2" y="5" width="94" height="30" rx="4" fill="url(#coachBody)"/>
        <path fill="#142632" d="M3 8h92v15H3z M34 20h10v13H34z M66 20h10v13H66z"/>
        <path stroke="#77a0b5" stroke-width="10" stroke-dasharray="6 1.7" d="M5 15h70"/>
        <path fill="#467589" d="M78 11h16v13H78z"/>
        <path fill="#ffc24e" d="M81 7h10v3H81zM84 30h5v2h-5z"/>
        <path stroke="#d4f56c" stroke-width="2" d="M3 24h27l19 6h17"/>
        <path stroke="#fff" stroke-width="2" d="M78 28h4m9 0h4"/>
        <g fill="#b9cbd3" stroke="#142632" stroke-width="3"><circle cx="18" cy="34" r="4.5"/><circle cx="59" cy="34" r="4.5"/></g>
      </svg>
    </span>""")
    html = replace(html, "</body>", """<script>
    for (const link of document.querySelectorAll('a[href]')) {
        const key = link.getAttribute('href').split('#')[0];
        if (['data-sources.html','privacy.html','contact.html','support.html','fleet.html'].includes(key))
            link.href = window.NoidaMobile[key] + link.hash;
    }
    </script></body>""")
    path.write_text(html)
    edit("analytics.js", [
        ('API + "/api/analytics/event"', "window.NoidaMobile.event"),
        ('API + "/api/analytics/location-demand"', "window.NoidaMobile.demand"),
        ('API + "/api/analytics/search-area"', "window.NoidaMobile.area")])
    path = dest / "analytics.js"
    path.write_text("".join(line for line in path.read_text().splitlines(keepends=True)
                            if not line.strip().startswith("const API = ")))
    edit("fleet-view.mjs", [
        ("https://unpkg.com/leaflet@1.9.4/dist/leaflet." + ext, "./vendor/leaflet." + ext)
        for ext in ("css", "js")])
    edit("fleet.html", [
        ("https://cdn.jsdelivr.net/npm/maplibre-gl@4.7.1/dist/maplibre-gl." + ext,
         "./vendor/maplibre-gl." + ext) for ext in ("css", "js")])


if __name__ == "__main__":
    prepare(ASSETS)
