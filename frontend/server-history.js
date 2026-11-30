(function () {
    const memory = Object.create(null);
    function mergeServerHistory(items) {
        const now = Date.now();
        for (const bus of items || []) {
            if (!bus || !bus.bus_id) continue;
            const id = String(bus.bus_id);
            const anchor = Number.isFinite(Number(bus.history_server_time)) && Number(bus.history_server_time)>0 ? Number(bus.history_server_time)*1000 : now;
            const cutoff = anchor - 45 * 60000;
            const byTime = new Map();
            // Only genuine server history; older browser refresh samples are untrusted.
            for (const point of [...(memory[id] || []), ...(bus.speed_history || [])]) {
                const time = typeof point.time === "number" ? (point.time < 1e12 ? point.time * 1000 : point.time) : Date.parse(point.time);
                if (point.speed == null || point.latitude == null || point.longitude == null) continue;
                const speed = Number(point.speed), latitude = Number(point.latitude), longitude = Number(point.longitude);
                if (!Number.isFinite(time) || time < cutoff || time > anchor + 120000 || !Number.isFinite(speed) || speed < 0 || speed > 120 || !Number.isFinite(latitude) || !Number.isFinite(longitude) || Math.abs(latitude)>90 || Math.abs(longitude)>180) continue;
                byTime.set(time, {time, speed, latitude, longitude});
            }
            memory[id] = [...byTime.values()].sort((a,b)=>a.time-b.time);
        }
        for (const id of Object.keys(memory)) {
            const latest = (items || []).find(b=>String(b.bus_id)===id);
            const anchor = Number(latest?.history_server_time)>0 ? Number(latest.history_server_time)*1000 : now;
            memory[id] = memory[id].filter(p=>p.time>=anchor-45*60000);
            if (!memory[id].length) delete memory[id];
        }
        try { localStorage.setItem("noidaBusFeatureHistory", JSON.stringify(memory)); } catch (_) {}
    }
    window.noidaMergeServerHistory = mergeServerHistory;
    window.noidaGetServerHistory = id => (memory[String(id)] || []).slice();
})();
