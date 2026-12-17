(function () {
    const links = document.querySelectorAll("[data-beta-download]");
    const status = document.querySelectorAll("[data-beta-status]");
    const hashes = document.querySelectorAll("[data-beta-sha]");
    const url = "/downloads/noida-bus-tracker.apk";
    let running = false;
    let lastRelease = null;
    function olderVersion(a,b) {
        const x=a.split(".").map(Number), y=b.split(".").map(Number);
        for(let i=0;i<3;i++) { if(x[i]!==y[i]) return x[i]<y[i]; }
        return false;
    }
    function showLink(assetUrl) {
        const guide=assetUrl==="/android-update.html";
        links.forEach(link => {
            link.href = assetUrl;
            if(guide)link.removeAttribute("download");else link.download = "noida-bus-tracker.apk";
            link.removeAttribute("aria-disabled");
            link.textContent = guide ? "↓ Android download & update guide" : "↓ Download Android APK";
        });
    }
    function showRelease(release) {
        const assetUrl = release.apk_path==="/downloads/noida-bus-tracker-install.apk" ? "/android-update.html" : url + "?v=" + encodeURIComponent(release.version) + "&sha=" + release.sha256;
        showLink(assetUrl);
        const size = (release.bytes / 1000000).toFixed(1);
        status.forEach(node => { node.textContent = "Android beta v" + release.version + " · " + size + " MB · Free"; });
        hashes.forEach(node => { node.textContent = release.sha256; });
    }
    // Track intent only; the direct download link must remain independent of analytics.
    document.addEventListener("click", event => {
        const link=event.target?.closest?.("[data-beta-download]");
        if(!link || event.defaultPrevented || link.getAttribute?.("aria-disabled")==="true") return;
        try {
        if(lastRelease?.apk_path==="/downloads/noida-bus-tracker-install.apk")return;
        let handoff = link.parentElement?.querySelector(".apk-handoff");
        if (!handoff) {
            handoff = document.createElement("div");
            handoff.className = "apk-handoff";
            handoff.setAttribute("role", "status");
            handoff.style.cssText = "margin:.7rem 0;font-size:.9rem;line-height:1.5";
            link.insertAdjacentElement("afterend", handoff);
        }
        handoff.replaceChildren(document.createTextNode("Download requested. Check your browser’s downloads. On Android, open the downloaded APK and follow the installation prompts; allow installation from your browser only if you trust this source. If nothing starts, "));
        const retry = document.createElement("a");
        retry.href = link.href;
        retry.download = "noida-bus-tracker.apk";
        retry.textContent = "try the download again";
        handoff.append(retry, document.createTextNode(". The browser controls download progress. "));
        const counted=document.createElement("a");counted.href="https://noida-bus-tracker.onrender.com/api/android-download?v="+encodeURIComponent(lastRelease?.version||"unknown");counted.textContent="Alternative download";handoff.append(counted);
        } catch (_) {}
        try {
            window.noidaBusAnalytics?.track?.("apk_download_clicked", {
                app_version: lastRelease?.version || "unknown",
                placement: link.closest(".app-coming-soon-modal") ? "dialog" : "page"
            });
        } catch (_) {}
    });
    // The APK is committed with its manifest and verified by the release workflow.
    // Browser HEAD requests can fail due to network/cache/proxy behavior, so they
    // must not gate downloads. The static HTML link also works without JavaScript.
    const fallback=Array.from(links).some(link=>link.getAttribute?.("href")==="/android-update.html")?"/android-update.html":url;
    showLink(fallback);
    async function syncRelease() {
        if (running || !links.length) return;
        running = true;
        try {
            const response = await fetch("/downloads/android.json?t=" + Date.now(), {cache:"no-store"});
            if (!response.ok) throw new Error("Manifest unavailable");
            const release = await response.json();
            if (!release || typeof release.version !== "string" || !/^\d+\.\d+\.\d+$/.test(release.version) ||
                !Number.isSafeInteger(release.bytes) || release.bytes <= 0 || typeof release.sha256 !== "string" ||
                !/^[a-f0-9]{64}$/.test(release.sha256)) throw new Error("Invalid manifest");
            if (lastRelease && olderVersion(release.version,lastRelease.version)) throw new Error("Stale release manifest");
            lastRelease = release;
            showRelease(release);
        } catch (_) {
            // A failed metadata refresh is not proof that the APK is missing.
            // Keep the direct URL available and avoid claiming an unverified version.
            if (lastRelease) {
                showRelease(lastRelease);
                status.forEach(node => { node.textContent += " · Last checked"; });
                hashes.forEach(node => { node.textContent = "Last checked: " + lastRelease.sha256 + " — refresh manifest before verifying a new download"; });
            } else {
                showLink(fallback);
                hashes.forEach(node => { node.textContent = "Unavailable — check release manifest before installing"; });
                status.forEach(node => { node.textContent = "Android beta · Free · Version check unavailable"; });
            }
        } finally { running = false; }
    }
    syncRelease();
    setInterval(() => { if (!document.hidden) syncRelease(); }, 60000);
    document.addEventListener("visibilitychange", () => { if (!document.hidden) syncRelease(); });
    window.addEventListener("pageshow", syncRelease);
})();
