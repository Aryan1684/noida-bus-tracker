const USE_LOCAL_PROXY =
    /^deploy-preview-\d+--noidabus\.netlify\.app$/.test(location.hostname) ||
    location.hostname === "localhost" ||
    location.hostname === "127.0.0.1" ||
    /\.run\.app$/i.test(location.hostname);

const TRACKER_API = USE_LOCAL_PROXY
    ? "/fleet-data"
    : "https://noida-bus-tracker.onrender.com";

// All public tracking views honour the same switch as the operator dashboard.
const trackerReady = (function () {
    let checking = false;
    async function check() {
        if (checking) return true;
        checking = true;
        try {
            const response = await fetch(TRACKER_API + "/api/maintenance", {
                cache: "no-store",
                signal: AbortSignal.timeout(8000),
            });
            if (response.ok && (await response.json()).enabled) {
                location.replace("./maintenance.html");
                return false;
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
