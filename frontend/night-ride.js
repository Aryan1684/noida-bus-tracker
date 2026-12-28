// An illustrated ride, independent of GPS, routes and the sleep timer.
(() => {
    "use strict";
    const scene = document.querySelector(".ride .scene");
    const byId = id => document.getElementById(id);
    const pickup = byId("pickup");
    const coach = byId("coach");
    const cat = byId("curbCat");
    const passengers = [...byId("passengers").children];
    const reduced = matchMedia("(prefers-reduced-motion: reduce)");
    const stops = ["Botanical Garden", "Sector 52", "Pari Chowk", "Home"];
    const names = ["Chai", "Kulfi", "Biscuit"];
    const story = ["Three cats need a lift", "Kulfi’s at Sector 52", "One more at Pari Chowk", "All three made it home"];
    let count = 0, busy = false;
    const controls = pickup.closest(".ride-controls");
    controls.hidden = false;

    // Static points of light and foliage between the tracks and the road.
    const leaves = byId("leaves");
    for (let i = 0; i < 160; i++) {
        const dot = document.createElementNS("http://www.w3.org/2000/svg","circle");
        dot.setAttribute("cx", (i * 137) % 600);
        dot.setAttribute("cy", 119 + (i * 47) % 65);
        dot.setAttribute("r", i % 5 ? 3 + i % 8 : 1.7);
        dot.setAttribute("fill", ["#ffba62","#19504b","#11293d","#154445","#0e3942"][i % 5]);
        leaves.append(dot);
    }
    function arrive() {
        scene.dataset.stop = count;
        byId("stopSign").textContent = stops[count];
        cat.style.display = count === names.length ? "none" : "";
        cat.style.color = passengers[count]?.getAttribute("color") || "";
        passengers.forEach((seat,i) => { seat.style.visibility = i < count ? "visible" : "hidden"; });
        byId("story").textContent = story[count];
        byId("rideCount").textContent = "Night ride · " + count + " of 3 aboard";
        pickup.querySelector("span").textContent = count < names.length ? "Pick up " + names[count] : "Ride again";
    }
    function move(el, frames, duration, easing) {
        if (reduced.matches || !el.animate) return;
        return el.animate(frames,{duration,easing}).finished.catch(()=>{});
    }
    async function board() {
        if (busy) return;
        if (count === names.length) {
            count = 0;
            arrive();
            return;
        }
        busy = true;
        pickup.setAttribute("aria-disabled","true");
        try {
            scene.classList.add("boarding");
            await move(cat,[
                {transform:"translate(0,0)"}, {transform:"translate(-40px,-9px)",offset:.25},
                {transform:"translate(-93px,0)",offset:.48}, {transform:"translate(-132px,-39px)",offset:.78},
                {transform:"translate(-155px,-13px) scale(.52)",opacity:.3}
            ],860,"ease-in-out");
            cat.style.display="none";
            passengers[count].style.visibility="visible";
            scene.classList.remove("boarding");
            await move(coach,[{transform:"translateX(0)",offset:.18},{transform:"translateX(520px)"}],980,"ease-in");
            count++;
            arrive();
            await move(coach,[{transform:"translateX(-440px)"},{transform:"translateX(0)"}],900,"ease-out");
        } finally {
            busy = false;
            pickup.removeAttribute("aria-disabled");
        }
    }
    pickup.addEventListener("click",board);
    cat.addEventListener("click",()=>pickup.click());
    arrive();
    if (window.IntersectionObserver) {
        new IntersectionObserver(([entry])=>scene.classList.toggle("offscreen",!entry.isIntersecting)).observe(scene);
    }
    reduced.addEventListener?.("change",()=>{
        if (reduced.matches) for (const el of [cat,coach]) el.getAnimations?.().forEach(anim=>anim.finish());
    });
})();
