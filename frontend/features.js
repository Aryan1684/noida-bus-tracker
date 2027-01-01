(function () {
    var API = window.NoidaApiConfig.baseUrl;
    var HISTORY_KEY = "noidaBusFeatureHistory";
    var FAVORITES_KEY = "noidaBusFavorites";
    var FAVORITE_PLACES_KEY = "noidaBusFavoritePlaces";
    var ALERT_KEY = "noidaNearbyAlert";
    var historyLimit = 90 * 60 * 1000;
    var buses = [];
    var trail = null;
    var playbackTimer = null;
    var playbackMarker = null;
    var installPrompt = null;

    function addStyles() {
        var s = document.createElement("style");
        s.textContent =
            "#advancedFeatures{margin:8px 0 16px;padding:0;border:0;background:transparent}" +
            ".feature-toolbar{display:grid;grid-template-columns:1fr 1fr;gap:8px}" +
            ".feature-toolbar button{min-height:42px;border:1px solid var(--line);border-radius:12px;background:var(--surface);color:var(--text);padding:8px 10px;font-size:10px;font-weight:800;display:inline-flex;align-items:center;justify-content:center;gap:6px}" +
            ".feature-toolbar button:hover{background:var(--text);color:var(--bg)}" +
            ".feature-toolbar button[aria-pressed='true']{background:var(--primary);color:var(--primaryText);border-color:var(--primary)}" +
            ".feature-summary{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:8px}" +
            ".feature-summary div{padding:10px 11px;border:1px solid var(--line);border-radius:12px;background:var(--surface);font-size:10px;color:var(--muted)}" +
            ".feature-summary strong{display:block;font-size:11px;color:var(--text);margin-bottom:2px}" +
            ".feature-actions{display:grid;grid-template-columns:repeat(3,1fr);gap:6px;margin-top:10px}" +
            ".feature-actions button{min-height:36px;border:1px solid var(--line);border-radius:10px;background:var(--surface);color:var(--text);font-size:10px;font-weight:800}" +
            ".feature-actions button:first-child{background:var(--accent);color:var(--dark);border-color:var(--accent)}" +
            ".feature-actions button[aria-pressed='true']{background:var(--primary);color:var(--primaryText);border-color:var(--primary)}" +
            ".playback-marker{width:34px;height:34px;display:grid;place-items:center;border:3px solid #fff;border-radius:50%;background:#111;color:#fff;font-size:14px;box-shadow:0 3px 10px rgba(0,0,0,.25)}" +
            ".feature-modal{position:fixed;inset:0;z-index:6000;background:rgba(15,18,15,.55);display:flex;align-items:center;justify-content:center;padding:18px}" +
            ".feature-modal-card{position:relative;width:min(440px,100%);max-height:min(680px,calc(100dvh - 36px));overflow:auto;background:var(--surface);color:var(--text);border-radius:18px;padding:20px;box-shadow:0 25px 60px rgba(0,0,0,.22);border:1px solid var(--line)}" +
            ".feature-modal-card h3{font-size:18px;margin:0 0 8px}.feature-modal-card p{font-size:12px;color:var(--muted);line-height:1.5}" +
            ".feature-modal-close{position:absolute;right:12px;top:12px;width:32px;height:32px;border:1px solid var(--line);border-radius:9px;background:var(--surface);color:var(--muted);font-size:18px;line-height:1}" +
            ".feature-modal-card select,.feature-modal-card input[type='text']{width:100%;margin-top:8px;padding:10px;border:1px solid var(--line);border-radius:8px;background:var(--surface2);color:var(--text);font:inherit;font-size:12px}" +
            ".feature-actions-menu{display:grid;gap:8px;margin-top:12px}" +
            ".feature-actions-menu button{display:flex;flex-direction:column;align-items:flex-start;gap:2px;padding:11px 12px;border:1px solid var(--line);border-radius:11px;background:var(--surface2);color:var(--text);text-align:left}" +
            ".feature-actions-menu button span{font-size:12px;font-weight:800}.feature-actions-menu button small{font-size:10px;color:var(--muted)}" +
            ".fav-list{display:grid;gap:8px;margin-top:10px}.fav-row{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:9px 11px;border:1px solid var(--line);border-radius:10px;background:var(--surface2)}" +
            ".fav-row-actions{display:flex;gap:6px}.fav-row-actions button{padding:6px 9px;border:1px solid var(--line);border-radius:8px;background:var(--surface);color:var(--text);font-size:10px;font-weight:700}" +
            ".fav-save-form{display:flex;gap:8px;margin-top:10px}.fav-save-form input{margin-top:0;flex:1}.fav-save-form button{padding:9px 12px;border:0;border-radius:9px;background:var(--primary);color:var(--primaryText);font-size:11px;font-weight:800}" +
            "@media(max-width:700px){#advancedFeatures{margin:10px 0 0;padding:10px;border-radius:14px}.feature-toolbar{grid-template-columns:1fr 1fr;gap:7px}.feature-toolbar button,.feature-actions button{min-height:44px;font-size:9px;padding:8px 6px}.feature-summary{grid-template-columns:1fr 1fr;gap:7px}.feature-summary div{min-height:58px;padding:9px 8px}.feature-actions{grid-template-columns:repeat(3,1fr);gap:7px}.feature-actions button{font-size:9px}.report-modal{padding:10px}.report-modal-card{max-height:calc(100dvh - 20px);border-radius:16px;padding:16px}.report-field select,.report-field textarea{font-size:12px;min-height:44px}.report-form-actions{position:sticky;bottom:0;padding-top:10px;background:var(--surface)}}" +
            ".report-modal{position:fixed;inset:0;z-index:7000;background:rgba(11,13,16,.55);display:grid;place-items:center;padding:18px}.report-modal-card{width:min(520px,100%);max-height:min(700px,calc(100vh - 36px));overflow:auto;background:var(--surface);color:var(--text);border:1px solid var(--line);border-radius:18px;padding:20px;box-shadow:0 28px 70px rgba(0,0,0,.24)}.report-modal-head{display:flex;align-items:flex-start;justify-content:space-between;gap:16px}.report-modal-head h3{font-size:18px}.report-close{width:30px;height:30px;border:1px solid var(--line);border-radius:8px;background:var(--surface);color:var(--muted);font-size:18px}.report-field{display:grid;gap:5px;margin-top:13px}.report-field label,.report-consent{font-size:9px;font-weight:800;color:var(--text)}.report-field select,.report-field textarea{width:100%;border:1px solid var(--line);border-radius:10px;background:var(--surface2);color:var(--text);padding:10px;font-size:10px;outline:0}.report-field textarea{min-height:90px;resize:vertical}.report-help{font-size:8px;color:var(--muted);line-height:1.5}.report-consent{display:flex;align-items:flex-start;gap:8px;margin-top:13px;line-height:1.5}.report-consent input{margin-top:1px;accent-color:var(--accent);width:14px;height:14px}.report-form-actions{display:flex;gap:7px;margin-top:15px}.report-form-actions button{flex:1;min-height:38px;border:1px solid var(--line);border-radius:10px;padding:8px;font-size:10px;font-weight:900;background:var(--surface);color:var(--text)}.report-form-actions button[type=\"submit\"]{background:var(--primary);border-color:var(--primary);color:var(--primaryText)}.report-status{margin-top:10px;font-size:10px;color:var(--muted);line-height:1.5}.report-status-error{color:#b42318;font-weight:700}.report-form-actions button:disabled{opacity:.62;cursor:wait}.footer-links{display:flex;flex-wrap:wrap;justify-content:center;gap:5px 11px;margin-top:8px}.footer-links a{color:inherit;text-decoration:none}.footer-links a:hover{text-decoration:underline}" +
            ".feedback-modal .report-modal-card{max-height:calc(100dvh - 32px);padding:24px}.feedback-modal .report-modal-head h3{font-size:24px}.feedback-intro,.feedback-privacy{font-size:13px;line-height:1.5;color:var(--muted);margin:10px 0}.feedback-modal .report-field label,.feedback-stars legend{font-size:14px;font-weight:700}.feedback-modal .report-field input,.feedback-modal .report-field select,.feedback-modal .report-field textarea{width:100%;box-sizing:border-box;min-height:44px;padding:12px;border:1px solid var(--line);background:var(--surface2);color:var(--text);border-radius:10px;font-size:16px}.feedback-modal .report-field :focus-visible,.feedback-stars input:focus-visible+span{outline:2px solid var(--accent);outline-offset:3px}.feedback-modal .report-help{font-size:12px}.feedback-stars{border:0;padding:0;margin:18px 0 6px}.feedback-star-row{display:flex;justify-content:center;gap:8px;margin:8px 0}.feedback-star-row label{position:relative;cursor:pointer}.feedback-star-row input{position:absolute;opacity:0;width:100%;height:100%;margin:0;cursor:pointer}.feedback-star-row span{display:grid;place-items:center;width:44px;height:44px;font-size:32px;color:var(--muted);border-radius:8px;border:1px solid var(--line)}.feedback-stars[data-tone=low] label.active span{color:#b42318;background:#ffebe9;border-color:#b42318}.feedback-stars[data-tone=medium] label.active span{color:#946200;background:#fff3c4;border-color:#946200}.feedback-stars[data-tone=high] label.active span{color:#137333;background:#e5f6e8;border-color:#137333}.feedback-star-row label.active span{font-weight:700}.feedback-rating-label{text-align:center;font-size:12px;color:var(--muted)}.feedback-modal .report-form-actions button{font-size:14px;min-height:44px}.feedback-modal .report-status{font-size:13px}.feedback-modal .feedback-privacy a{color:inherit;text-decoration:underline}@media(max-width:400px){.feedback-modal .report-modal-card{padding:16px}.feedback-star-row{gap:5px}.feedback-star-row span{width:40px;height:40px}}.feedback-success .report-modal-card{max-width:450px}.feedback-success .feedback-result-mark{width:76px;height:76px;border:5px solid #e8f5eb;box-sizing:border-box;background:#176b37;color:white;animation:feedbackConfirm .35s ease-out both}.feedback-success .feedback-result-mark svg{width:38px;height:38px}.feedback-success .feedback-result h3{font-size:25px}.feedback-success .feedback-result-note{text-align:left;padding:14px;font-size:13px;background:var(--surface2)}.feedback-success .feedback-reference{display:block;overflow-wrap:anywhere;margin:6px 0 10px;color:var(--text);font-size:13px;user-select:all}.feedback-success .feedback-copy{width:100%;min-height:40px;border:1px solid var(--line);border-radius:9px;background:var(--surface);color:var(--text);font-weight:700;cursor:pointer}.feedback-success .feedback-track{display:block;text-align:center;padding:12px;margin:8px 0 14px;border:1px solid var(--line);border-radius:11px;color:var(--text);font-size:14px;font-weight:700;text-decoration:none}.feedback-success .feedback-mail-state{padding:12px;border-radius:10px;background:var(--surface2);text-align:left}.feedback-success .feedback-copy-status{min-height:18px;margin:6px 0 0;font-size:12px;color:var(--muted)}@keyframes feedbackConfirm{from{transform:scale(.8);opacity:0}to{transform:scale(1);opacity:1}}@media(prefers-reduced-motion:reduce){.feedback-success .feedback-result-mark{animation:none}}.feedback-result{text-align:center;padding:10px 2px 2px}.feedback-result-mark{width:58px;height:58px;margin:0 auto 16px;border-radius:50%;display:grid;place-items:center;background:#e8f5eb;color:#176b37}.feedback-result-mark svg{width:30px;height:30px;fill:none;stroke:currentColor;stroke-width:2.5;stroke-linecap:round;stroke-linejoin:round}.feedback-result .eyebrow{margin:0 0 8px}.feedback-result h3{font-size:22px;line-height:1.25;margin:0 0 10px;color:var(--text)}.feedback-result>p:not(.eyebrow){font-size:13px;line-height:1.6;color:var(--muted);margin:0 auto 16px;max-width:360px}.feedback-result-note{padding:10px 12px;margin:0 0 18px;border:1px solid var(--line);border-radius:10px;color:var(--muted);font-size:11px}.feedback-result-done{width:100%;min-height:44px;border:0;border-radius:11px;background:var(--primary);color:var(--primaryText);font-size:13px;font-weight:800;cursor:pointer}";
        document.head.appendChild(s);
    }

    function readHistory() {
        try { return JSON.parse(localStorage.getItem(HISTORY_KEY) || "{}"); }
        catch (_) { return {}; }
    }

    function writeHistory(data) {
        try { localStorage.setItem(HISTORY_KEY, JSON.stringify(data)); } catch (_) {}
    }

    function savePositions(items) {
        // Server supplies genuine GPS timestamps; never treat a page refresh as a fix.
        if (window.noidaMergeServerHistory) window.noidaMergeServerHistory(items);
    }

    function busHistory(id) {
        return readHistory()[id] || [];
    }

    function isBusMovingFeature(bus) {
        if (typeof getBusMovementState === "function") {
            return getBusMovementState(bus) === "moving";
        }
        return Number(bus.speed || 0) >= 3;
    }

    function showFeaturePopup(title, bodyHtml) {
        var existing = document.getElementById("featurePopupModal");
        if (existing) existing.remove();
        var overlay = document.createElement("div");
        overlay.id = "featurePopupModal";
        overlay.className = "feature-modal";
        var card = document.createElement("div");
        card.className = "feature-modal-card";
        card.setAttribute("role", "dialog");
        card.setAttribute("aria-modal", "true");
        var closeBtn = document.createElement("button");
        closeBtn.className = "feature-modal-close";
        closeBtn.type = "button";
        closeBtn.setAttribute("aria-label", "Close");
        closeBtn.textContent = "×";
        var headingEl = document.createElement("h3");
        headingEl.textContent = title;
        var bodyEl = document.createElement("p");
        bodyEl.innerHTML = bodyHtml;
        card.append(closeBtn, headingEl, bodyEl);
        overlay.appendChild(card);
        document.body.appendChild(overlay);
        function remove() { overlay.remove(); }
        closeBtn.addEventListener("click", remove);
        overlay.addEventListener("click", function (e) { if (e.target === overlay) remove(); });
    }

    window.showComingSoon = function (title, text) {
        showFeaturePopup(title, escapeHtml(text));
    };

    function summary() {
        var box = document.getElementById("featureSummary");
        if (!box) return;
        var sorted = buses.slice().sort(function (a, b) {
            return (Number(a.distance_km) || 9999) - (Number(b.distance_km) || 9999);
        });
        var closest = sorted[0] || null;
        var activeCount = buses.filter(function (b) {
            if (typeof hasLiveBusFix === "function") return hasLiveBusFix(b);
            var stale = typeof getBusFreshness === "function" ? getBusFreshness(b).stale : Boolean(b.data_stale);
            return !stale && String(b.vehicle_status || "").toLowerCase() !== "no_signal";
        }).length;

        box.replaceChildren();
        var closestDiv = document.createElement("div");
        var closestStrong = document.createElement("strong");
        closestStrong.textContent = "Closest bus";
        closestDiv.append(
            closestStrong,
            document.createTextNode(closest ? String(closest.bus_id) + " · " + String(closest.distance_km ?? "?") + " km" : "None in range")
        );

        var activeDiv = document.createElement("div");
        var activeStrong = document.createElement("strong");
        activeStrong.textContent = "Live GPS nearby";
        activeDiv.append(activeStrong, document.createTextNode(String(activeCount) + " of " + String(buses.length)));

        box.append(closestDiv, activeDiv);
    }

    function syncAlertButton() {
        var btn = document.getElementById("featureAlert");
        if (!btn) return;
        var enabled = false;
        try { enabled = localStorage.getItem(ALERT_KEY) === "true"; } catch (_) {}
        btn.setAttribute("aria-pressed", enabled ? "true" : "false");
        var label = btn.querySelector("[data-alert-label]");
        if (label) label.textContent = enabled ? "Nearby Alert · On" : "Nearby Alert";
    }

    function toolbar() {
        if (document.getElementById("advancedFeatures")) {
            syncAlertButton();
            return;
        }
        var section = document.querySelector(".results-section");
        if (!section) return;
        var box = document.createElement("div");
        box.id = "advancedFeatures";
        box.innerHTML =
            "<div class='feature-toolbar'>" +
            "<button id='featureAlert' type='button' aria-pressed='false'><span data-alert-label>Nearby Alert</span></button>" +
            "<button id='featureFav' type='button'><span>Favourites</span></button>" +
            "</div>" +
            "<div id='featureSummary' class='feature-summary'></div>";
        section.insertBefore(box, section.querySelector(".section-header"));
        document.getElementById("featureAlert").addEventListener("click", enableAlert);
        document.getElementById("featureFav").addEventListener("click", openFavoritesModal);
        syncAlertButton();
    }

    function readFavoritePlaces() {
        try {
            var parsed = JSON.parse(localStorage.getItem(FAVORITE_PLACES_KEY) || "[]");
            return Array.isArray(parsed) ? parsed : [];
        } catch (_) {
            return [];
        }
    }

    function readFavoriteBuses() {
        try {
            var parsed = JSON.parse(localStorage.getItem(FAVORITES_KEY) || "[]");
            return Array.isArray(parsed) ? parsed : [];
        } catch (_) {
            return [];
        }
    }

    function openFavoritesModal() {
        var existing = document.getElementById("favoritesModal");
        if (existing) existing.remove();

        var overlay = document.createElement("div");
        overlay.id = "favoritesModal";
        overlay.className = "feature-modal";

        var card = document.createElement("div");
        card.className = "feature-modal-card";
        card.setAttribute("role", "dialog");
        card.setAttribute("aria-modal", "true");
        card.setAttribute("aria-labelledby", "favoritesModalTitle");

        var closeBtn = document.createElement("button");
        closeBtn.className = "feature-modal-close";
        closeBtn.type = "button";
        closeBtn.setAttribute("aria-label", "Close favourites");
        closeBtn.textContent = "×";
        closeBtn.addEventListener("click", function () { overlay.remove(); });
        overlay.addEventListener("click", function (e) { if (e.target === overlay) overlay.remove(); });

        var title = document.createElement("h3");
        title.id = "favoritesModalTitle";
        title.textContent = "Favourites";

        var busSectionTitle = document.createElement("p");
        busSectionTitle.textContent = "Saved buses";
        var busContainer = document.createElement("div");
        busContainer.className = "fav-list";

        var placeSectionTitle = document.createElement("p");
        placeSectionTitle.style.marginTop = "14px";
        placeSectionTitle.textContent = "Saved boarding places";
        var placeContainer = document.createElement("div");
        placeContainer.className = "fav-list";

        var form = document.createElement("form");
        form.className = "fav-save-form";
        var input = document.createElement("input");
        input.type = "text";
        input.maxLength = 60;
        input.placeholder = "Name current location (e.g. Home stop)";
        input.setAttribute("aria-label", "Name current location");
        var saveBtn = document.createElement("button");
        saveBtn.type = "submit";
        saveBtn.textContent = "Save place";
        form.append(input, saveBtn);

        var statusLine = document.createElement("p");
        statusLine.className = "report-status";

        function renderLists() {
            busContainer.replaceChildren();
            var favBuses = readFavoriteBuses();
            if (!favBuses.length) {
                var emptyBus = document.createElement("p");
                emptyBus.textContent = "Tap the bookmark icon on any bus card to save it here.";
                busContainer.appendChild(emptyBus);
            } else {
                favBuses.forEach(function (busId) {
                    var liveMatch = buses.find(function (b) { return String(b.bus_id) === String(busId); });
                    var row = document.createElement("div");
                    row.className = "fav-row";
                    var label = document.createElement("div");
                    var strong = document.createElement("strong");
                    strong.textContent = String(busId);
                    var sub = document.createElement("small");
                    sub.style.display = "block";
                    sub.textContent = liveMatch ? (String(liveMatch.distance_km ?? "?") + " km away") : "Not in current range";
                    label.append(strong, sub);

                    var actions = document.createElement("div");
                    actions.className = "fav-row-actions";
                    if (liveMatch && typeof selectBus === "function") {
                        var jumpBtn = document.createElement("button");
                        jumpBtn.type = "button";
                        jumpBtn.textContent = "Locate";
                        jumpBtn.addEventListener("click", function () {
                            overlay.remove();
                            selectBus(busId);
                        });
                        actions.appendChild(jumpBtn);
                    }
                    var removeBtn = document.createElement("button");
                    removeBtn.type = "button";
                    removeBtn.textContent = "Remove";
                    removeBtn.addEventListener("click", function () {
                        if (typeof toggleFavoriteBus === "function") {
                            toggleFavoriteBus(busId);
                        } else {
                            var next = favBuses.filter(function (item) { return item !== busId; });
                            localStorage.setItem(FAVORITES_KEY, JSON.stringify(next));
                        }
                        renderLists();
                    });
                    actions.appendChild(removeBtn);
                    row.append(label, actions);
                    busContainer.appendChild(row);
                });
            }

            placeContainer.replaceChildren();
            var places = readFavoritePlaces();
            if (!places.length) {
                var emptyPlace = document.createElement("p");
                emptyPlace.textContent = "No saved boarding places yet.";
                placeContainer.appendChild(emptyPlace);
            } else {
                places.forEach(function (place, index) {
                    var row = document.createElement("div");
                    row.className = "fav-row";
                    var label = document.createElement("strong");
                    label.textContent = String(place.name || "Saved place");
                    var actions = document.createElement("div");
                    actions.className = "fav-row-actions";
                    var useBtn = document.createElement("button");
                    useBtn.type = "button";
                    useBtn.textContent = "Use";
                    useBtn.addEventListener("click", function () {
                        if (typeof setLocationMarker === "function") {
                            setLocationMarker(Number(place.lat), Number(place.lon), place.name);
                        }
                        if (typeof map !== "undefined" && map) {
                            map.setView([Number(place.lat), Number(place.lon)], 15);
                        }
                        overlay.remove();
                    });
                    var delBtn = document.createElement("button");
                    delBtn.type = "button";
                    delBtn.textContent = "Remove";
                    delBtn.addEventListener("click", function () {
                        var next = places.filter(function (_, i) { return i !== index; });
                        localStorage.setItem(FAVORITE_PLACES_KEY, JSON.stringify(next));
                        renderLists();
                    });
                    actions.append(useBtn, delBtn);
                    row.append(label, actions);
                    placeContainer.appendChild(row);
                });
            }
        }

        form.addEventListener("submit", function (e) {
            e.preventDefault();
            var target = typeof confirmedLocation !== "undefined" && confirmedLocation
                ? confirmedLocation
                : (typeof userLocation !== "undefined" ? userLocation : null);
            if (!target) {
                statusLine.textContent = "Choose or detect a location on the map first.";
                return;
            }
            var name = input.value.trim();
            if (!name) {
                statusLine.textContent = "Enter a short name for this place.";
                return;
            }
            var places = readFavoritePlaces();
            places.push({ name: name, lat: target.lat, lon: target.lon });
            localStorage.setItem(FAVORITE_PLACES_KEY, JSON.stringify(places.slice(-10)));
            input.value = "";
            statusLine.textContent = "Saved place.";
            renderLists();
        });

        card.append(closeBtn, title, busSectionTitle, busContainer, placeSectionTitle, placeContainer, form, statusLine);
        overlay.appendChild(card);
        document.body.appendChild(overlay);
        renderLists();
    }

    function enhance() {
        var activeFollow = typeof window.getFollowedBusId === "function" ? window.getFollowedBusId() : null;
        buses.forEach(function (bus) {
            var card = document.getElementById("bus-card-" + bus.bus_id);
            if (!card) return;
            var isFollowed = activeFollow && String(activeFollow) === String(bus.bus_id);
            if (card.dataset.advanced === "true") {
                var followButton = card.querySelector(".feature-actions button[data-f='follow']");
                if (followButton) {
                    followButton.textContent = isFollowed ? "Following" : "Follow";
                    followButton.setAttribute("aria-pressed", isFollowed ? "true" : "false");
                }
                return;
            }
            var actions = document.createElement("div");
            actions.className = "feature-actions";
            actions.innerHTML =
                "<button type='button' data-f='eta'>ETA</button>" +
                "<button type='button' data-f='follow' aria-pressed='" + (isFollowed ? "true" : "false") + "'>" + (isFollowed ? "Following" : "Follow") + "</button>" +
                "<button type='button' data-f='more'>More</button>";
            actions.addEventListener("pointerdown", function (event) {
                var btn = event.target.closest("button");
                if (btn) event.stopPropagation();
            });
            actions.addEventListener("click", function (event) {
                var btn = event.target.closest("button");
                if (!btn) return;
                event.preventDefault();
                event.stopPropagation();
                var type = btn.dataset.f;
                if (type === "eta") eta(bus);
                if (type === "follow") follow(bus);
                if (type === "more") showMoreActions(bus);
            });
            card.appendChild(actions);
            card.dataset.advanced = "true";
        });
    }

    function eta(bus) {
        var target = typeof confirmedLocation !== "undefined" ? confirmedLocation : null;
        if (!target) {
            showFeaturePopup("Select a destination", "Select and confirm a location before viewing ETA.");
            return;
        }
        var busId = escapeHtml(String(bus.bus_id || "Unknown bus"));
        var card = document.getElementById("bus-card-" + bus.bus_id);
        var arrival = card?.querySelector(".journey-preview .journey-arrival");
        if (arrival && card.nextEstimate) {
            arrival.updateArrival();
            showFeaturePopup("Estimated arrival", "<strong>" + escapeHtml(card.nextEstimate.name) +
                "</strong><br>" + escapeHtml(arrival.textContent) + " · IST");
            return;
        }
        var targetStop = String(bus.likely_next_stop || bus.likely_towards || "").trim();
        var stopText = targetStop && !/unknown/i.test(targetStop) ? " to <strong>" + escapeHtml(targetStop) + "</strong>" : "";
        var status = String(bus.eta_status || "").toLowerCase();
        if (status === "arriving") {
            showFeaturePopup(
                "Arriving soon",
                "<strong>" + busId + "</strong> is arriving" + stopText + "."
            );
            return;
        }
        var minutes = bus.eta_minutes == null ? NaN : Number(bus.eta_minutes);
        if (!Number.isFinite(minutes)) {
            var reason = String(bus.eta_label || "").trim();
            showFeaturePopup(
                "ETA unavailable",
                "<strong>" + busId + "</strong>: " + escapeHtml(reason || "Not enough confirmed route movement yet.")
            );
            return;
        }
        var km = Number(bus.eta_distance_km != null ? bus.eta_distance_km : bus.distance_km);
        var distanceText = Number.isFinite(km) ? km.toFixed(2) + " km along route estimate" : "Distance unavailable";
        showFeaturePopup(
            "Estimated arrival",
            "<strong>~" + minutes + " min</strong>" + stopText + "<br>" + escapeHtml(distanceText) + "<br><small>Estimated from recent GPS movement and mapped route stops.</small>"
        );
    }

    function showMoreActions(bus) {
        var existing = document.getElementById("featureActionsModal");
        if (existing) existing.remove();
        var overlay = document.createElement("div");
        overlay.id = "featureActionsModal";
        overlay.className = "feature-modal";
        overlay.innerHTML =
            "<div class='feature-modal-card feature-action-modal' role='dialog' aria-modal='true'>" +
            "<button class='feature-modal-close' type='button' aria-label='Close'>×</button>" +
            "<h3>Bus actions · " + escapeHtml(String(bus.bus_id || "")) + "</h3>" +
            "<div class='feature-actions-menu'>" +
            "<button type='button' data-more='trail'><span>Trail</span><small>Show recent movement path</small></button>" +
            "<button type='button' data-more='play'><span>Playback</span><small>Replay the stored GPS path</small></button>" +
            "<button type='button' data-more='share'><span>Share</span><small>Share this bus</small></button>" +
            "<button type='button' data-more='report'><span>Report</span><small>Report an issue</small></button>" +
            "</div>" +
            "</div>";
        document.body.appendChild(overlay);
        function remove() { if (overlay.parentNode) overlay.parentNode.removeChild(overlay); }
        overlay.querySelector(".feature-modal-close").onclick = remove;
        overlay.addEventListener("click", function (event) {
            if (event.target === overlay) remove();
            var button = event.target.closest("[data-more]");
            if (!button) return;
            event.preventDefault();
            var action = button.getAttribute("data-more");
            remove();
            if (action === "trail") showTrail(bus);
            if (action === "play") playback(bus);
            if (action === "share") share(bus);
            if (action === "report") report(bus);
        });
    }

    function follow(bus) {
        if (typeof window.toggleFollowBus === "function") {
            window.toggleFollowBus(bus.bus_id);
        }
    }

    function showTrail(bus) {
        if (trail && typeof map !== "undefined") { map.removeLayer(trail); trail = null; }
        var h = busHistory(bus.bus_id);
        if (h.length < 2) {
            showFeaturePopup("Not enough history", "The GPS feed has not yet supplied enough recent fixes for " + escapeHtml(String(bus.bus_id)) + ".");
            return;
        }
        trail = L.polyline(h.map(function (p) { return [p.latitude, p.longitude]; }), { weight: 5, color: "#0f766e" }).addTo(map);
        map.fitBounds(trail.getBounds(), { padding: [30, 30] });
    }

    var closePlayback = null;
    function playback(bus) {
        var h = busHistory(bus.bus_id);
        if (h.length < 2) {
            showFeaturePopup("Not enough history", "Playback requires at least two recorded GPS fixes. Currently available: " + h.length + ".");
            return;
        }
        if (closePlayback) closePlayback();
        var points = h.map(function (p) { return [p.latitude, p.longitude]; });
        var line = L.polyline(points, { weight: 5, color: "#0f766e" }).addTo(map);
        var reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        map.fitBounds(line.getBounds(), { padding: [30, 30], animate: !reduced });
        playbackMarker = L.marker(points[0], {
            icon: L.divIcon({ className: "", html: "<div class='playback-marker'>▶</div>", iconSize: [36, 36], iconAnchor: [18, 18] })
        }).addTo(map);
        var panel = document.createElement("section");
        panel.setAttribute("aria-label", "Recorded bus playback");
        panel.style.cssText = "padding:12px;border:1px solid currentColor;border-radius:12px;margin:8px 0";
        panel.innerHTML = "<strong>Recorded GPS playback (not live)</strong><p role='status'></p><input type='range' min='0' value='0' aria-label='Recorded GPS fix'><div><button type='button'>Pause</button> <button type='button'>Replay</button> <button type='button'>Exit</button></div>";
        map.getContainer().insertAdjacentElement("afterend", panel);
        var status = panel.querySelector("p"), slider = panel.querySelector("input"), buttons = panel.querySelectorAll("button");
        var i = 0;
        slider.max = points.length - 1;
        function pause() {
            clearInterval(playbackTimer);
            playbackTimer = null;
            buttons[0].textContent = i === points.length - 1 ? "Play again" : "Resume";
        }
        function render() {
            playbackMarker.setLatLng(points[i]);
            slider.value = i;
            var elapsed=Math.max(0,Math.round((h[i].time-h[0].time)/1000));
            status.textContent = "Recorded fix " + (i + 1) + " of " + points.length + (Number.isFinite(elapsed)?" · "+Math.floor(elapsed/60)+"m "+elapsed%60+"s elapsed":"") + (i === points.length - 1 ? " · Playback complete" : "");
        }
        function play() {
            if (playbackTimer) return;
            if (i === points.length - 1) i = 0;
            render();
            buttons[0].textContent = "Pause";
            playbackTimer = setInterval(function () {
                if (document.hidden) { pause(); return; }
                i++;
                render();
                if (i === points.length - 1) pause();
            }, 500);
        }
        closePlayback = function () {
            pause();
            map.removeLayer(line);
            map.removeLayer(playbackMarker);
            playbackMarker = null;
            panel.remove();
            closePlayback = null;
        };
        buttons[0].onclick = function () { if (playbackTimer) pause(); else play(); };
        buttons[1].onclick = function () { pause(); i = 0; play(); };
        buttons[2].onclick = closePlayback;
        slider.oninput = function () { pause(); i = Number(slider.value); render(); };
        render();
        if (reduced) pause(); else play();
    }

    function share(bus) {
        var url = location.origin + "/fleet.html?bus=" + encodeURIComponent(bus.bus_id);
        if (navigator.share) {
            navigator.share({ title: "Noida Bus " + bus.bus_id, text: "Track this Noida Electric Bus", url: url }).catch(function (error) {
                if (error && error.name === "AbortError") return;
                showFeaturePopup("Could not share", "Copy this tracking link instead:<br><code>" + escapeHtml(url) + "</code>");
            });
        } else if (navigator.clipboard) {
            navigator.clipboard.writeText(url).then(function () {
                showFeaturePopup("Link copied", "Live tracking link for <strong>" + escapeHtml(String(bus.bus_id)) + "</strong> was copied to your clipboard.");
            }).catch(function () {
                showFeaturePopup("Share link", "Copy this link:<br><code>" + escapeHtml(url) + "</code>");
            });
        } else {
            showFeaturePopup("Share link", "Copy this link:<br><code>" + escapeHtml(url) + "</code>");
        }
    }

    function focusSharedBus() {
        var params = new URLSearchParams(location.search);
        var busId = params.get("bus");
        if (!busId) return;
        var tries = 0;
        var timer = setInterval(function () {
            tries++;
            var bus = buses.find(function (item) { return item.bus_id === busId; });
            if (bus) {
                clearInterval(timer);
                if (typeof selectBus === "function") selectBus(busId);
                var card = document.getElementById("bus-card-" + busId);
                if (card) {
                    card.scrollIntoView({ behavior: "smooth", block: "center" });
                    card.classList.add("shared-bus-highlight");
                }
            }
            if (tries > 30) clearInterval(timer);
        }, 500);
    }

    function report(bus) {
        if (document.querySelector(".report-modal")) return;
        var modal = document.createElement("div");
        modal.className = "report-modal";
        modal.setAttribute("role", "dialog");
        modal.setAttribute("aria-modal", "true");
        modal.setAttribute("aria-labelledby", "reportTitle");
        modal.innerHTML =
            "<div class='report-modal-card'>" +
                "<div class='report-modal-head'>" +
                    "<div><p class='eyebrow'>BUS REPORT</p><h3 id='reportTitle'>Report " + escapeHtml(String(bus.bus_id || "")) + "</h3></div>" +
                    "<button type='button' class='report-close' aria-label='Close report'>×</button>" +
                "</div>" +
                "<form class='report-form'>" +
                    "<div class='report-field'><label for='reportType'>What is wrong?</label><select id='reportType' required><option value=''>Choose an issue</option><option value='not_moving'>Bus is not moving</option><option value='wrong_location'>Location looks wrong</option><option value='already_passed'>Bus already passed</option><option value='occupancy'>Occupancy</option></select></div>" +
                    "<div class='report-field hidden' id='reportOccupancyField'><label for='reportOccupancy'>Occupancy</label><select id='reportOccupancy'><option value=''>Choose occupancy</option><option value='empty'>Empty</option><option value='seats_available'>Seats available</option><option value='crowded'>Crowded</option><option value='full'>Full</option></select></div>" +
                    "<div class='report-field'><label for='reportNote'>Additional note <span class='report-help'>Do not include your name, phone number, email, address, or other personal information.</span></label><textarea id='reportNote' maxlength='500' placeholder='Optional details...'></textarea></div>" +
                    "<label class='report-consent'><input id='reportConsent' type='checkbox' required><span>I understand that this report will be processed via our backend service for improvement. I have not included personal information. <a href='privacy.html' target='_blank' rel='noopener'>Privacy Notice</a></span></label>" +
                    "<div class='report-form-actions'><button type='button' class='report-cancel'>Cancel</button><button type='submit'>Submit report</button></div>" +
                    "<div class='report-status' aria-live='polite'></div>" +
                "</form>" +
            "</div>";
        document.body.appendChild(modal);
        var close = modal.querySelector(".report-close");
        var cancel = modal.querySelector(".report-cancel");
        var form = modal.querySelector(".report-form");
        var type = modal.querySelector("#reportType");
        var occupancyField = modal.querySelector("#reportOccupancyField");
        var occupancy = modal.querySelector("#reportOccupancy");
        var note = modal.querySelector("#reportNote");
        var status = modal.querySelector(".report-status");

        function remove() { modal.remove(); }
        close.addEventListener("click", remove);
        cancel.addEventListener("click", remove);
        modal.addEventListener("click", function (event) { if (event.target === modal) remove(); });
        document.addEventListener("keydown", function onKey(event) {
            if (!document.body.contains(modal)) return;
            if (event.key === "Escape") { document.removeEventListener("keydown", onKey); remove(); }
        });
        type.addEventListener("change", function () {
            var isOccupancy = type.value === "occupancy";
            occupancyField.classList.toggle("hidden", !isOccupancy);
            occupancy.required = isOccupancy;
        });
        form.addEventListener("submit", function (event) {
            event.preventDefault();
            if (!form.reportValidity()) return;
            var payload = {
                bus_id: String(bus.bus_id || ""),
                report_type: type.value,
                value: type.value === "occupancy" ? occupancy.value : "",
                note: note.value.trim(),
                consent: "accepted",
                time: new Date().toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })
            };
            var submitBtn = form.querySelector("button[type='submit']");
            if (submitBtn) submitBtn.disabled = true;
            status.classList.remove("report-status-error");
            status.textContent = "Submitting report...";
            fetch(API + "/api/report", {
                method: "POST",
                headers: { "Content-Type": "application/json", "Accept": "application/json" },
                body: JSON.stringify(payload)
            }).then(function (response) {
                return response.json().then(function (data) {
                    if (!response.ok || !data.success) throw new Error(data.detail || "failed");
                    return data;
                });
            }).then(function () {
                if (window.noidaBusAnalytics && window.noidaBusAnalytics.track) {
                    window.noidaBusAnalytics.track("report_submitted", {
                        bus_id: String(bus.bus_id || ""),
                        report_type: String(type.value || "")
                    });
                }
                status.textContent = "✓ Report submitted. Thank you for improving the tracker.";
                form.reset();
                occupancyField.classList.add("hidden");
                occupancy.required = false;
                if(submitBtn) submitBtn.hidden=true;
                cancel.textContent="Done";
            }).catch(function () {
                status.classList.add("report-status-error");
                status.textContent = "Could not submit the report right now. Please try again later.";
                if (submitBtn) submitBtn.disabled = false;
            });
        });
        type.focus();
    }

    function openFeedback() {
        if (document.querySelector(".report-modal")) return;
        var modal = document.createElement("div");
        modal.className = "report-modal feedback-modal";
        modal.setAttribute("role", "dialog");
        modal.setAttribute("aria-modal", "true");
        modal.setAttribute("aria-labelledby", "feedbackTitle");
        modal.innerHTML =
            "<div class='report-modal-card'>" +
                "<div class='report-modal-head'>" +
                    "<div><p class='eyebrow'>COMMUNITY FEEDBACK</p><h3 id='feedbackTitle'>Help us improve</h3></div>" +
                    "<button type='button' class='report-close' aria-label='Close feedback'>×</button>" +
                "</div>" +
                "<form class='feedback-form'>" +
                    "<p class='feedback-intro'>Your experience helps us improve everyday journeys.</p>" +
                    "<fieldset class='feedback-stars'><legend>How was your experience? *</legend><div class='feedback-star-row'>" +
                    [1,2,3,4,5].map(n=>"<label><input type='radio' name='feedbackRating' value='"+n+"' required aria-label='"+n+" out of 5'><span aria-hidden='true'>☆</span></label>").join("") +
                    "</div><p class='feedback-rating-label' aria-live='polite'>Select a rating</p></fieldset>" +
                    "<div class='report-field'><label for='feedbackEmail'>Your email address *</label><input id='feedbackEmail' type='email' required maxlength='254' autocomplete='email' placeholder='you@example.com'><span class='report-help'>For confirmation and feedback-related replies only.</span></div>" +
                    "<div class='report-field'><label for='feedbackType'>What is your feedback about?</label><select id='feedbackType' required><option value=''>Choose a category</option><option value='feature'>Feature suggestion</option><option value='general'>General</option><option value='bus-data'>Bus data / accuracy</option><option value='location'>Location / map</option><option value='performance'>Speed / performance</option><option value='design'>Design / usability</option><option value='bug'>Bug or problem</option><option value='other'>Other</option></select></div>" +
                    "<div class='report-field'><label for='feedbackMessage'>Message <span class='report-help'>Do not include personal information such as your phone number or address.</span></label><textarea id='feedbackMessage' maxlength='1000' required placeholder='Tell us what would improve your commute...'></textarea></div>" +
                    "<p class='feedback-privacy'>Your email is shared with our email providers for feedback-related communication, not marketing. <a href='privacy.html' target='_blank' rel='noopener'>Privacy notice</a>.</p>" +
                    "<div class='report-form-actions'><button type='button' class='report-cancel'>Cancel</button><button type='submit'>Send feedback</button></div>" +
                    "<div class='report-status' aria-live='polite'></div>" +
                "</form>" +
            "</div>";
        var previousFocus=document.activeElement;
        document.body.appendChild(modal);
        var close = modal.querySelector(".report-close");
        var cancel = modal.querySelector(".report-cancel");
        var form = modal.querySelector(".feedback-form");
        var status = modal.querySelector(".report-status");
        var stars = Array.from(modal.querySelectorAll("input[name='feedbackRating']"));
        var email = modal.querySelector("#feedbackEmail");
        var ratingLabel = modal.querySelector(".feedback-rating-label");
        var busy = false;
        stars.forEach(star=>star.addEventListener("change",()=>{
            const value=Number(star.value);
            modal.querySelector(".feedback-stars").dataset.tone=value<=2?"low":value===3?"medium":"high";
            stars.forEach(input=>{
                const active=Number(input.value)<=value;
                input.parentElement.classList.toggle("active",active);
                input.nextElementSibling.textContent=active?"★":"☆";
            });
            ratingLabel.textContent=["","Very poor","Poor","Average","Good","Excellent"][value];
        }));
        var type = modal.querySelector("#feedbackType");
        var message = modal.querySelector("#feedbackMessage");
        function remove() { if(busy)return;document.removeEventListener('keydown',onKey);modal.remove();previousFocus?.focus?.(); }
        close.addEventListener("click", remove);
        cancel.addEventListener("click", remove);
        modal.addEventListener("click", function (event) { if (event.target === modal) remove(); });
        function onKey(event) {
            if (!document.body.contains(modal)) return;
            if (event.key === "Escape") { if(!busy)remove();return; }
            if(event.key==="Tab"){
                const focusable=Array.from(modal.querySelectorAll("button:not([disabled]),a[href],input:not([disabled]),select:not([disabled]),textarea:not([disabled])")).filter(el=>el.getClientRects().length);
                if(!focusable.length)return;
                const first=focusable[0],last=focusable[focusable.length-1];
                if(event.shiftKey&&document.activeElement===first){event.preventDefault();last.focus();}
                else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first.focus();}
            }
        }
        document.addEventListener("keydown", onKey);
        let retryKey;
        form.addEventListener("input", () => { retryKey = null; });
        form.addEventListener("submit", function (event) {
            event.preventDefault();
            if (busy || !form.reportValidity()) return;
            if (!message.value.trim()) {status.textContent="Please enter your feedback.";message.focus();return;}
            var payload = {
                rating: stars.find(star=>star.checked)?.value || '',
                email: email.value.trim(),
                feedback_type: type.value,
                message: message.value.trim(),
                time: new Date().toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })
            };
            var submitButton = form.querySelector("button[type='submit']");
            busy=true;
            if (submitButton) {submitButton.disabled = true;submitButton.textContent='Sending…';}
            close.disabled=cancel.disabled=true;
            status.classList.remove("report-status-error");
            status.textContent = "Sending feedback...";
            const headers = { "Content-Type": "application/json", "Accept": "application/json" };
            if (window.crypto?.randomUUID) {
                retryKey ||= window.crypto.randomUUID();
                payload.idempotency_key = retryKey;
            }
            const controller = new AbortController();
            const deadline = setTimeout(() => controller.abort(), 30000);
            fetch(API + "/api/feedback/v2", {
                method: "POST", signal: controller.signal,
                headers,
                body: JSON.stringify(payload)
            }).then(function (response) {
                return response.json().then(function (data) {
                    if (!response.ok || data.success !== true) {
                        const error=new Error("Submission not confirmed");error.status=response.status;throw error;
                    }
                    return data;
                },function(){const error=new Error("Invalid response");error.status=response.status;throw error;});
            }).then(function (receipt) {
                const reference = typeof receipt.reference === "string" && /^[a-f0-9]{32}$/.test(receipt.reference) ? receipt.reference : null;
                // Analytics must never turn confirmed feedback into a failure.
                try {
                    Promise.resolve(window.noidaBusAnalytics?.track?.("feedback_submitted", {
                        rating: payload.rating,
                        feedback_type: String(type.value || "")
                    })).catch(()=>{});
                } catch (_) {}
                busy=false;
                form.reset();
                modal.classList.add("feedback-success");
                modal.querySelector(".report-modal-card").innerHTML =
                    "<div class='feedback-result'>" +
                        "<div class='feedback-result-mark' aria-hidden='true'><svg viewBox='0 0 24 24' focusable='false'><path d='m5 12.5 4.2 4.2L19 7'></path></svg></div>" +
                        "<p class='eyebrow'>SUBMISSION CONFIRMED</p>" +
                        "<h3 id='feedbackTitle' tabindex='-1'>Feedback received!</h3>" +
                        "<p role='status'>Thank you for helping improve Noida Bus Tracker. Your feedback has been accepted for delivery.</p>" +
                        (reference?"<div class='feedback-result-note'><strong>Your private feedback reference</strong><code class='feedback-reference'>"+reference+"</code><button type='button' class='feedback-copy'>Copy reference</button><p class='feedback-copy-status' aria-live='polite'></p></div><a class='feedback-track' href='community.html#"+reference+"'>Track your feedback →</a>":"<div class='feedback-result-note'>Reference tracking is currently unavailable.</div>") +
                        "<p class='feedback-mail-state'>"+(receipt.acknowledgement==="accepted"?"Confirmation email accepted for delivery. Check your inbox or spam folder.":receipt.acknowledgement==="limited"?"A recent confirmation was already attempted or the email limit was reached. Your feedback is accepted; no need to submit again.":"Confirmation email could not be confirmed. Your feedback is accepted; no need to submit again.")+"</p>" +
                        "<button type='button' class='feedback-result-done'>Done</button>" +
                    "</div>";
                const copy=modal.querySelector(".feedback-copy");
                if(copy)copy.addEventListener("click",async()=>{
                    const note=modal.querySelector(".feedback-copy-status");
                    try{await navigator.clipboard.writeText(reference);copy.textContent="Copied";note.textContent="Reference copied.";}
                    catch(_){note.textContent="Select and copy the reference above manually.";}
                });
                modal.querySelector(".feedback-result-done").addEventListener("click",remove);
                modal.querySelector("#feedbackTitle").focus();
            }).catch(function (error) {
                busy=false;close.disabled=cancel.disabled=false;
                status.classList.add("report-status-error");
                status.textContent = error.status===409 ? "Your previous submission is still pending. Please wait before retrying." :
                    error.status===422 ? "Please check your email, rating, category and message." :
                    error.status===429 ? "Feedback service is busy. Please try again in a moment." :
                    error.status>=500 ? "Feedback service temporarily unavailable. Your message is retained below; try again later." :
                    "Submission could not be confirmed. Your message is retained below. Check your connection before retrying.";
                if (submitButton) {
                    submitButton.disabled = false;
                    submitButton.textContent = "Try again";
                }
            }).finally(() => clearTimeout(deadline));
        });
        stars[0]?.focus();
    }

    function enableAlert() {
        var enabled = false;
        try { enabled = localStorage.getItem(ALERT_KEY) === "true"; } catch (_) {}
        if (enabled) {
            localStorage.removeItem(ALERT_KEY);
            syncAlertButton();
            showFeaturePopup("Nearby alerts disabled", "In-page proximity alerts are now turned off.");
            return;
        }
        localStorage.setItem(ALERT_KEY, "true");
        localStorage.removeItem("lastNoidaBusAlert");
        syncAlertButton();
        showFeaturePopup(
            "Nearby alerts enabled",
            "An in-page notice will appear whenever a moving electric bus is within <strong>0.5 km</strong> of your selected point."
        );
        checkAlert();
    }

    function checkAlert() {
        if (localStorage.getItem(ALERT_KEY) !== "true") return;
        var bus = buses.find(function (item) {
            return Number(item.distance_km) <= 0.5 && isBusMovingFeature(item);
        });
        if (!bus) return;
        var last = Number(localStorage.getItem("lastNoidaBusAlert") || 0);
        if (Date.now() - last < 5 * 60 * 1000) return;
        localStorage.setItem("lastNoidaBusAlert", String(Date.now()));
        var nextStop = String(bus.likely_next_stop || bus.likely_towards || "").trim();
        showFeaturePopup(
            "Nearby electric bus",
            "<strong>" + escapeHtml(String(bus.bus_id)) + "</strong> is <strong>" + Number(bus.distance_km).toFixed(2) + " km</strong> away and currently moving.<br><small>" +
            (nextStop ? "Moving towards " + escapeHtml(nextStop) + " · " : "") + "Live GPS</small>"
        );
    }

    function initPWA() {
        if (!document.querySelector('link[rel="manifest"]')) {
            var manifest = document.createElement("link");
            manifest.rel = "manifest";
            manifest.href = "manifest.json";
            document.head.appendChild(manifest);
        }
        if ("serviceWorker" in navigator && (location.protocol === "http:" || location.protocol === "https:")) {
            navigator.serviceWorker.register("sw.js?v=69").catch(function (e) { console.error(e); });
        }
        window.addEventListener("beforeinstallprompt", function (event) {
            installPrompt = event;
        });
        window.addEventListener("appinstalled", function () {
            installPrompt = null;
            if (window.noidaBusAnalytics && window.noidaBusAnalytics.track) {
                window.noidaBusAnalytics.track("pwa_install", { source: "browser_install" });
            }
        });
    }

    function wrapDisplay() {
        if (typeof window.displayBuses !== "function" || window.displayBuses.__featureWrapped) return;
        var original = window.displayBuses;
        var wrapped = function (items) {
            buses = items || [];
            savePositions(buses);
            original.apply(this, arguments);
            setTimeout(function () {
                toolbar();
                enhance();
                summary();
                checkAlert();
                focusSharedBus();
            }, 30);
        };
        wrapped.__featureWrapped = true;
        window.displayBuses = wrapped;
    }

    function init() {
        addStyles();
        initPWA();
        toolbar();
        wrapDisplay();
        var feedbackButton = document.getElementById("feedbackBtn");
        if (feedbackButton && feedbackButton.dataset.bound !== "true") {
            feedbackButton.dataset.bound = "true";
            feedbackButton.addEventListener("click", openFeedback);
        }
    }

    setTimeout(init, 100);
    var displayHookRetries = 0;
    function waitForDisplayHook() {
        if (window.displayBuses && !window.displayBuses.__featureWrapped) {
            wrapDisplay();
        }
        if (window.displayBuses && window.displayBuses.__featureWrapped) return;
        displayHookRetries++;
        if (displayHookRetries < 40) setTimeout(waitForDisplayHook, 250);
    }
    setTimeout(waitForDisplayHook, 150);
})();
