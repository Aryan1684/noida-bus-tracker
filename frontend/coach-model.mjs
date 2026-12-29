// Orthographic projection of one electric coach, in metres. Both map engines use the same artwork.
// Small markers share a bounded raster cache. Street-level buses keep the full
// projection and wheel detail without adding hundreds of SVG nodes per frame.
const cache = new Map();
const palettes = {
    moving: ["#059b78","#006856","#c6ff79"],
    stationary: ["#d89827","#916216","#fff2ac"],
    stale: ["#91a09b","#61736e","#d6e0da"]
};
function paint(ctx,heading,tilt,size,state,arrow,double) {
    const [body,skirt,accent] = palettes[state];
    ctx.setTransform(size/128,0,0,size/128,0,0);
    ctx.clearRect(0,0,128,128);
    const rad = Math.PI / 180, c = Math.cos(heading * rad), s = Math.sin(heading * rad);
    const up = Math.cos(tilt * rad), depth = Math.sin(tilt * rad);
    function polygon(points, fill) {
        ctx.fillStyle = fill;
        ctx.beginPath();
        for (const [x,y,z] of points) {
            const u = x*c-y*s, v = x*s+y*c;
            ctx.lineTo(64+u*8.3,68+(v*up-z*depth)*8.3);
        }
        ctx.closePath();
        ctx.fill();
    }
    function side(x,y1,y2,z1,z2,color) {
        polygon([[x,y1,z1],[x,y2,z1],[x,y2,z2],[x,y1,z2]],color);
    }
    function end(y,x1,x2,z1,z2,color) {
        polygon([[x1,y,z1],[x2,y,z1],[x2,y,z2],[x1,y,z2]],color);
    }
    function top(z,x1,x2,y1,y2,color) {
        polygon([[x1,y1,z],[x2,y1,z],[x2,y2,z],[x1,y2,z]],color);
    }
    function rim(x,y,r,color) {
        polygon(Array.from({length:32},(_,i)=>[x,y+r*Math.cos(i*Math.PI/16),.72+r*Math.sin(i*Math.PI/16)]),color);
    }
    function wheel(x,y) {
        const outer=x*1.04, inner=x*.71;
        if (size <= 128) {
            // Wheel treads project to less than one pixel at city scale.
            ctx.fillStyle="#16252c";
            ctx.beginPath();
            ctx.ellipse(64+(outer*c-y*s)*8.3,68+((outer*s+y*c)*up-.72*depth)*8.3,
                2.2+3.8*Math.abs(s),5.5,0,0,Math.PI*2);
            ctx.fill();
            return;
        }
        for(let i=0;i<24;i++) {
            const a=i*Math.PI/12,b=(i+1)*Math.PI/12;
            polygon([[inner,y+.72*Math.cos(a),.72+.72*Math.sin(a)],[outer,y+.72*Math.cos(a),.72+.72*Math.sin(a)],
                [outer,y+.72*Math.cos(b),.72+.72*Math.sin(b)],[inner,y+.72*Math.cos(b),.72+.72*Math.sin(b)]],"#172229");
        }
        rim(outer,y,.72,"#142027");rim(outer,y,.45,"#657781");rim(outer,y,.33,"#d2dedf");rim(outer,y,.14,"#45565b");
    }
    const x = (s>=0?1:-1)*1.42, y = (c>=0?1:-1)*5.9;
    top(.02,-1.48,1.6,-5.65,6.02,"#37544744");
    for(const axle of [-3.65,3.55]) wheel(-x,axle);
    side(x,-5.9,5.9,.69,3.18,body);
    side(x,-5.85,5.85,1.24,1.38,accent);
    side(x,-5.65,5.65,1.66,2.98,"#1c3441");
    for(let j=0;j<7;j++){
        const a=-5.52+j*1.57;
        side(x,a,a+1.46,1.79,2.87,j%2?"#385c69":"#4c707a");
        side(x,a,a+1.46,2.72,2.83,"#77969b");
    }
    end(y,-1.42,1.42,.69,3.18,skirt);
    end(y,-1.28,1.28,1.48,2.95,"#1d3541");
    end(y,-1.2,1.2,2.2,2.72,"#62818b");
    for(const sign of [-1,1])end(y,sign*.84,sign*1.26,1,1.2,y<0?"#fff3bc":"#fa654d");
    const roof = double ? 4.65 : 3.2;
    if (double) {
        side(x,-5.9,5.9,3.16,roof,body);
        side(x,-5.9,5.9,3.08,3.25,accent);
        side(x,-5.65,5.65,3.34,4.5,"#182d43");
        for (let i=0; i<7; i++) {
            const a = -5.52 + i*1.57;
            side(x,a,a+1.46,3.46,4.39,"#50718b");
        }
        end(y,-1.42,1.42,3.16,roof,skirt);
        end(y,-1.26,1.26,3.34,4.48,"#20374b");
        end(y,-1.16,1.16,3.9,4.32,"#60849a");
    }
    top(roof,-1.42,1.42,-5.9,5.9,double ? "#cfc3ff" : "#dbe5db");
    top(roof+.03,-1.02,1.02,1.8,5.2,"#aab9b8");
    for(let j=0;j<9;j++)top(roof+.05,-.84,.84,2+j*.34,2.12+j*.34,"#798c8c");
    // Paint the arrow in the roof plane with its tip towards the windscreen (negative y).
    if (arrow) {
        polygon([[0,-5.1,roof+.01],[1.30,-1.45,roof+.01],[.65,-1.76,roof+.01],[.65,1.22,roof+.01],
            [-.65,1.22,roof+.01],[-.65,-1.76,roof+.01],[-1.30,-1.45,roof+.01]],"#103f43");
        polygon([[0,-4.48,roof+.01],[.91,-2.05,roof+.01],[.40,-2.30,roof+.01],[.40,.88,roof+.01],
            [-.40,.88,roof+.01],[-.40,-2.30,roof+.01],[-.91,-2.05,roof+.01]],"#ffffff");
    }
    // Draw the outboard sidewall last, clear of the skirt, with the tread below the chassis.
    for(const axle of [-3.65,3.55])wheel(x,axle);
}

export function drawCoach(el, heading, tilt, zoom) {
    const angle = ((Math.round(heading/5)*5)%360+360)%360;
    const pitch = Math.round(Math.min(75,Math.max(20,tilt))/5)*5;
    const classes = el.parentElement.classList;
    const state = classes.contains("stale") ? "stale" : classes.contains("stationary") ? "stationary" : "moving";
    const arrow = classes.contains("has-direction");
    const size = zoom >= 19 ? 384 : zoom >= 17 ? 192 : 96;
    const double = classes.contains("double-decker");
    const key = [angle,pitch,state,+arrow,size].join("/") + (double ? "/dd" : "");
    if (el.dataset.frame === key) return;
    const ctx = el.getContext("2d");
    if (!ctx) return;
    if (el.width !== size) el.width = el.height = size;
    if (size > 128) {
        paint(ctx,angle,pitch,size,state,arrow,double);
    } else {
        let sprite = cache.get(key);
        if (!sprite) {
            sprite = document.createElement("canvas");
            sprite.width = sprite.height = size;
            paint(sprite.getContext("2d"),angle,pitch,size,state,arrow,double);
            if (cache.size >= 192) cache.delete(cache.keys().next().value);
            cache.set(key,sprite);
        }
        ctx.clearRect(0,0,size,size);
        ctx.drawImage(sprite,0,0);
    }
    el.dataset.frame = key;
}
