const TRACKER_API = window.NoidaApiConfig.baseUrl;

// All public tracking views honour the same switch as the operator dashboard.
const trackerReady = (function () {
    let checking = false;
    const preview = /^deploy-preview-\d+--(?:noidabus|noidabus2|noidabusns|nimble-cocada-1c8db5)\.netlify\.app$/.test(location.hostname) && ["christmas","newyear"].some(key=>new URLSearchParams(location.search).get(key)==="preview");
    if (preview) return Promise.resolve(true);
    async function check() {
        if (checking) return true;
        checking = true;
        try {
            const response = await fetch(TRACKER_API + "/api/web-status", {
                cache: "no-store",
                signal: AbortSignal.timeout(8000),
            });
            if (response.ok) {
                const status = await response.json();
                if (status.enabled) {
                    const suffix = /\/fleet\.html$/.test(location.pathname) ? "?view=fleet" : "";
                    location.replace((status.kind === "sleep" ? "./sleep.html" : "./maintenance.html") + suffix);
                    return false;
                }
            }
        } catch (_) {
            // The public map can still show routes during a feed outage.
        } finally {
            checking = false;
        }
        return true;
    }
    window.setInterval(check, 15000);
    return check();
})();
