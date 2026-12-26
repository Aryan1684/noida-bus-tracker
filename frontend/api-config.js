/* Public deployment setting. Do not place secrets here.
   Set API_BASE_URL to an HTTPS backend URL or a same-origin proxy path.
   Empty means auto-select by hostname. This is not a URL-query override. */
(function () {
    "use strict";
    const API_BASE_URL = "";
    function resolveApiBase(configured, hostname) {
        if (typeof configured === "string" && configured.trim()) {
            const raw = configured.trim().replace(/\/+$/, "");
            if (raw.startsWith("/") && !raw.startsWith("//") && !/[?#\\\s]/.test(raw)) return raw;
            try {
                const u = new URL(raw);
                const local = ["localhost","127.0.0.1","[::1]"].includes(u.hostname);
                if ((u.protocol === "https:" || (u.protocol === "http:" && local)) &&
                    !u.username && !u.password && !u.search && !u.hash) return u.href.replace(/\/+$/, "");
            } catch (_) {}
            throw new Error("Invalid configured tracker API base URL");
        }
        if (["localhost","127.0.0.1","[::1]"].includes(hostname)) return "http://127.0.0.1:8000";
        if (/^deploy-preview-\d+--(?:noidabus|noidabustt)\.netlify\.app$/.test(hostname) || /\.run\.app$/i.test(hostname)) return "/fleet-data";
        return "https://noida-bus-tracker-processing.onrender.com";
    }
    window.NoidaApiConfig = Object.freeze({baseUrl:resolveApiBase(API_BASE_URL,location.hostname)});
})();
