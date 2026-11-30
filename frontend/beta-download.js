(function () {
    const links = document.querySelectorAll("[data-beta-download]");
    const status = document.querySelectorAll("[data-beta-status]");
    const url = "/downloads/noida-bus-tracker.apk";
    let running = false;
    let verified = null;
    let verifiedVersion = null;
    const versionKey = value => value.split(".").map(Number);
    function olderVersion(a,b) {
        const x=versionKey(a), y=versionKey(b);
        for(let i=0;i<3;i++) { if(x[i]!==y[i]) return x[i]<y[i]; }
        return false;
    }
    function unavailable() {
        links.forEach(link => {
            link.removeAttribute("href");
            link.setAttribute("aria-disabled", "true");
            link.textContent = "Beta APK publishing";
        });
        status.forEach(node => { node.textContent = "Download is not available yet. Keep using the web tracker."; });
    }
    async function syncRelease() {
        if (running || !links.length) return;
        running = true;
        try {
            const response = await fetch("/downloads/android.json?t=" + Date.now(), {cache:"no-store"});
            if (!response.ok) throw new Error("Manifest unavailable");
            const release = await response.json();
            if (!/^\d+\.\d+\.\d+$/.test(release.version) || !Number.isSafeInteger(release.bytes) || release.bytes <= 0 || !/^[a-f0-9]{64}$/.test(release.sha256)) throw new Error("Invalid manifest");
            if (verifiedVersion && olderVersion(release.version,verifiedVersion)) throw new Error("Stale release manifest");
            if (verified === release.sha256 && verifiedVersion === release.version) return;
            const assetUrl = url + "?v=" + encodeURIComponent(release.version) + "&sha=" + release.sha256;
            const asset = await fetch(assetUrl, {method:"HEAD",cache:"no-store"});
            if (!asset.ok || !/application\/(vnd\.android\.package-archive|octet-stream)/i.test(asset.headers.get("content-type") || "")) throw new Error("APK unavailable");
            const length = asset.headers.get("content-length");
            if (length !== null && Number(length) !== release.bytes) throw new Error("APK and manifest mismatch");
            const size = (release.bytes / 1000000).toFixed(1);
            links.forEach(link => {
                link.href = assetUrl;
                link.download = "noida-bus-tracker.apk";
                link.removeAttribute("aria-disabled");
                link.textContent = "↓ Download Android APK";
            });
            status.forEach(node => { node.textContent = "Android beta v" + release.version + " · " + size + " MB · Free"; });
            verified = release.sha256;
            verifiedVersion = release.version;
        } catch (_) {
            // Do not advertise an unverified replacement or a stale link.
            verified = null;
            unavailable();
        } finally { running = false; }
    }
    syncRelease();
    setInterval(() => { if (!document.hidden) syncRelease(); }, 60000);
    document.addEventListener("visibilitychange", () => { if (!document.hidden) syncRelease(); });
    window.addEventListener("pageshow", syncRelease);
})();
