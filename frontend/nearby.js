(() => {
  const results = document.querySelector('#nearby-results');
  if (!results) return;
  const idle = results.querySelector('.finder-idle');
  idle.querySelector('[data-search]').onclick = () => {
    const input = document.getElementById('placeSearch');
    input.focus({preventScroll:true});
    input.scrollIntoView({block:'center'});
  };
  idle.querySelector('[data-locate]').onclick = () => document.getElementById('finderLocationBtn').click();

  // Keep the snow separate from live GPS data. Reuse a shelf when a card is replaced.
  const shelves = new Map();
  const list = document.getElementById('busList');
  const colors = ['#ce463c','#167a67','#be7232','#714d81'];
  let drag, timer;
  const clamp = (v,a,b) => Math.max(a,Math.min(v,b));
  function draw(s) {
    const w = s.el.clientWidth;
    if (!w || !s.visible) return;
    const c = s.canvas, ctx = c.getContext('2d');
    if (c.width !== w*2) c.width = w*2;
    ctx.setTransform(2,0,0,2,0,0);
    ctx.clearRect(0,0,w,39);
    ctx.beginPath();
    ctx.moveTo(0,40);
    s.depth.forEach((d,i) => ctx.lineTo(i*w/100,39-d));
    ctx.lineTo(w,40);
    const ice = ctx.createLinearGradient(0,25,0,39);
    ice.addColorStop(0,'white'); ice.addColorStop(1,'#bbdce7');
    ctx.fillStyle=ice;ctx.fill();ctx.strokeStyle='#89b3c6';ctx.stroke();
    function dot(x,y,r,color) {
      ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);
      ctx.fillStyle=color;ctx.fill();
    }
    function ball(x,y,r) {
      dot(x,y,r,'#81adbe');dot(x,y-.5,r-.7,'#daf0f6');dot(x-1,y-1,r*.78,'white');
    }
    for (const b of s.items) {
      const x = clamp(b.x*w,12,w-12);
      if (b.count===1) ball(x,37-b.r,b.r);
      else {
        ball(x,29,9);
        ball(x,18,7);
        if (b.count===3) {
          ball(x,8.5,5.5);
          dot(x-2,8,1,'#193447');dot(x+2,8,1,'#193447');
          dot(x,10,1.25,'#e77821');
          dot(x,18,1,'#193447');dot(x,22,1,'#193447');
          ctx.fillStyle=colors[b.color];ctx.fillRect(x-6,12,12,2);
          ctx.fillRect(x-7,4,14,2);ctx.fillRect(x-4,0,8,5);
        }
      }
    }
    s.hint.hidden = !!s.items.length || !!drag;
  }
  const resize = new ResizeObserver(entries => {
    for (const e of entries) draw(e.target.shelf);
  });
  const visible = new IntersectionObserver(entries => {
    for (const e of entries) {
      const s=e.target.shelf;
      s.visible=e.isIntersecting;
      draw(s);
    }
  });
  function shelf() {
    const el=document.createElement('div');
    el.className='snow-shelf';
    el.innerHTML='<canvas height="78" aria-hidden="true"></canvas><span class="snow-hint">Roll snow · Stack 3 balls for a snowman</span>';
    el.title='Roll snow, drop balls together, then tap the hat to change colour';
    const s={el,canvas:el.firstChild,hint:el.lastChild,items:[],visible:false,
      depth:Array.from({length:101},(_,i)=>7+2*Math.sin(i*.35))};
    el.shelf=s;
    resize.observe(el);visible.observe(el);
    el.addEventListener('click',e=>e.stopPropagation());
    el.onpointerdown=e=>{
      if (drag || e.button!==0 || !e.isPrimary) return;
      e.stopPropagation();e.preventDefault();
      const rect=el.getBoundingClientRect(), x=e.clientX-rect.left;
      const item=s.items.find(b=>Math.abs(b.x*rect.width-x)<15);
      if (!item && s.items.length>=10) return;
      const b=item || {x:x/rect.width,r:3,count:1,color:0};
      if (!item) s.items.push(b);
      drag={s,b,id:e.pointerId,x:e.clientX,y:e.clientY,last:x,fresh:!item,moved:false};
      results.setPointerCapture(e.pointerId);
      draw(s);
    };
    return s;
  }
  results.addEventListener('pointermove',e=>{
    if (!drag || drag.id!==e.pointerId) return;
    const {s,b}=drag;
    if (Math.hypot(e.clientX-drag.x,e.clientY-drag.y)>4) drag.moved=true;
    if (!drag.moved) return;
    const rect=s.el.getBoundingClientRect();
    const x=clamp(e.clientX-rect.left,0,rect.width);
    if (b.count===1 && b.r<11) {
      let mass=b.r*b.r;
      const lo=Math.floor(Math.min(x,drag.last)*100/rect.width);
      const hi=Math.ceil(Math.max(x,drag.last)*100/rect.width);
      for(let i=Math.max(0,lo-1);i<=Math.min(100,hi+1) && mass<121;i++){
        mass+=s.depth[i]*.7;s.depth[i]=0;
      }
      b.r=Math.min(11,Math.sqrt(mass));
    }
    drag.last=x;
    b.x=x/rect.width;
    draw(s);
    if (e.clientY<rect.top || e.clientY>rect.bottom) {
      const target=document.elementFromPoint(e.clientX,e.clientY)?.closest('.bus-card,.finder-idle')?.querySelector('.snow-shelf')?.shelf;
      if (target && target!==s && target.items.length<10) {
        s.items.splice(s.items.indexOf(b),1);
        target.items.push(b);drag.s=target;
        const box=target.el.getBoundingClientRect();
        drag.last=clamp(e.clientX-box.left,0,box.width);
        b.x=drag.last/box.width;
        draw(s);draw(target);
      }
    }
  });
  function finish(e) {
    if (!drag || drag.id!==e.pointerId) return;
    const {s,b,fresh,moved}=drag;
    drag=null;
    if (fresh && (!moved || b.r<4)) s.items.splice(s.items.indexOf(b),1);
    else if (e.type==='pointerup') {
      if (!moved && b.count===3) b.color=(b.color+1)%colors.length;
      const other=s.items.find(o=>o!==b && o.count+b.count<=3 && Math.abs(o.x-b.x)*s.el.clientWidth<21);
      if (moved && other) {
        other.count+=b.count;
        s.items.splice(s.items.indexOf(b),1);
      }
    }
    draw(s);
  }
  for (const type of ['pointerup','pointercancel','lostpointercapture']) results.addEventListener(type,finish);
  function replenish() {
    if (document.hidden) return;
    for (const s of shelves.values()) {
      if (!s.visible || s===drag?.s) continue;
      let changed=false;
      s.depth.forEach((v,i)=>{
        const limit=10+2*Math.sin(i*.35)+Math.sin(i*.14);
        if (v<limit) {s.depth[i]=Math.min(limit,v+.55);changed=true;}
      });
      if (changed) draw(s);
    }
  }
  function sync() {
    const on=document.documentElement.classList.contains('christmas-frost');
    const cards=on?[idle,...list.querySelectorAll('.bus-card')]:[];
    const keep=new Set();
    for (const card of cards) {
      const key=card.id||'idle';
      keep.add(key);
      const s=shelves.get(key)||shelf();
      shelves.set(key,s);
      if (s.el.parentNode!==card) card.prepend(s.el);
    }
    for (const [key,s] of shelves) if (!keep.has(key)) {
      if (drag?.s===s) drag=null;
      resize.unobserve(s.el);visible.unobserve(s.el);s.el.remove();shelves.delete(key);
    }
    if (on && !timer) timer=setInterval(replenish,550);
    if (!on && timer) {clearInterval(timer);timer=null;}
  }
  const watch=new MutationObserver(sync);
  watch.observe(document.documentElement,{attributes:true,attributeFilter:['class']});
  watch.observe(list,{childList:true});
  sync();
})();
