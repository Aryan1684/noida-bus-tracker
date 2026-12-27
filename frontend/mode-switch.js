// Only animate transitions between the two tracker documents. Keep real links
// so back/forward, direct visits and navigation without JavaScript still work.
(() => {
    const root = document.documentElement;
    function mode(href) {
        if (!href) return "";
        const url = new URL(href,location.href);
        if (url.origin !== location.origin) return "";
        if (/^\/(?:index(?:\.html)?)?$/.test(url.pathname)) return "normal";
        if (/^\/simple(?:\.html)?\/?$/.test(url.pathname)) return "simple";
        return "";
    }
    const target = mode(location.href);
    function reveal(event) {
        const origin = mode(window.navigation?.activation?.from?.url || document.referrer);
        if (!target || !origin || target===origin || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
        const transition = event.viewTransition;
        if (transition) {
            root.dataset.reveal = target;
            transition.finished.finally(()=>delete root.dataset.reveal);
        } else if (document.body?.animate) {
            document.body.animate([{opacity:0.4,transform:"translateY("+(target==="simple"?12:-12)+"px)"},
                {opacity:1,transform:"none"}],{duration:230,easing:"ease-out"});
        }
    }
    window.addEventListener("onpagereveal" in window ? "pagereveal" : "pageshow",reveal);
})();
