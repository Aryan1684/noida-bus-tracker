// An illustrated ride, independent of GPS, routes and the sleep timer.
(() => {
    "use strict";
    const scene = document.querySelector(".ride .scene");
    const byId = id => document.getElementById(id);
    const pickup = byId("pickup");
    const coach = byId("coach");
    const cat = byId("boardingCat");
    const passengers = [...byId("passengers").children];
    const reduced = matchMedia("(prefers-reduced-motion: reduce)");
    const stops = ["Botanical Garden", "Sector 52", "Pari Chowk", "Home"];
    const names = ["Chai", "Kulfi", "Biscuit"];
    const story = ["Three cats need a lift", "Kulfi’s at Sector 52", "One more at Pari Chowk", "All three made it home"];
    let count = 0, busy = false;
    const controls = pickup.closest(".ride-controls");
    controls.hidden = false;

    const save = byId("postcard");
    const art = new Image();
    art.src="assets/night-ride.webp";
    art.addEventListener("load",()=>{save.hidden=count!==names.length;});
    art.addEventListener("error",()=>scene.classList.add("missing-art"));
    // All artwork is same-origin. No names, device data or uploads.
    save.addEventListener("click",()=>{
        const canvas=document.createElement("canvas");
        canvas.width=816;
        canvas.height=680;
        const c=canvas.getContext("2d");
        if (!c || !art.naturalWidth) return;
        c.fillStyle="#fff1d5";
        c.fillRect(0,0,816,680);
        c.drawImage(art,770,514,764,508,24,24,768,512);
        c.fillStyle="#222337";
        c.font="italic 46px Georgia,serif";
        c.fillText("Good night, Noida.",32,599);
        c.font="20px system-ui";
        c.fillText("Chai, Kulfi & Biscuit made it home.",34,641);
        c.translate(721,607);
        c.rotate(-.14);
        c.strokeStyle=c.fillStyle="#9c5036";
        c.lineWidth=2;
        for (const r of [48,54]) {
            c.beginPath(); c.arc(0,0,r,0,Math.PI*2); c.stroke();
        }
        c.textAlign="center";
        c.font="bold 15px system-ui";
        c.fillText("NOIDA",0,-17);
        c.fillText("NIGHT BUS",0,30);
        for(const [x,y,r] of [[-14,-3,4],[-5,-8,4],[5,-8,4],[14,-3,4],[0,6,9]]){
            c.beginPath();c.arc(x,y,r,0,Math.PI*2);c.fill();
        }
        const link=document.createElement("a");
        link.href=canvas.toDataURL("image/jpeg",.92);
        link.download="good-night-noida.jpg";
        link.click();
    });

    for (let i=0;i<32;i++) {
        const mote=document.createElement("i");
        mote.style.cssText="--x:"+((i*59)%99)+"%;--y:"+(32+(i*29)%32)+"%;--r:"+(1+i%3)+
            "px;--delay:-"+(i*.311)+"s;--duration:"+(2+i%4)+"s";
        byId("atmosphere").append(mote);
    }
    function stamp(total) {
        byId("rideCount").textContent=total+" of 3 aboard";
        controls.querySelectorAll(".paw").forEach((paw,i)=>{
            paw.classList.toggle("stamped",i<total);
        });
    }
    function arrive() {
        scene.dataset.stop = count;
        save.hidden=count!==names.length || !art.naturalWidth;
        byId("stopSign").textContent = stops[count];
        cat.style.display = count === names.length ? "none" : "";
        byId("catShadow").style.display=cat.style.display;
        if (count<names.length) byId("rider").setAttribute("href",passengers[count].getAttribute("href"));
        passengers.forEach((seat,i) => { seat.style.visibility = i < count ? "visible" : "hidden"; });
        byId("story").textContent = story[count];
        stamp(count);
        pickup.querySelector("span").textContent = count < names.length ? "Pick up " + names[count] : "Ride again";
    }
    const trip=[];
    function move(el, frames, duration, easing) {
        if (reduced.matches || !el.animate) return;
        const animation=el.animate(frames,{duration,easing,fill:"both"});
        trip.push(animation);
        return animation.finished.catch(()=>{});
    }
    // Keep the bus in view. The kerb moves faster than the distant paintings.
    async function drive() {
        if (reduced.matches || !coach.animate) return;
        const roadside = byId("roadside");
        const paintings = scene.querySelectorAll(".place");
        const travel = 1950;
        const ease = "cubic-bezier(.46,0,.54,1)";
        const last = count===names.length-1;
        const street = scene.querySelector(".street");

        pickup.querySelector("span").textContent=last ? "Going home…" : "On the way…";
        const handoff=move(roadside,[{transform:"translateX(0)"},{transform:"translateX(-635px)"}],travel/2,"ease-in");
        const journey = [
            move(paintings[count],[
                {transform:"scale(1)"},{transform:"translateX(-7%) scale(1.16)"}
            ],travel,ease),
            move(paintings[count+1],[
                {opacity:0,transform:"translateX(7%) scale(1.16)",offset:last ? .72 : .22},
                {opacity:1,transform:"scale(1)"}
            ],travel,"ease-out"),
            move(coach,[
                {transform:"translateX(0)"},{transform:"translateX(0)",offset:.1},
                {transform:"translateX(55px)",offset:.53},
                {transform:last?"translateX(505px)":"translateX(0)"}
            ],travel,"ease-in-out"),
            move(byId("markings"),[{strokeDashoffset:0},{strokeDashoffset:1080}],travel,ease),
            ...[...scene.querySelectorAll(".wheel")].map(el=>move(el,[
                {transform:"rotate(0deg)"},{transform:"rotate(3240deg)"}
            ],travel,ease))
        ];
        // Swap the sign while it is out of frame.
        await handoff;
        byId("stopSign").textContent=stops[count+1];
        scene.setAttribute("data-arriving",String(count+1));
        if(last) {
            roadside.style.visibility="hidden";
            journey.push(move(street,[{opacity:1,offset:.52},{opacity:0}],travel/2,"ease-in"));
        } else {
            journey.push(move(roadside,[{transform:"translateX(635px)"},{transform:"translateX(0)"}],travel/2,"ease-out"));
        }
        await Promise.all(journey);
        roadside.style.visibility="";
        scene.removeAttribute("data-arriving");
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
            pickup.querySelector("span").textContent="Boarding…";
            byId("catShadow").style.display="none";
            await move(cat,[
                {transform:"translate(0,0)"},
                {transform:"translate(-34px,-12px) rotate(-9deg)",offset:.26},
                {transform:"translate(-69px,2px) rotate(4deg)",offset:.46},
                {transform:"translate(-113px,-25px) rotate(-11deg) scale(.76)",offset:.75},
                {transform:"translate(-130px,-13px) scale(.46)",opacity:0}
            ],850,"ease-in-out");
            cat.style.display="none";
            passengers[count].style.visibility="visible";
            stamp(count+1);
            byId("story").textContent=names[count]+" hopped on!";
            scene.classList.remove("boarding");
            const x=[206,260,316][count];
            move(passengers[count],[
                {transform:"translateY(30px)"},{transform:"translateY(-2px)",offset:.78},{transform:"translateY(0)"}
            ],390,"ease-out");
            await move(byId("thanks"),[
                {opacity:0,transform:"translate("+x+"px,124px) scale(.35)"},
                {opacity:1,transform:"translate("+x+"px,99px) scale(1)",offset:.42},
                {opacity:0,transform:"translate("+x+"px,68px) scale(.78)"}
            ],660,"ease-out");
            await drive();
            count++;
            arrive();
        } finally {
            // Release completed animation layers after the new stop has taken over.
            for (const animation of trip.splice(0)) animation.cancel();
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
        if (reduced.matches) for (const animation of trip) animation.finish();
    });
})();
