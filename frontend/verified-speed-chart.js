/* Server-clock-based, real GPS history only. No predictions or refresh timestamps. */
(function(){
  const NS="http://www.w3.org/2000/svg";
  const number=v=>v==null||v===""?NaN:Number(v);
  const epoch=v=>{const n=number(v);return Number.isFinite(n)&&n>0?(n<1e12?n*1000:n):NaN;};
  function getSamples(bus,history,now=Date.now()){
    const anchor=epoch(bus.history_server_time);
    const end=Number.isFinite(anchor)?anchor:now;
    const points=new Map();
    function add(p){
      const t=epoch(p.time),v=number(p.speed);
      if(Number.isFinite(t)&&Number.isFinite(v)&&v>=0&&v<=120&&t>=end-1800000&&t<=end+120000)points.set(t,v);
    }
    for(const p of [...(history||[]),...(Array.isArray(bus.speed_history)?bus.speed_history:[])])if(p)add(p);
    if(bus.speed_valid===true&&bus.vehicle_status!=="no_signal")add({time:bus.gps_fix_time,speed:bus.speed});
    return {end,points:[...points].sort((a,b)=>a[0]-b[0])};
  }
  function el(tag,cls,txt){const n=document.createElement(tag);if(cls)n.className=cls;if(txt!=null)n.textContent=txt;return n;}
  function svg(tag,attrs){const n=document.createElementNS(NS,tag);for(const [k,v] of Object.entries(attrs))n.setAttribute(k,String(v));return n;}
  function mount(node,bus,history=[],after){
    if(!node||!bus)return;
    const {end,points}=getSamples(bus,history), count=points.length;
    const card=el("section","selected-speed-chart-card");
    card.setAttribute("aria-label","Real GPS speed readings, last 30 minutes");
    const head=el("div","selected-speed-chart-head"), title=el("div");
    title.append(el("span","selected-speed-chart-eyebrow","SPEED · LAST 30 MIN"));
    const current=number(bus.speed);
    const validCurrent=bus.speed_valid!==false&&bus.vehicle_status!=="no_signal"&&Number.isFinite(current)&&current>=0&&current<=120;
    const speeds=points.map(p=>p[1]);
    const summary=count>=2?"Avg "+Math.round(speeds.reduce((a,b)=>a+b,0)/count)+" · Peak "+Math.round(Math.max(...speeds))+" km/h":validCurrent?"Current "+Math.round(current)+" km/h":count?"Last fix "+Math.round(speeds[0])+" km/h":"Speed unavailable";
    title.append(el("strong","selected-speed-chart-summary",summary));head.append(title,el("span","selected-speed-chart-badge",count+" "+(count===1?"fix":"fixes")));card.append(head);
    if(count===0)card.append(el("div","selected-speed-chart-empty","No timestamped GPS speed readings in the last 30 minutes. Current speed is shown separately when available."));
    else {
      const graph=svg("svg",{viewBox:"0 0 280 104",width:"100%",height:"104",role:"img","aria-label":count+" genuine GPS fixes"});
      const max=Math.max(40,Math.ceil(Math.max(...speeds)/10)*10),x=t=>20+Math.min(1,Math.max(0,(t-end+1800000)/1800000))*252,y=v=>8+70*(1-v/max);
      for(let i=0;i<=4;i++){const v=max*i/4,yy=y(v);graph.append(svg("line",{x1:20,y1:yy,x2:272,y2:yy,stroke:"currentColor","stroke-opacity":.13}));const label=svg("text",{x:1,y:yy+3,"font-size":8,fill:"currentColor"});label.textContent=Math.round(v);graph.append(label);}
      for(let i=0;i<count;i++){const [t,v]=points[i];if(i&&t-points[i-1][0]<=180000)graph.append(svg("line",{x1:x(points[i-1][0]),y1:y(points[i-1][1]),x2:x(t),y2:y(v),stroke:"var(--accent,#16866d)","stroke-width":2.2,"stroke-linecap":"round"}));const dot=svg("circle",{cx:x(t),cy:y(v),r:2.7,fill:"var(--accent,#16866d)"});const tooltip=svg("title",{});tooltip.textContent=new Date(t).toLocaleTimeString("en-IN",{hour:"2-digit",minute:"2-digit",second:"2-digit",timeZone:"Asia/Kolkata"})+" · "+v+" km/h";dot.append(tooltip);graph.append(dot);}
      for(const [fraction,label] of [[0,"30 min ago"],[.5,"15 min"],[1,"Now"]]){const n=svg("text",{x:20+252*fraction,y:96,"text-anchor":fraction===0?"start":fraction===1?"end":"middle","font-size":9,fill:"currentColor"});n.textContent=label;graph.append(n);}
      card.append(graph);if(count===1)card.append(el("div","selected-speed-chart-empty","One genuine GPS fix. A trend needs at least two distinct readings."));
    }
    node.replaceChildren(card);if(after)requestAnimationFrame(after);
  }
  window.NoidaBusSpeedChart={mount,unmount:node=>node.replaceChildren(),getSamples};
})();
