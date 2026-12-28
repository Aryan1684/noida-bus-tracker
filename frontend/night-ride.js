// Decorative night views. The tracking clock and web status run independently.
(() => {
    "use strict";
    const scene = document.querySelector(".ride .scene");
    const find = selector => scene.querySelector(selector);
    const coach = find("#coach");
    const pause = find("#pauseRide");
    const reduced = matchMedia("(prefers-reduced-motion: reduce)");
    const stops = ["Botanical Garden", "Sector 52", "Pari Chowk"];
    const paintings = scene.querySelectorAll(".place");
    const art = new Image();
    art.onerror = ()=>scene.classList.add("missing-art");
    art.src = "assets/night-ride.webp";
    const effects = find("#atmosphere");
    const street = [find("#roadside"), find(".platform"), effects, find(".starfield")];
    const animations = new Set();
    let paused = false, inView = true, generation = 0;

    for (let i=0; i<26; i++) {
        const mote = document.createElement("i");
        mote.style.cssText = "--x:"+((i*59)%99)+"%;--y:"+(32+(i*29)%32)+"%;--r:"+(1+i%3)+
            "px;--delay:-"+(i*.311)+"s;--duration:"+(2+i%4)+"s";
        effects.append(mote);
    }
    function show(index) {
        scene.dataset.stop = index;
        find("#stopSign").textContent = stops[index];
    }
    function stopped() {
        return paused || !inView || document.hidden || find("#paneTools").classList.contains("open");
    }
    function sync() {
        const hold = stopped();
        scene.classList.toggle("offscreen",hold);
        for (const animation of animations) {
            if (animation.playState === "finished") continue;
            if (hold) animation.pause();
            else if (animation.playState === "paused") animation.play();
        }
    }
    function animate(el, frames, duration, easing="linear") {
        const animation = el.animate(frames, {duration, easing, fill:"both"});
        animations.add(animation);
        if (stopped()) animation.pause();
        return animation.finished;
    }
    function clear() {
        for (const animation of animations) animation.cancel();
        animations.clear();
        for (const painting of paintings) {
            painting.style.removeProperty("opacity");
            painting.style.removeProperty("z-index");
        }
    }
    function park() {
        // Start and end with closed doors. No wheel movement during the dwell.
        const panels = [
            {transform:"scaleX(1)",offset:.14}, {transform:"scaleX(.1)",offset:.23},
            {transform:"scaleX(.1)",offset:.71}, {transform:"scaleX(1)",offset:.8}
        ];
        return Promise.all([
            ...[...scene.querySelectorAll(".door")].map(door=>animate(door,panels,5600)),
            animate(find("#doorway"),[
                {opacity:0,offset:.12},{opacity:1,offset:.15},
                {opacity:1,offset:.8},{opacity:0,offset:.86}
            ],5600)
        ]);
    }
    function drive(from,to,ms,curve) {
        // The tyre radius is 18 units in the street's SVG coordinates.
        const angle = (to-from)*180/(18*Math.PI);
        return Promise.all([
            animate(coach,{transform:[from,to].map(x=>"translateX("+x+"px)")},ms,curve),
            ...[...scene.querySelectorAll(".wheel")].map(wheel=>
                animate(wheel,{transform:["rotate(0deg)","rotate("+angle+"deg)"]},ms,curve))
        ]);
    }
    async function loop(token) {
        let index = 0;
        while (generation === token) {
            await park();
            clear();
            await drive(0,490,2750,"cubic-bezier(.43,0,.76,.48)");
            const next = (index+1)%stops.length;
            // Change the shelter and sign only while both are invisible.
            paintings[next].style.zIndex = "1";
            paintings[index].style.opacity = "1";
            const fade = animate(paintings[next],{opacity:[0,1]},1400,"ease-in-out");
            await Promise.all(street.map(layer=>animate(layer,{opacity:[1,0]},700,"ease-in")));
            show(next);
            index = next;
            await Promise.all([fade,...street.map(layer=>animate(layer,{opacity:[0,1]},700,"ease-out"))]);
            clear();
            await drive(-650,0,3400,"cubic-bezier(.24,.52,.55,1)");
            clear();
        }
    }
    function reset() {
        generation++;
        clear();
        show(0);
        pause.hidden = reduced.matches || !coach.animate;
        if (!pause.hidden) loop(generation).catch(error=>{
            if (error.name !== "AbortError") {
                clear();
                show(0);
                pause.hidden = true;
                console.error(error);
            }
        });
    }
    pause.addEventListener("click",()=>{
        paused = !paused;
        pause.title = pause.querySelector("span").textContent = paused ? "Play animation" : "Pause animation";
        pause.querySelector("path").setAttribute("d",paused ? "M7 4v16l13-8z" : "M6 4h4v16H6zm8 0h4v16h-4z");
        sync();
    });
    if (window.IntersectionObserver) new IntersectionObserver(([entry])=>{
        inView = entry.isIntersecting;
        sync();
    }).observe(scene);
    new MutationObserver(sync).observe(find("#paneTools"),{attributes:true,attributeFilter:["class"]});
    document.addEventListener("visibilitychange",sync);
    reduced.addEventListener?.("change",reset);
    reset();
})();
