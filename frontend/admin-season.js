(() => {
    "use strict";
    const n = id => document.getElementById(id);
    const panel = n("seasonalThemePanel"), dash = n("dash");
    if (!panel) return;
    const endpoint = "/api/admin/seasonal-theme";
    const select = n("seasonalEvent"), status = n("seasonStatus");
    const master = n("seasonDisable"), form = n("seasonalForm");
    const fields = {seasonId:"id", seasonTitle:"title", seasonGreeting:"greeting",
        seasonDescription:"description", seasonSleepTitle:"sleep_title", seasonSleepMessage:"sleep_message"};
    const ist = v => v ? new Date(Date.parse(v)+330*60000).toISOString().slice(0,16) : "";
    let events = [], defaults = [], enabled = false, busy = false, loaded = false, dirty = false;
    const selected = () => events.find(e => e.id === select.value);
    const missing = () => defaults.filter(d => !events.some(e => e.id === d.id));

    function controls() {
        const locked = busy || !loaded;
        for (const item of panel.querySelectorAll("input,textarea,select,button")) item.disabled = locked;
        n("seasonReload").disabled = busy;
        n("seasonRemove").disabled = locked || !selected();
        n("seasonRestore").disabled = locked || !missing().length;
    }

    function edit() {
        const e = selected();
        for (const [id,key] of Object.entries(fields)) n(id).value = e?.[key] || "";
        n("seasonStart").value = ist(e?.start);
        n("seasonEnd").value = ist(e?.end);
        n("seasonColor").value = e?.color || "#176c61";
        n("seasonAccent").value = e?.accent || "#ffe2a1";
        n("seasonEffect").value = e?.effect || "confetti";
        dirty = false;
        controls();
    }

    function render(data, id) {
        if (!Array.isArray(data?.events) || typeof data.enabled !== "boolean" || !Array.isArray(data.defaults))
            throw Error("Theme controls need the updated backend. Reload the schedule after deployment.");
        ({events, defaults, enabled} = data);
        loaded = true;
        const now = Date.now();
        const active = events.find(e => e.enabled && Date.parse(e.start)<=now && now<Date.parse(e.end));
        n("seasonalState").textContent = !enabled ? "Disabled" : active ? "Active: "+active.title :
            events.some(e => e.enabled && Date.parse(e.start)>now) ? "Scheduled" : "No active event";
        master.setAttribute("aria-checked",String(enabled));
        master.textContent = enabled ? "All themes · On" : "All themes · Off";
        const list = n("seasonList");
        list.replaceChildren();
        if (!events.length) list.textContent = "No saved events. Restore defaults or create a new event.";
        select.replaceChildren(new Option("New event",""));
        for (const e of events) {
            select.add(new Option(e.title+" · "+e.id+(e.enabled ? "" : " (off)"),e.id));
            const row = document.createElement("div"), label = document.createElement("span");
            const dates = document.createElement("small"), toggle = document.createElement("button");
            row.className = "season-entry";
            label.textContent = e.title;
            dates.textContent = ist(e.start).replace("T"," ")+" – "+ist(e.end).replace("T"," ")+" IST";
            label.append(dates);
            toggle.type = "button";
            toggle.setAttribute("role","switch");
            toggle.setAttribute("aria-label",e.title);
            toggle.setAttribute("aria-checked",String(e.enabled));
            toggle.textContent = e.enabled ? "On" : "Off";
            toggle.onclick = () => {
                if (canDiscard()) save(events.map(x => x.id===e.id ? {...x, enabled:!x.enabled} : x), enabled, e.id);
            };
            row.append(label,toggle);
            list.append(row);
        }
        select.value = events.some(e => e.id===id) ? id : (active || events[0])?.id || "";
        edit();
    }

    function canDiscard() {
        return !dirty || confirm("Discard unsaved edits?");
    }

    async function load() {
        if (busy || dash.hidden || !canDiscard()) return;
        busy = true;
        controls();
        status.textContent = "Loading schedule…";
        try {
            render(await request(endpoint),select.value);
            status.textContent = "Schedule loaded.";
        } catch (error) {
            loaded = false;
            status.textContent = error.message;
        } finally {
            busy = false;
            controls();
        }
    }

    async function save(next, globalEnabled, id) {
        if (!loaded || busy) return;
        busy = true;
        controls();
        status.textContent = "Saving…";
        try {
            const response = await fetch(API+endpoint, {method:"POST",
                headers:{...auth(),"Content-Type":"application/json"},
                body:JSON.stringify({enabled:globalEnabled,events:next})});
            const data = await response.json();
            if (!response.ok) throw Error(typeof data.detail==="string" ? data.detail : "Save failed (HTTP "+response.status+")");
            render(data,id);
            status.textContent = enabled ? "Saved. Connected clients refresh automatically." :
                "Saved. All themes are paused. Your schedule is kept.";
        } catch (error) {
            status.textContent = error.message;
        } finally {
            busy = false;
            controls();
        }
    }

    form.oninput = () => {dirty = true;};
    let previous = "";
    select.onfocus = () => {previous = select.value;};
    select.onchange = () => {
        if (!canDiscard()) {select.value = previous; return;}
        previous = select.value;
        edit();
    };
    form.onsubmit = event => {
        event.preventDefault();
        const item = {enabled:selected()?.enabled ?? true};
        for (const [id,key] of Object.entries(fields)) item[key] = n(id).value.trim();
        Object.assign(item,{start:n("seasonStart").value+":00+05:30",end:n("seasonEnd").value+":00+05:30",
            color:n("seasonColor").value,accent:n("seasonAccent").value,effect:n("seasonEffect").value});
        const rest = events.filter(e => e.id!==select.value);
        if (rest.some(e => e.id===item.id)) {status.textContent = "Event ID already exists."; return;}
        save([...rest,item],enabled,item.id);
    };
    n("seasonReload").onclick = load;
    master.onclick = () => {if (canDiscard()) save(events,!enabled,select.value);};
    n("seasonRemove").onclick = () => {
        if (selected() && confirm("Permanently delete "+selected().title+" from the schedule?"))
            save(events.filter(e => e.id!==select.value),enabled);
    };
    n("seasonRestore").onclick = () => {
        const additions = missing().map(e => ({...e,enabled:!enabled}));
        if (additions.length && canDiscard() && confirm("Restore missing default themes without changing existing events? Restored themes will stay paused."))
            save([...events,...additions],enabled,additions[0].id);
    };
    controls();
    new MutationObserver(() => {
        if (dash.hidden) {loaded = false; dirty = false; controls();}
        else if (!loaded) load();
    }).observe(dash,{attributes:true,attributeFilter:["hidden"]});
    if (!dash.hidden) load();
})();
