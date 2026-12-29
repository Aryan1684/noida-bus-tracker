import { coachSprite } from "./coach-model.mjs?v=4";

// One screen-space surface for both renderers. Bus buttons are canvas fallback
// content for keyboard / accessibility APIs. The map retains native gestures.
export function fleetCanvas(map, gl, scaleAt) {
    const root = map.getContainer();
    const canvas = document.createElement("canvas");
    canvas.className = "fleet-surface";
    const ctx = canvas.getContext("2d");
    const pins = new Set();
    const hits = [];
    let width, height, frame = 0, disposed = false;
    const ratio = Math.min(devicePixelRatio || 1, 1.5);
    // Leaflet translates its map pane during a drag. Keep a small overscan
    // around the viewport so short gestures need no canvas repaint at all.
    const margin = gl ? 0 : 80;
    let anchor, lastCenter, lastZoom, animatingZoom = false;
    if (gl) root.append(canvas);
    else {
        canvas.classList.add("leaflet-zoom-animated");
        map.getPane("mapPane").append(canvas);
    }

    function resize() {
        width = root.clientWidth+2*margin;
        height = root.clientHeight+2*margin;
        canvas.style.width=width+"px";
        canvas.style.height=height+"px";
        canvas.width = Math.round(width * ratio);
        canvas.height = Math.round(height * ratio);
        ctx.setTransform(ratio,0,0,ratio,0,0);
        requestDraw();
    }
    function requestDraw() {
        if (!frame && !disposed) frame = requestAnimationFrame(draw);
    }
    function circle(x,y,r,fill,stroke,weight) {
        ctx.beginPath();
        ctx.arc(x,y,r,0,2*Math.PI);
        ctx.fillStyle = fill;
        ctx.fill();
        ctx.strokeStyle = stroke;
        ctx.lineWidth = weight;
        ctx.stroke();
    }
    function draw(now) {
        frame = 0;
        if (disposed || animatingZoom || !width || !height) return;
        const zoom = map.getZoom();
        const level = zoom + (gl ? 1 : 0);
        const pitch = gl ? map.getPitch() : root.classList.contains("model-view") ? 70 : 0;
        const tilt = Math.max(pitch,45 + Math.min(18,Math.max(0,level-13)*3));
        const bearing = gl ? map.getBearing() : 0;
        const size = 64 * scaleAt(zoom,gl ? 512 : 256,map.getCenter().lat);
        let origin;
        if (!gl) {
            anchor = map.containerPointToLayerPoint([-margin,-margin]);
            lastCenter = map.getCenter();
            lastZoom = zoom;
            origin = map.project(lastCenter,zoom);
            L.DomUtil.setPosition(canvas,anchor);
        }
        const pad = size/2;
        ctx.clearRect(0,0,width,height);
        hits.length = 0;
        let selected;
        for (const pin of pins) {
            if (pin.el.hidden) continue;
            const pos = gl ? map.project(pin.point) : map.project([pin.point[1],pin.point[0]],zoom);
            const x = gl ? pos.x : pos.x-origin.x+width/2;
            const y = gl ? pos.y : pos.y-origin.y+height/2;
            if (x < -pad || y < -pad || x > width+pad || y > height+pad) continue;
            pin.x=x;
            pin.y=y;
            if (pin.bus) {
                if (pin.el.classList.contains("selected")) selected = pin;
                else hits.push(pin);
            } else {
                circle(x,y,pin.user ? 7 : level < 13.5 ? 3 : 5,
                    pin.user ? "#1973ce" : "#fff",pin.user ? "#fff" : "#306d62",2);
                if (!pin.user) hits.push(pin);
            }
        }
        if (selected) hits.push(selected);
        for (const pin of hits) {
            const {x,y,el} = pin;
            if (pin.bus) {
                if (pin === selected) circle(x,y,24,"#15ac7d33","#139477",2);
                const sprite = coachSprite(el.classList,pin.heading-bearing,tilt,level);
                ctx.globalAlpha = el.classList.contains("stale") ? .64 : 1;
                if (pin.fadeStart != null) {
                    const t = Math.max(0,(now-pin.fadeStart)/320);
                    if (t < 1) {
                        ctx.globalAlpha *= t;
                        requestDraw();
                    } else pin.fadeStart = null;
                }
                ctx.drawImage(sprite,x-pad,y-pad,size,size);
                if (pin.double) {
                    const top = pin === selected ? y+22 : y-24;
                    ctx.fillStyle = "#5731ab";
                    ctx.fillRect(x-11,top,22,14);
                    ctx.fillStyle = "white";
                    ctx.font = "bold 10px system-ui";
                    ctx.textAlign = "center";
                    ctx.fillText("DD",x,top+11);
                }
                ctx.globalAlpha = 1;
            }
            if (document.activeElement === el) circle(x,y,21,"transparent","#0783b1",3);
        }
    }
    // Hit-test the positions actually painted, not newer GPS coordinates.
    let down;
    const start = event => { down = event.isPrimary ? [event.clientX,event.clientY] : null; };
    function click(event) {
        if (!down || event.target.closest("a,button,.leaflet-control,.maplibregl-ctrl")) return;
        const [sx,sy] = down;
        down = null;
        if (Math.hypot(sx-event.clientX,sy-event.clientY)>8) return;
        const box = canvas.getBoundingClientRect();
        const x = (event.clientX-box.left)*width/box.width;
        const y = (event.clientY-box.top)*height/box.height;
        let best, distance = Infinity;
        for (const pin of hits) {
            if (pin.el.hidden || !pins.has(pin)) continue;
            const d = Math.hypot(pin.x-x,pin.y-y);
            if (d <= (pin.bus ? 22 : 12) && d <= distance) {
                best=pin;
                distance=d;
            }
        }
        if (best) {
            event.stopPropagation();
            best.el.click();
        }
    }
    root.addEventListener("pointerdown",start,true);
    root.addEventListener("click",click,true);
    canvas.addEventListener("focusin",requestDraw);
    canvas.addEventListener("focusout",requestDraw);
    map.on("resize",resize);
    if (gl) map.on("move",requestDraw);
    else {
        map.on("move", () => {
            if (!anchor || lastZoom !== map.getZoom()) return requestDraw();
            const delta = map.containerPointToLayerPoint([-margin,-margin]).subtract(anchor);
            if (Math.max(Math.abs(delta.x),Math.abs(delta.y)) > margin*.75) requestDraw();
        });
        map.on("moveend coachpitch",requestDraw);
        map.on("zoomend", () => {
            animatingZoom = false;
            requestDraw();
        });
        map.on("zoomanim", ({center,zoom}) => {
            if (!anchor) return;
            animatingZoom=true;
            const scale = map.getZoomScale(zoom,lastZoom);
            const shift = map.project(lastCenter,zoom).subtract(map.project(center,zoom));
            const topLeft = map.containerPointToLayerPoint(map.getSize().divideBy(2))
                .add(shift).subtract([width*scale/2,height*scale/2]);
            L.DomUtil.setTransform(canvas,topLeft,scale);
        });
    }
    map.on(gl?"remove":"unload",()=>{
        disposed=true;
        cancelAnimationFrame(frame);
        root.removeEventListener("pointerdown",start,true);
        root.removeEventListener("click",click,true);
        canvas.remove();
        pins.clear();
        hits.length=0;
    });
    resize();
    return (el,point,heading) => {
        const pin = {el,point,heading,bus:el.classList.contains("vehicle"),
            double:el.classList.contains("double-decker"),user:el.classList.contains("user-pin")};
        canvas.append(el);
        pins.add(pin);
        requestDraw();
        return {
            redraw:requestDraw,
            fadeIn() { pin.fadeStart=performance.now(); requestDraw(); },
            move(next,angle) {
                pin.point=next;
                pin.heading=angle;
                requestDraw();
            },
            remove() { pins.delete(pin); el.remove(); requestDraw(); }
        };
    };
}
