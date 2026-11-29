(async function () {
    const links = document.querySelectorAll("[data-beta-download]");
    const status = document.querySelectorAll("[data-beta-status]");
    const url = "/downloads/noida-bus-tracker.apk";
    try {
        const response = await fetch("/downloads/android.json", { cache: "no-store" });
        if (!response.ok) throw new Error("Manifest unavailable");
        const release = await response.json();
        if (!/^\d+\.\d+\.\d+$/.test(release.version) || !Number.isSafeInteger(release.bytes) || release.bytes <= 0) throw new Error("Invalid manifest");
        const asset = await fetch(url, { method: "HEAD", cache: "no-store" });
        if (!asset.ok || !/application\/(vnd\.android\.package-archive|octet-stream)/i.test(asset.headers.get("content-type") || "")) throw new Error("APK unavailable");
        const size = (release.bytes / 1000000).toFixed(1);
        links.forEach(link => {
            link.href = url;
            link.download = "noida-bus-tracker.apk";
            link.removeAttribute("aria-disabled");
            link.textContent = "↓ Download Android APK";
        });
        status.forEach(node => { node.textContent = "Android beta v" + release.version + " · " + size + " MB · Free"; });
    } catch (_) {
        links.forEach(link => { link.textContent = "Beta APK publishing"; });
        status.forEach(node => { node.textContent = "Download is not available yet. Refresh later or keep using the web tracker."; });
    }
})();
