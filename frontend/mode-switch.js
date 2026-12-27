// Animate only on a settled document. The complete bus bridges the navigation.
(() => {
    const key = "nbt-mode-transfer-v3";
    const motion = matchMedia("(prefers-reduced-motion: reduce)");
    const root = document.documentElement;
    let cover, timeout, frame;
    function mode(url) {
        if (url.origin !== location.origin) return "";
        if (/^\/(?:index(?:\.html)?)?$/.test(url.pathname)) return "normal";
        if (/^\/simple(?:\.html)?\/?$/.test(url.pathname)) return "simple";
        return "";
    }
    const current = mode(new URL(location.href));
    function clear() {
        clearTimeout(timeout);
        cancelAnimationFrame(frame);
        cover?.remove();
        cover = null;
        delete root.dataset.reveal;
    }
    function show(target, phase) {
        root.dataset.reveal = target;
        cover = document.createElement("div");
        cover.className = "mode-wipe " + phase;
        cover.setAttribute("aria-hidden","true");
        // Animate small HTML layers. Each bus part is a static vector.
        cover.innerHTML = `
            <canvas class="mode-stroke"></canvas>
            <div class="mode-intro">
                <div class="mode-symbol">
                    <span class="mode-body"><svg viewBox="0 0 128 128"><path fill="#72F2BD" d="M18 83L32 44Q34 37 42 37H95Q104 37 106 46L112 72Q114 82 107 88L101 92H21Q15 92 18 83Z"/><path fill="#192342" d="M32 71L40 48H50L61 63L67 48H77L68 74H57L46 59L41 74H31Z"/><path fill="#192342" d="M84 48H95L100 67H78Z"/><path fill="#FFFBED" d="M98 74H106L104 80H96Z"/></svg></span>
                    <span class="mode-wheel left"><svg viewBox="0 0 128 128"><path fill="#192342" d="M24 91a12 12 0 1 0 24 0a12 12 0 1 0 -24 0Z"/><path fill="#FFFBED" d="M30 91a6 6 0 1 0 12 0a6 6 0 1 0 -12 0Z"/></svg></span>
                    <span class="mode-wheel right"><svg viewBox="0 0 128 128"><path fill="#192342" d="M79 91a12 12 0 1 0 24 0a12 12 0 1 0 -24 0Z"/><path fill="#FFFBED" d="M85 91a6 6 0 1 0 12 0a6 6 0 1 0 -12 0Z"/></svg></span>
                    <span class="mode-roof"><svg viewBox="0 0 128 128"><path fill="#FF785D" d="M38 33L46 23H88L80 33Z"/></svg></span>
                </div>
                <strong>Noida Bus Tracker</strong>
            </div>`;
        root.append(cover);
        return cover;
    }

    // One continuous loop. The brush enters at the top left and leaves at the bottom right.
    // Distances are along the curve in a 100 x 100 coordinate space (total length ~670).
    const drawIn = [[0,0,5],[.28,119,9],[.46,257,20],[.65,444,39],[.8,520,44],[1,603,52]];
    const drawOut = [[0,0,52],[.24,91,44],[.5,314,32],[.7,505,15],[.88,625,9],[1,670,2]];
    function sweep(sheet, opening) {
        const canvas = sheet.querySelector("canvas");
        // Bound the raster work on high-DPI phones. No layout reads during the sweep.
        const w = sheet.clientWidth, h = sheet.clientHeight;
        const scale = Math.min(1, 1024 / Math.max(w,h));
        canvas.width = Math.ceil(w * scale);
        canvas.height = Math.ceil(h * scale);
        const ctx = canvas.getContext("2d");
        if (!ctx || typeof Path2D === "undefined") {
            sheet.classList.add("covered");
            if (opening) {
                clearTimeout(timeout);
                timeout = setTimeout(clear, 310);
            }
            return;
        }
        const curve = new Path2D("M-12 23 C17 -10 90 -15 102 24 C117 73 74 114 30 102 C-22 87 -1 16 48 16 C101 16 85 87 40 82 C4 78 24 35 58 45 C88 54 101 81 107 115");
        ctx.setTransform(canvas.width/100,0,0,canvas.height/100,0,0);
        ctx.strokeStyle = "#192342";
        ctx.lineCap = ctx.lineJoin = "round";
        ctx.setLineDash([670,670]);
        const stops = opening ? drawOut : drawIn;
        const duration = opening ? 475 : 505;
        const start = performance.now() + (opening ? 155 : 0);
        function paint(now) {
            if (sheet !== cover) return;
            if (now < start) {
                frame = requestAnimationFrame(paint);
                return;
            }
            const progress = (now - start) / duration;
            if (progress >= 1) {
                if (opening) clear();
                else sheet.classList.add("covered");
                return;
            }
            const i = stops.findIndex(stop => stop[0] > progress);
            const [t,d,width] = stops[i-1];
            const [end,next,thickness] = stops[i];
            const fraction = (progress-t)/(end-t);
            const distance = d + fraction*(next-d);
            ctx.clearRect(0,0,100,100);
            ctx.lineWidth = width + fraction*(thickness-width);
            ctx.lineDashOffset = opening ? -distance : 670-distance;
            ctx.stroke(curve);
            frame = requestAnimationFrame(paint);
        }
        // Keep a single solid frame under the bus until the brush begins to retract.
        if (opening) {
            ctx.fillStyle = ctx.strokeStyle;
            ctx.fillRect(0,0,100,100);
        }
        frame = requestAnimationFrame(paint);
    }

    let transfer;
    try {
        transfer = JSON.parse(sessionStorage.getItem(key));
        sessionStorage.removeItem(key);
    } catch { /* Standard navigation also works with storage disabled. */ }
    const elapsed = Date.now() - transfer?.at;
    const arriving = current && transfer?.target === current && elapsed >= 0 && elapsed < 12000;
    if (arriving && !motion.matches) {
        const sheet = show(current, "hold");
        let last = 0, quiet = 0;
        function reveal() {
            if (sheet !== cover || !sheet.classList.contains("hold")) return;
            clearTimeout(timeout);
            sheet.classList.replace("hold","unwind");
            timeout = setTimeout(clear, 850);
            sweep(sheet, true);
        }
        function settle(time) {
            if (sheet !== cover || !sheet.classList.contains("hold")) return;
            quiet = last && time-last < 35 ? quiet+1 : 0;
            last = time;
            if (quiet >= 4) reveal();
            else frame = requestAnimationFrame(settle);
        }
        // Let synchronous map/layout startup finish without waiting for GPS or tiles.
        document.addEventListener("DOMContentLoaded", () => {
            if (sheet !== cover || !sheet.classList.contains("hold")) return;
            clearTimeout(timeout);
            frame = requestAnimationFrame(settle);
            timeout = setTimeout(reveal, 480);
        }, {once:true});
        timeout = setTimeout(reveal, 1800);
    }
    window.addEventListener("pageshow", e => { if (e.persisted) clear(); });
    document.addEventListener("click", event => {
        const link = event.target.closest?.("a.simple-link,a.normal-link");
        if (!link || event.defaultPrevented || event.button !== 0 || event.ctrlKey ||
            event.metaKey || event.altKey || event.shiftKey || motion.matches ||
            link.hasAttribute("download") || (link.target && link.target !== "_self")) return;
        const target = mode(new URL(link.href));
        if (!current || !target || current === target) return;
        if (cover) { event.preventDefault(); return; }
        try { sessionStorage.setItem(key,JSON.stringify({target,at:Date.now()})); }
        catch { return; }
        event.preventDefault();
        const sheet = show(target,"prepare");
        let leaving = false;
        function navigate() {
            if (leaving || cover !== sheet) return;
            leaving = true;
            clearTimeout(timeout);
            cancelAnimationFrame(frame);
            sheet.className = "mode-wipe hold";
            timeout = setTimeout(() => {
                clear();
                try { sessionStorage.removeItem(key); } catch {}
            }, 12000);
            location.assign(link.href);
        }
        sheet.addEventListener("animationend", e => {
            if (e.animationName === "snap-roof") navigate();
        });
        // Paint the starting positions before starting the animation clock.
        frame = requestAnimationFrame(() => {
            frame = requestAnimationFrame(() => {
                if (cover !== sheet || leaving) return;
                sheet.classList.replace("prepare","assemble");
                clearTimeout(timeout);
                timeout = setTimeout(navigate, 900);
                sweep(sheet, false);
            });
        });
        timeout = setTimeout(navigate, 1000);
    });
})();
