(function(){
    var key="noidaBusTheme";
    var saved=null;try{saved=localStorage.getItem(key);}catch(_){}
    var dark=saved==="dark";

    function apply(){
        document.body.classList.toggle("dark",dark);
        document.body.classList.add("page-ready");
        var icon=document.getElementById("themeIcon");
        var text=document.getElementById("themeText");
        if(icon)icon.textContent=dark?"☀":"☾";
        if(text)text.textContent=dark?"Light":"Dark";
    }

    function init(){
        apply();
        var button=document.getElementById("themeToggle");
        if(button){
            button.setAttribute("aria-pressed",String(dark));
            button.onclick=function(){
                dark=!dark;
                try{localStorage.setItem(key,dark?"dark":"light");}catch(_){}
                document.body.classList.add("theme-changing");
                apply();
                button.setAttribute("aria-pressed",String(dark));
                clearTimeout(button.themeTimer);button.themeTimer=setTimeout(()=>document.body.classList.remove("theme-changing"),180);
            };
        }

        var tracker=document.getElementById("scrollTrackerBtn");
        if(tracker){
            tracker.onclick=function(){
                var section=document.querySelector(".tracker-section");
                if(section)section.scrollIntoView({behavior:matchMedia("(prefers-reduced-motion: reduce)").matches?"auto":"smooth",block:"start"});
            };
        }
    }

    if(document.readyState==="loading"){
        document.addEventListener("DOMContentLoaded",init);
    }else{
        init();
    }
})();
