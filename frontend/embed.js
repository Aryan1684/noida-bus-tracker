// Run before styles and analytics. The parent may suppress the referrer.
(() => {
    if (window.self === window.top) return;
    const root = document.documentElement;
    if (root.dataset.analyticsPath !== "/simple.html") {
        if (["/", "/index.html", "/index"].includes(location.pathname)) {
            location.replace("/simple.html#trip");
        }
        return;
    }
    root.dataset.analyticsPath = "/embedded.html";
    document.addEventListener("DOMContentLoaded", () => {
        // Geolocation may be unavailable in cross-origin frames.
        for (const [selector, label] of [["header a", "Full tracker ↗"], ["nav a", "Nearby ↗"]]) {
            const link = document.querySelector(selector);
            link.href = "./";
            link.target = "_blank";
            link.rel = "noopener noreferrer";
            link.textContent = label;
        }
    }, {once:true});
})();
