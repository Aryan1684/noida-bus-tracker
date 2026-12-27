// On modern browsers the old page stays as a snapshot until the incoming
// document is ready. Both halves then run on the same animation timeline.
(() => {
    const key = "nbt-mode-wipe-v2";
    const reduced = matchMedia("(prefers-reduced-motion: reduce)");
    const root = document.documentElement;
    let cover, timeout;
    function mode(url) {
        if (url.origin !== location.origin) return "";
        if (/^\/(?:index(?:\.html)?)?$/.test(url.pathname)) return "normal";
        if (/^\/simple(?:\.html)?\/?$/.test(url.pathname)) return "simple";
        return "";
    }
    const current = mode(new URL(location.href));

    function clear() {
        clearTimeout(timeout);
        cover?.remove();
        cover = null;
        delete root.dataset.reveal;
    }

    function overlay(target,phase) {
        root.dataset.reveal = target;
        cover = document.createElement("div");
        cover.className = "mode-wipe "+phase;
        cover.setAttribute("aria-hidden","true");
        // The same paths as noida-bus-tracker-mark.svg, grouped as in
        // mobile/lib/departure_intro.dart so each part can arrive separately.
        cover.innerHTML = `
            <svg class="mode-stroke" viewBox="0 0 100 100" preserveAspectRatio="none">
                <path pathLength="1" d="M-18 22 C20 -7 78 -7 98 24 S87 98 42 96 S-6 69 9 43 S77 14 80 45 S54 77 35 65 Q20 46 54 46"/>
            </svg>
            <div class="mode-intro">
                <svg viewBox="0 0 128 128">
                    <g class="mode-body"><path fill="#72F2BD" d="M18 83L32 44Q34 37 42 37H95Q104 37 106 46L112 72Q114 82 107 88L101 92H21Q15 92 18 83Z"/><path fill="#192342" d="M32 71L40 48H50L61 63L67 48H77L68 74H57L46 59L41 74H31Z"/><path fill="#192342" d="M84 48H95L100 67H78Z"/><path fill="#FFFBED" d="M98 74H106L104 80H96Z"/></g>
                    <g class="mode-wheel left"><path fill="#192342" d="M24 91a12 12 0 1 0 24 0a12 12 0 1 0 -24 0Z"/><path fill="#FFFBED" d="M30 91a6 6 0 1 0 12 0a6 6 0 1 0 -12 0Z"/></g>
                    <g class="mode-wheel right"><path fill="#192342" d="M79 91a12 12 0 1 0 24 0a12 12 0 1 0 -24 0Z"/><path fill="#FFFBED" d="M85 91a6 6 0 1 0 12 0a6 6 0 1 0 -12 0Z"/></g>
                    <g class="mode-roof"><path fill="#FF785D" d="M38 33L46 23H88L80 33Z"/></g>
                </svg>
                <strong>Noida Bus Tracker</strong>
            </div>`;
        root.append(cover);
    }

    window.addEventListener("pagehide",clear);
    if ("onpagereveal" in window && window.navigation && CSS.supports("view-transition-name","tracker-ink")) {
        window.addEventListener("pagereveal",event=>{
            const previous = navigation.activation?.from?.url;
            const transition = event.viewTransition;
            if (!transition || !previous || reduced.matches) return;
            const origin = mode(new URL(previous));
            if (!origin || !current || origin===current) return;
            overlay(current,"continuous");
            const sheet = cover;
            transition.ready.then(()=>{
                if (cover===sheet) sheet.classList.add("running");
            },()=>{ if (cover===sheet) clear(); });
            transition.finished.finally(()=>{ if (cover===sheet) clear(); });
            timeout = setTimeout(clear,1900);
        });
        return;
    }

    // Resolve before the destination paints. Expire abandoned navigations.
    let incoming;
    try {
        incoming = JSON.parse(sessionStorage.getItem(key));
        sessionStorage.removeItem(key);
    } catch { /* Storage disabled: leave standard links intact. */ }
    if (incoming && incoming.target===current && Date.now()-incoming.at < 9000 && !reduced.matches) {
        overlay(current,"unwind");
        cover.querySelector(".mode-stroke path").addEventListener("animationend",clear,{once:true});
        const sheet = cover;
        requestAnimationFrame(()=>requestAnimationFrame(()=>{
            if (cover===sheet) sheet.classList.add("running");
        }));
        timeout = setTimeout(clear,1700);
    }
    window.addEventListener("pageshow",event=>{ if (event.persisted) clear(); });
    document.addEventListener("click",event=>{
        const link = event.target.closest?.("a.simple-link,a.normal-link");
        if (!link || event.defaultPrevented || event.button!==0 || event.ctrlKey ||
            event.metaKey || event.altKey || event.shiftKey || reduced.matches) return;
        const target = mode(new URL(link.href));
        if (!current || !target || current===target) return;
        try {
            sessionStorage.setItem(key,JSON.stringify({target,at:Date.now()}));
        } catch { return; }
        event.preventDefault();
        clear();
        overlay(target,"curl");
        const sheet = cover;
        let leaving = false;
        function navigate() {
            if (leaving || cover!==sheet) return;
            leaving = true;
            clearTimeout(timeout);
            sheet.style.backgroundColor = "#192342";
            timeout = setTimeout(()=>{ clear(); sessionStorage.removeItem(key); },9000);
            location.assign(link.href);
        }
        sheet.querySelector(".mode-stroke path").addEventListener("animationend",navigate,{once:true});
        timeout = setTimeout(navigate,490);
    });
})();
