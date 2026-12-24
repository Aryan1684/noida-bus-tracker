const TRACKER_API = window.NoidaApiConfig.baseUrl;

// All public tracking views honour the same switch as the operator dashboard.
const trackerReady = (function () {
    let checking = false;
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
                // Never start weather requests until the public page is confirmed awake.
                document.documentElement.dataset.trackerOpen = String(status.enabled === false);
                window.dispatchEvent(new CustomEvent("tracker-availability", {
                    detail: status.enabled === false,
                }));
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
