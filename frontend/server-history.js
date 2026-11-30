(function () {
    function mergeServerHistory(items) {
        var data = {};
        var cutoff = Date.now() - 30 * 60 * 1000;

        try {
            data = JSON.parse(localStorage.getItem("noidaBusFeatureHistory") || "{}");
        } catch (_) {}

        (items || []).forEach(function (bus) {
            if (!bus || !bus.bus_id) return;
            var speedHistory = Array.isArray(bus.speed_history) ? bus.speed_history : [];
            var predHistory = Array.isArray(bus.prediction_history) ? bus.prediction_history : [];
            var existing = Array.isArray(data[bus.bus_id]) ? data[bus.bus_id] : [];
            var combined = existing.concat(predHistory, speedHistory);
            if (!combined.length) return;

            var bySecond = {};
            combined.forEach(function (point) {
                if (!point) return;
                var rawTime = point.time;
                var timeMs = typeof rawTime === "number"
                    ? (rawTime < 1e12 ? rawTime * 1000 : rawTime)
                    : (rawTime ? new Date(rawTime).getTime() : NaN);
                var speed = Number(point.speed);
                if (!Number.isFinite(timeMs) || timeMs < cutoff) return;
                if (!Number.isFinite(speed) || speed < 0) return;
                var bucket = Math.round(timeMs / 5000);
                var lat = Number(point.latitude);
                var lon = Number(point.longitude);
                bySecond[bucket] = {
                    latitude: Number.isFinite(lat) ? lat : null,
                    longitude: Number.isFinite(lon) ? lon : null,
                    speed: speed,
                    time: timeMs
                };
            });

            var merged = Object.keys(bySecond)
                .map(function (k) { return bySecond[k]; })
                .sort(function (a, b) { return a.time - b.time; })
                .slice(-90);

            if (merged.length) {
                data[bus.bus_id] = merged;
            }
        });

        try {
            localStorage.setItem("noidaBusFeatureHistory", JSON.stringify(data));
        } catch (_) {}
    }

    function bind() {
        if (typeof window.displayBuses !== "function") return;

        var original = window.displayBuses;
        if (original.__serverHistoryWrapped) return;

        var wrapped = function (items) {
            mergeServerHistory(items);
            return original.apply(this, arguments);
        };

        wrapped.__serverHistoryWrapped = true;
        window.displayBuses = wrapped;
    }

    function start() {
        bind();
        setTimeout(bind, 100);
        setTimeout(bind, 500);
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", start, {once: true});
    } else {
        start();
    }
})();