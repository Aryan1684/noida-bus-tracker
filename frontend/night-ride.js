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
    const story = ["Three cats need a lift", "Kulfi’s next", "Biscuit’s waiting", "All three made it home"];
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
    const waiting=byId("waiting");
    const shadow=byId("catShadow");
    const trip=new Set();
    const paintings=scene.querySelectorAll(".place");
    const stopPosition="translateX(0)";
    let offscreen=false;

    function showPassenger(index) {
        waiting.style.visibility=index<names.length ? "visible" : "hidden";
        if (index>=names.length) return;
        byId("rider").setAttribute("href",passengers[index].getAttribute("href"));
        cat.style.display="";
        shadow.style.display="";
    }
    function arrive() {
        scene.dataset.stop=count;
        save.hidden=count!==names.length || !art.naturalWidth;
        byId("stopSign").textContent=stops[count];
        showPassenger(count);
        passengers.forEach((seat,i)=>{seat.style.visibility=i<count?"visible":"hidden";});
        byId("story").textContent=story[count];
        stamp(count);
        pickup.querySelector("span").textContent=count<names.length?"Pick up "+names[count]:"Ride again";
    }

    function syncMotion() {
        scene.classList.toggle("offscreen",offscreen || document.hidden);
        for (const a of trip) {
            if (a.playState==="finished") continue;
            if (reduced.matches) a.finish();
            else if (offscreen || document.hidden) a.pause();
            else if (a.playState==="paused") a.play();
        }
    }
    function move(el,frames,duration,easing="linear") {
        if (reduced.matches || !el.animate) return;
        const a=el.animate(frames,{duration,easing,fill:"both"});
        trip.add(a);
        if (document.hidden || offscreen) a.pause();
        return a.finished.catch(()=>{});
    }
    function release() {
        for (const a of trip) a.cancel();
        trip.clear();
    }

    // Travel 630 SVG units before changing the station, then 630 to the next
    // marker. Both marking patterns divide 1260 so the road never snaps back.
    async function drive() {
        if (reduced.matches || !coach.animate) return;
        const roadside=byId("roadside");
        const travel=2040;
        const ease="cubic-bezier(.42,0,.58,1)";
        const last=count===names.length-1;
        const street=scene.querySelector(".street");
        pickup.querySelector("span").textContent=last?"Going home…":"On the way…";
        scene.classList.add("leaving");
        const depart=move(roadside,[{transform:stopPosition},{transform:"translateX(-630px)"}],travel/2,"cubic-bezier(.42,0,.75,.57)");
        const rolling=[
            move(paintings[count],[{transform:"scale(1)"},{transform:"translateX(-6%) scale(1.14)"}],travel,ease),
            move(paintings[count+1],[
                {opacity:0,transform:"translateX(6%) scale(1.14)",offset:last ? .74 : .21},
                {opacity:1,transform:"scale(1)"}
            ],travel,"ease-out"),
            move(coach,[
                {transform:stopPosition},
                {transform:"translateX(29px)",offset:.5},
                {transform:last?"translateX(490px)":stopPosition}
            ],travel,ease),
            move(byId("markings"),[{strokeDashoffset:0},{strokeDashoffset:1260}],travel,ease),
            ...[...scene.querySelectorAll(".wheel")].map(el=>move(el,[
                {transform:"rotate(0deg)"},{transform:"rotate(3960deg)"}
            ],travel,ease))
        ];
        await depart;
        const next=count+1;
        byId("stopSign").textContent=stops[next];
        scene.dataset.arriving=next;
        if (last) {
            rolling.push(move(street,[{opacity:1,offset:.5},{opacity:0}],travel/2,"ease-in"));
        } else {
            showPassenger(next);
            // The kitten waits on the kerb. The shadow, passenger, shelter and
            // pickup post share the braking curve all the way to rest.
            for (const el of [roadside,waiting]) {
                rolling.push(move(el,[{transform:"translateX(630px)"},{transform:stopPosition}],
                    travel/2,"cubic-bezier(.25,.43,.58,1)"));
            }
        }
        await Promise.all(rolling);
    }
    async function board() {
        if (busy) return;
        if (count===names.length) {
            count=0;
            arrive();
            if (!reduced.matches) scene.animate?.([{opacity:.45},{opacity:1}],{duration:350});
            return;
        }
        busy=true;
        pickup.setAttribute("aria-disabled","true");
        try {
            scene.classList.add("boarding");
            pickup.querySelector("span").textContent="Boarding…";
            // Two short hops with a pause on the ground before the step.
            move(shadow,[
                {transform:"translateX(0)",opacity:1},
                {transform:"translateX(-43px)",opacity:.66,offset:.51},
                {transform:"translateX(-104px)",opacity:0}
            ],880,"ease-in-out");
            await move(cat,[
                {transform:"translate(0,0)",offset:.1},
                {transform:"translate(-24px,-12px) rotate(-7deg)",offset:.31},
                {transform:"translate(-45px,0) rotate(2deg)",offset:.48},
                {transform:"translate(-79px,-22px) rotate(-10deg) scale(.76)",opacity:1,offset:.76},
                {transform:"translate(-104px,-10px) scale(.5)",opacity:0}
            ],880,"ease-in-out");
            waiting.style.visibility="hidden";
            release();
            passengers[count].style.visibility="visible";
            stamp(count+1);
            byId("story").textContent=names[count]+" hopped on!";
            scene.classList.remove("boarding");
            const x=[206,260,316][count];
            move(passengers[count],[
                {transform:"translateY(30px)"},{transform:"translateY(-2px)",offset:.78},{transform:"translateY(0)"}
            ],380,"ease-out");
            await move(byId("thanks"),[
                {opacity:0,transform:"translate("+x+"px,124px) scale(.35)"},
                {opacity:1,transform:"translate("+x+"px,99px) scale(1)",offset:.42},
                {opacity:0,transform:"translate("+x+"px,68px) scale(.78)"}
            ],620,"ease-out");
            await drive();
            count++;
        } finally {
            release();
            scene.classList.remove("boarding","leaving");
            delete scene.dataset.arriving;
            arrive();
            busy=false;
            pickup.removeAttribute("aria-disabled");
        }
    }
    pickup.addEventListener("click",board);
    cat.addEventListener("click",()=>pickup.click());
    arrive();
    if (window.IntersectionObserver) {
        new IntersectionObserver(([entry])=>{
            offscreen=!entry.isIntersecting;
            syncMotion();
        }).observe(scene);
    }
    reduced.addEventListener?.("change",syncMotion);
    document.addEventListener("visibilitychange",syncMotion);
})();
