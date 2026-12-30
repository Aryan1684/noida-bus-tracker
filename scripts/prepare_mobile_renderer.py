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
    edit("site-status.js", [
        ('TRACKER_API + "/api/web-status"', "window.NoidaMobile.fleetStatus"),
        ("setInterval(check, 15000)", "setInterval(check, window.NoidaMobile.statusPoll)")])
    edit("fleet-map.mjs", [
        ("createPollPolicy(5000)", "createPollPolicy(window.NoidaMobile.poll)")])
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
