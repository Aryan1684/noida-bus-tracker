/* Local dependency-free charts; exact values also available in tables. */
(function(root){
    "use strict";
    const number = v => v == null || v === "" || !Number.isFinite(Number(v)) ? null : Math.max(0, Number(v));
    function rate(hits, misses) {
        const h=number(hits),m=number(misses);
        return h===null||m===null||h+m===0?null:100*h/(h+m);
    }
    const total = row => (number(row?.accepted)||0)+(number(row?.rejected)||0);
    function chart(box, rows, keys, options={}) {
        box.replaceChildren();
        if (!rows.length) { box.textContent="No recorded data.";return; }
        const values=rows.flatMap(row=>keys.map(key=>number(row[key.key]))).filter(v=>v!==null);
        const max=options.max||Math.max(1,...values);
        const scroller=document.createElement("div");
        scroller.className="metric-chart-scroll";
        scroller.tabIndex=0; scroller.setAttribute("role","region");
        scroller.setAttribute("aria-label",options.label||"Scrollable bar chart");
        const inner=document.createElement("div");inner.className="metric-chart";
        inner.style.setProperty("--columns",String(rows.length));
        for(const row of rows){
            const col=document.createElement("div");col.className="metric-column";
            const bars=document.createElement("div");bars.className="metric-bars";
            for(const key of keys){
                const v=number(row[key.key]);const bar=document.createElement("div");
                bar.className="metric-bar "+key.css;
                bar.style.height=v===null?"0":Math.max(0,Math.min(100,100*v/max))+"%";
                if(v===null)bar.classList.add("missing");
                const value=v===null?"No recorded value":options.max===100?v.toFixed(1)+"%":v.toLocaleString("en-IN");
                bar.title=row.label+" · "+key.label+": "+value;
                bar.setAttribute("aria-label",bar.title);
                bars.appendChild(bar);
            }
            const label=document.createElement("span");label.textContent=row.label;label.title=row.label;
            col.append(bars,label);inner.appendChild(col);
        }
        const axis=document.createElement("p");axis.className="metric-axis";axis.textContent="Scale: 0–"+max.toLocaleString("en-IN")+(options.max===100?"%":"")+" · scroll to explore";
        scroller.appendChild(inner);box.append(axis,scroller);
    }
    root.NoidaAdminCharts=Object.freeze({number,rate,total,chart});
})(globalThis);
