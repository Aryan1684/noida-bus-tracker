let map;
let locationMarker;
let gpsAccuracyCircle = null, searchCoverageCircle = null;
const uxReducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
function updateCoverage(location, radius) {
    if (!map || !location || !Number.isFinite(Number(radius))) return;
    const center = [location.lat, location.lon];
    if (!searchCoverageCircle) searchCoverageCircle = L.circle(center, {radius:Number(radius)*1000,color:'#0f766e',weight:1,fillOpacity:.045,interactive:false}).addTo(map);
    else {searchCoverageCircle.setLatLng(center);searchCoverageCircle.setRadius(Number(radius)*1000);}
    if (!uxReducedMotion()) searchCoverageCircle.getElement?.()?.animate?.([{opacity:.35},{opacity:1}],{duration:350});
}
function uxNotice(message, undo) {
    document.getElementById('tracker-action-notice')?.remove();
    const region=document.createElement('div');region.id='tracker-action-notice';region.className='tracker-action-notice';
    const label=document.createElement('span');label.setAttribute('role','status');label.textContent=message;region.append(label);
    if(undo){const b=document.createElement('button');b.type='button';b.textContent='Undo';b.onclick=()=>{region.remove();undo();};region.append(b);}
    const dismiss=document.createElement('button');dismiss.type='button';dismiss.textContent='Dismiss';dismiss.onclick=()=>region.remove();region.append(dismiss);document.body.append(region);
    setTimeout(()=>region.remove(),undo?9000:3500);
}
let userLocation = null;
let confirmedLocation = null;
let busMarkers = [];
let selectedBusId = null;
let followedBusId = null;
let refreshInterval = null;
const nearbyPolling = NoidaTrafficPolling.createPollPolicy(5000);
let lastNearbyKey = null, lastNearbySuccess = null, lastNearbyFailure = null;
const nearbyKey = (location, radius) => JSON.stringify([location.lat, location.lon, String(radius)]);
let enrichmentTimer = null;
let enrichmentAttempts = 0;
function scheduleEnrichmentRefresh() {
    // The 10-second cycle picks up enrichment without separate requests.
    clearTimeout(enrichmentTimer);
}
const busMarkerAnimations = new Map();
const BUS_MARKER_ANIMATION_MS = 4200;
let isLoading = false;
let pinAdjustMode = false;
let searchTimer = null;
let searchController = null;
let currentBuses = [];
let routeNetwork = null, routeHelpers = null, placeSearchHelpers = null;
const placeSearchModule = import('./place-search.mjs?v=3').then(m=>placeSearchHelpers=m).catch(()=>null);
let routeMode = "auto", routeLayerKey = null, routeDirectionHelpers = null;
let routeCatalogPromise = null;
let selectedRouteColor = () => "#E85D26";
let selectedRouteLayer = null;
let favoriteBusIds = new Set(JSON.parse(localStorage.getItem("noidaBusFavorites") || "[]"));

const API_BASE_URL = TRACKER_API;

function recentEstimate(bus, estimate) {
    const origin = estimate?.origin_fix_time;
    const fix = Number(bus?.gps_fix_time);
    const age = Date.now() / 1000 - origin;
    return !bus?.data_stale && !bus?.is_stale && !bus?.snapshot_stale &&
        Number.isFinite(origin) && Number.isFinite(fix) && origin <= fix &&
        age >= 0 && age <= 120 ? estimate : null;
}
function estimateTime(estimate) {
    return new Date(estimate.origin_fix_time * 1000).toLocaleTimeString("en-IN");
}
function getBusFreshness(bus) {
    const rawAge = bus && bus.gps_age_seconds;
    const ageSeconds = rawAge !== undefined && rawAge !== null && rawAge !== ""
        ? Number(rawAge)
        : NaN;
    const hasAge = Number.isFinite(ageSeconds) && ageSeconds >= 0;
    const staleFlag = bus && (
        bus.data_stale === true ||
        bus.data_stale === 1 ||
        String(bus.data_stale).toLowerCase() === "true"
    );
    const stale = Boolean(staleFlag) || (hasAge && ageSeconds > 120);
    const ageLabel = hasAge
        ? ageSeconds < 60
            ? "Updated " + Math.round(ageSeconds) + "s ago"
            : ageSeconds < 3600 ? "Updated " + Math.floor(ageSeconds / 60) + "m ago"
            : ageSeconds < 86400 ? "Updated " + Math.floor(ageSeconds / 3600) + "h ago"
            : "Updated " + Math.floor(ageSeconds / 86400) + "d ago"
        : "GPS timestamp unavailable";
    const sourceLabel = stale
        ? "Last known location"
        : hasAge
        ? "Live GPS"
        : "GPS freshness unknown";

    return {ageSeconds, hasAge, stale, ageLabel, sourceLabel};
}

function hasLiveBusFix(bus) {
    const freshness = getBusFreshness(bus);
    return freshness.hasAge && !freshness.stale && !bus.is_stale && !bus.snapshot_stale &&
        String(bus.vehicle_status || "").toLowerCase() !== "no_signal";
}

function nearbyGpsMessage(buses, radius) {
    const live = buses.filter(hasLiveBusFix).length;
    const count = buses.length;
    const area = count + (count === 1 ? " bus" : " buses") + " within " + radius + " km.";
    if (!live) return "Showing last known positions for " + area;
    if (live < count) return area + " Live GPS for " + live + " of " + count + ".";
    return area + (buses.some(bus => bus.enrichment_status === "pending") ? " Route estimates are updating…" : "");
}

function getBusMovementState(bus) {
    const status = String(bus && bus.vehicle_status || "").toLowerCase();
    const movementStatus = String(bus && bus.movement_status || "").toLowerCase();
    const rawSpeed = bus && bus.speed;
    const speed = rawSpeed !== undefined && rawSpeed !== null && rawSpeed !== ""
        ? Number(rawSpeed)
        : NaN;
    const rawMovement = bus && bus.movement_km;
    const movement = rawMovement !== undefined && rawMovement !== null && rawMovement !== ""
        ? Number(rawMovement)
        : NaN;

    if (status === "no_signal") {
        return "no_signal";
    }

    if (Number.isFinite(speed) && speed >= 5) {
        return "moving";
    }

    if (movementStatus === "moving") {
        return "moving";
    }

    if (status === "stationary") {
        return "stationary";
    }

    if (Number.isFinite(speed) && speed <= 1.5) {
        return "stationary";
    }

    if (Number.isFinite(movement) && movement >= 0.08) {
        return "moving";
    }

    return "unknown";
}

function isBusMoving(bus) {
    return getBusMovementState(bus) === "moving";
}

function compareBusRanking(a, b) {
    const aMoving = isBusMoving(a);
    const bMoving = isBusMoving(b);

    if (aMoving !== bMoving) {
        return aMoving ? -1 : 1;
    }

    const da = Number(a.distance_km);
    const db = Number(b.distance_km);

    return (Number.isFinite(da) ? da : 9999) -
        (Number.isFinite(db) ? db : 9999);
}



function initializeAndroidDownload() {
    const dialog = document.getElementById("androidDownload");
    const button = document.getElementById("appComingSoonBtn");
    if (!dialog || !button || !dialog.showModal) return;
    const skip = dialog.querySelector("#skipInstall");
    const key = "noidaTrackerWarningAcknowledged";
    try { skip.checked = localStorage.getItem(key) === "true"; } catch (_) {}
    function savePreference() {
        try {
            if (skip.checked) localStorage.setItem(key, "true");
            else localStorage.removeItem(key);
        } catch (_) {}
    }
    button.addEventListener("click", () => {
        dialog.showModal();
        window.noidaBusAnalytics?.track?.("android_app_modal_opened", {source:"android_app_button"});
    });
    skip.addEventListener("change", savePreference);
    dialog.addEventListener("click", event => {
        if (event.target === dialog || event.target.closest(".install-close, .install-web")) dialog.close();
    });
    dialog.addEventListener("close", () => {
        if (document.activeElement === document.body) button.focus({preventScroll:true});
    });
    const inApp = /;\s*wv\b|Version\/4\.0.*Mobile Safari/i.test(navigator.userAgent);
    const fromSimple = document.referrer && new URL(document.referrer).origin === location.origin &&
        /^\/simple(?:\.html)?\/?$/.test(new URL(document.referrer).pathname);
    if (!skip.checked && !inApp && !fromSimple && document.documentElement.dataset.reveal !== "normal" && !window.matchMedia("(display-mode: standalone)").matches) dialog.showModal();
}

document.addEventListener(
    "DOMContentLoaded",
    () => {
        initializeMap();
        bindNearbyRoutes();
        initializeRouteCatalog();
        initializeAndroidDownload();

        const locationButton = document.getElementById("locationBtn");
        if (locationButton) {
            locationButton.addEventListener("click", () => getUserLocation("locationBtn"));
        }

        const finderLocationButton = document.getElementById("finderLocationBtn");
        if (finderLocationButton) {
            finderLocationButton.addEventListener("click", () => getUserLocation("finderLocationBtn"));
        }

        const mapLocationButton = document.getElementById("mapLocateBtn");
        if (mapLocationButton) {
            mapLocationButton.addEventListener("click", () => getUserLocation("mapLocateBtn"));
        }



        document
            .getElementById("refreshBtn")
            .addEventListener(
                "click",
                refreshBuses
            );

        document
            .getElementById("retryBtn")
            .addEventListener(
                "click",
                refreshBuses
            );

        document
            .getElementById("radiusSelect")
            .addEventListener(
                "change",
                () => {
                    if (confirmedLocation) {
                        loadNearbyBuses(
                            confirmedLocation
                        );
                    }
                }
            );

        map.on(
            "click",
            event => {
                if (pinAdjustMode) {
                    setLocationMarker(
                        event.latlng.lat,
                        event.latlng.lng
                    );
                    return;
                }

                clearBusSelection();
            }
        );

        map.on("move zoomend resize", positionSelectedBusPanel);
        window.addEventListener("resize", positionSelectedBusPanel, {passive:true});

        initializePlaceSearch();
        initializePinControl();

        const selectedBusClose = document.getElementById("selectedBusClose");
        if (selectedBusClose) selectedBusClose.addEventListener("click", closeSelectedBusPanel);

        const selectedShareBtn = document.getElementById("selectedShareBtn");
        if (selectedShareBtn) {
            selectedShareBtn.addEventListener("click", () => {
                const bus = currentBuses.find(item => String(item.bus_id) === String(selectedBusId));
                if (bus && typeof navigator.share === "function") {
                    const url=location.origin+"/fleet.html?bus="+encodeURIComponent(bus.bus_id);
                    navigator.share({title:"Noida Bus " + bus.bus_id,text:"Track this Noida Electric Bus",url}).catch(error=>{if(error?.name!=="AbortError")uxNotice("Sharing failed. Copy the tracking link: "+url);});
                } else if (bus && navigator.clipboard) {
                    const url = location.origin + "/fleet.html?bus=" + encodeURIComponent(bus.bus_id);
                    navigator.clipboard.writeText(url).then(() => updateLocationMessage("Live bus link copied.")).catch(()=>uxNotice("Could not copy. Tracking link: "+url));
                }
            });
        }

        const selectedFollowBtn = document.getElementById("selectedFollowBtn");
        if (selectedFollowBtn) {
            selectedFollowBtn.addEventListener("click", () => {
                const bus = currentBuses.find(item => String(item.bus_id) === String(selectedBusId));
                if (!bus) return;
                toggleFollowBus(bus.bus_id);
            });
        }

        const shareLocationBtn = document.getElementById("shareLocationBtn");
        if (shareLocationBtn) {
            shareLocationBtn.addEventListener("click", () => {
                const target = confirmedLocation || userLocation;
                if (!target) {
                    updateLocationMessage("Select or detect a location first.");
                    return;
                }
                const url = location.origin + location.pathname + "?lat=" + encodeURIComponent(target.lat) + "&lon=" + encodeURIComponent(target.lon);
                if (navigator.share) {
                    navigator.share({title:"Noida Bus Tracker",text:"Open this map location in Noida Bus Tracker.",url}).catch(() => {});
                } else if (navigator.clipboard) {
                    navigator.clipboard.writeText(url).then(() => updateLocationMessage("Map location link copied."));
                }
            });
        }
    }
);

function initializeMap() {
    map =
        L.map("map").setView(
            [
                28.5355,
                77.3910
            ],
            12
        );

    globalThis.NoidaMapProvider.leaflet(L.tileLayer("https://api.maptiler.com/maps/streets/{z}/{x}/{y}.png?key=", {
            tileSize: 512,
            zoomOffset: -1,
            minZoom: 1,
            maxZoom: 20,
            attribution:
                "&copy; MapTiler &copy; OpenStreetMap contributors"
        }), "https://api.maptiler.com/maps/streets/{z}/{x}/{y}.png?key=", map);
}


function setLocationButtonState(buttonId, state, message) {
    const button = document.getElementById(buttonId);
    if (!button) return;

    window.clearTimeout(button._locationStateTimer);

    const label = button.querySelector(".location-button-label");
    const originalText = button.dataset.originalText || "Use my location";

    button.classList.remove("location-loading", "location-success", "location-error");
    button.disabled = false;

    if (label) label.textContent = originalText;
    else button.textContent = originalText;

    if (state === "loading") {
        button.disabled = true;
        button.classList.add("location-loading");
        return;
    }

    if (state === "success") {
        button.classList.add("location-success");
        button._locationStateTimer = window.setTimeout(() => {
            if (label) label.textContent = "Location found";
            else button.textContent = "Location found";
        }, 1450);
        return;
    }

    if (state === "error") {
        button.classList.add("location-error");
        const errorText = message || "Location unavailable";
        button._locationStateTimer = window.setTimeout(() => {
            if (label) label.textContent = errorText;
            else button.textContent = errorText;
        }, 1200);
    }
}

function getUserLocation(buttonId = "locationBtn") {
    if (!navigator.geolocation) {
        updateLocationMessage("Your browser does not support location access.");
        return;
    }

    const buttons = [
        document.getElementById("locationBtn"),
        document.getElementById("finderLocationBtn"),
        document.getElementById("mapLocateBtn")
    ].filter(Boolean);

    const activeButton = document.getElementById(buttonId);

    buttons.forEach(button => {
        button.disabled = true;
        button.dataset.originalText = button.textContent;
    });

    if (activeButton) {
        activeButton.dataset.originalText = activeButton.textContent;
        if (!activeButton.querySelector(".location-button-label")) {
            if (!activeButton.querySelector(".location-button-label")) {
                const labelNode = document.createElement("span");
                labelNode.className = "location-button-label";
                labelNode.textContent = activeButton.dataset.originalText;
                activeButton.textContent = "";
                activeButton.appendChild(labelNode);
            }
        }
        setLocationButtonState(buttonId, "loading");
    }

    updateLocationMessage("Requesting your current location...");

    navigator.geolocation.getCurrentPosition(
        position => {
            const lat = position.coords.latitude;
            const lon = position.coords.longitude;

            setLocationMarker(lat, lon);
            if (Number.isFinite(position.coords.accuracy) && position.coords.accuracy > 0) {
                gpsAccuracyCircle = L.circle([lat,lon],{radius:position.coords.accuracy,color:'#1769d2',weight:1,fillOpacity:.12,interactive:false}).addTo(map);
                uxNotice('Location found · accuracy approximately '+Math.round(position.coords.accuracy)+' m');
            }
            confirmedLocation = { lat, lon };
            selectedBusId = null;

            const input = document.getElementById("placeSearch");
            if (input) input.value = "";

            const refreshButton = document.getElementById("refreshBtn");
            if (refreshButton) refreshButton.disabled = false;

            const dot = document.getElementById("locationStatusDot");
            if (dot) dot.classList.add("ready");

            updateLocationMessage("Location found. Finding nearby electric buses...");
            loadNearbyBuses(confirmedLocation);
            startAutoRefresh();

            map.setView([lat, lon], 15, { animate: true, duration: 0.5 });
            showAddress(lat, lon);

            buttons.forEach(button => {
                button.disabled = false;
                if (button.id !== buttonId) {
                    button.classList.remove("location-success", "location-loading");
                    button.textContent = button.dataset.originalText || button.textContent;
                }
            });
            setLocationButtonState(buttonId, "success");
            window.setTimeout(() => window.noidaBusAnalytics?.shareDemandFromFix(lat, lon), 0);
        },
        error => {
            console.error("Location error:", error);

            let message = "Unable to get your location.";
            if (error.code === 1) {
                message = "Location permission was denied. Allow location access for this site and try again.";
            } else if (error.code === 2) {
                message = "Your location could not be determined. Check device location services and try again.";
            } else if (error.code === 3) {
                message = "Location request timed out. Try again.";
            }

            updateLocationMessage(message);

            buttons.forEach(button => {
                if (button.id === buttonId) {
                    const errorLabel = error.code === 1 ? "Location denied" : error.code === 2 ? "Location unavailable" : "Try again";
                    if (!button.dataset.originalText) button.dataset.originalText = button.textContent;
                    if (!button.querySelector(".location-button-label")) {
                    if (!button.querySelector(".location-button-label")) {
                        const labelNode = document.createElement("span");
                        labelNode.className = "location-button-label";
                        labelNode.textContent = button.dataset.originalText;
                        button.textContent = "";
                        button.appendChild(labelNode);
                    }
                    }
                    setLocationButtonState(buttonId, "error", errorLabel);
                } else {
                    button.disabled = false;
                    button.classList.remove("location-success", "location-error", "location-loading");
                    button.textContent = button.dataset.originalText || "Use my location";
                }
            });
        },
        {
            enableHighAccuracy: true,
            timeout: 20000,
            maximumAge: 60000
        }
    );
}

function setLocationMarker(
    latitude,
    longitude
) {
    if (gpsAccuracyCircle) {gpsAccuracyCircle.remove();gpsAccuracyCircle=null;}
    if (searchCoverageCircle) {searchCoverageCircle.remove();searchCoverageCircle=null;}
    userLocation = {
        lat: latitude,
        lon: longitude
    };

    confirmedLocation = null;
    selectedBusId = null;

    if (locationMarker) {
        locationMarker.setLatLng(
            [
                latitude,
                longitude
            ]
        );
    } else {
        const icon =
            L.divIcon({
                className: "",
                html:
                    '<div class="location-marker"></div>',
                iconSize: [
                    32,
                    32
                ],
                iconAnchor: [
                    16,
                    16
                ]
            });

        locationMarker =
            L.marker(
                [
                    latitude,
                    longitude
                ],
                {
                    draggable: true,
                    icon: icon
                }
            ).addTo(map);

        locationMarker.dragging.disable();

        locationMarker.on(
            "dragstart",
            event => {
                if (!pinAdjustMode) {
                    locationMarker.dragging.disable();
                }
            }
        );

        locationMarker.on(
            "dragend",
            event => {
                const position =
                    event.target.getLatLng();

                if (gpsAccuracyCircle) {gpsAccuracyCircle.remove();gpsAccuracyCircle=null;}
                uxNotice('Pin moved. Updating nearby buses…');
                userLocation = {
                    lat: position.lat,
                    lon: position.lng
                };

                confirmedLocation = null;
                selectedBusId = null;

                clearBusMarkers();

                document.getElementById(
                    "busList"
                ).innerHTML = "";

                hideAllStates();

                document.getElementById(
                    "busCount"
                ).textContent =
                    "0 buses";

                document.getElementById(
                    "refreshBtn"
                ).disabled = true;

                const refreshButton = document.getElementById("refreshBtn");
                if (refreshButton) refreshButton.disabled = false;
                confirmedLocation = { lat: position.lat, lon: position.lng };
                updateLocationMessage("Pin moved. Finding nearby electric buses...");
                loadNearbyBuses(confirmedLocation);
                startAutoRefresh();
            }
        );
    }

    locationMarker
        .bindPopup(
            pinAdjustMode ? "Drag to adjust location" : "Location selected"
        )
        .openPopup();

    const refreshButton = document.getElementById("refreshBtn");
    if (refreshButton) refreshButton.disabled = !confirmedLocation;
    const dot = document.getElementById("locationStatusDot");
    if (dot) dot.classList.add("ready");
    updateLocationMessage(confirmedLocation ? "Location selected. Finding nearby electric buses..." : "Location selected.");
}

function startAutoRefresh() {
    clearTimeout(refreshInterval);
    refreshInterval = setTimeout(async () => {
        if (confirmedLocation && !isLoading && !document.hidden && !nearbyPolling.remaining()) {
            await loadNearbyBuses(confirmedLocation, true);
        }
        if (confirmedLocation && !document.hidden) startAutoRefresh();
    }, nearbyPolling.delay());
}
document.addEventListener("visibilitychange", () => {
    if (document.hidden) { clearTimeout(refreshInterval); clearTimeout(enrichmentTimer); }
    else if (confirmedLocation) {
        if (!isLoading && !nearbyPolling.remaining()) void loadNearbyBuses(confirmedLocation, true);
        else startAutoRefresh();
    }
});

async function refreshBuses() {
    if (
        !confirmedLocation ||
        isLoading
    ) {
        return;
    }

    const previousSuccess = lastNearbySuccess;
    await loadNearbyBuses(confirmedLocation);
    if (lastNearbySuccess && lastNearbySuccess !== previousSuccess && !lastNearbyFailure) {
        updateLocationMessage("GPS refreshed · " + currentBuses.length + " nearby buses.");
    }
}

async function fetchWithTimeout(resource, options = {}, timeoutMs = 15000) {
    const request = window.NoidaApiConfig?.fetchFleet || fetch;
    // Keep the deadline active while the caller reads the response body.
    if (typeof AbortSignal.timeout === "function") {
        return request(resource, { ...options, signal: AbortSignal.timeout(timeoutMs) });
    }
    const controller = new AbortController();
    setTimeout(() => controller.abort(), timeoutMs);
    return request(resource, { ...options, signal: controller.signal });
}

async function loadNearbyBuses(
    location,
    automaticRefresh = false,
    enrichmentOnly = false
) {
    if (!location || isLoading) return;
    if (nearbyPolling.remaining()) {
        if (!automaticRefresh && lastNearbyFailure) {
            const sameSearch = lastNearbyKey === nearbyKey(location, document.getElementById("radiusSelect").value);
            const retained = sameSearch && currentBuses.length > 0;
            if (!sameSearch && currentBuses.length) displayBuses([]);
            const failure = NoidaTrafficPolling.describeFailure(lastNearbyFailure, {
                online: navigator.onLine, retained, retryMs: nearbyPolling.remaining()
            });
            updateLocationMessage(failure.message);
            if (!retained) showErrorState(failure.message);
        }
        return;
    }

    isLoading = true;
    clearTimeout(enrichmentTimer);
    if (!enrichmentOnly) enrichmentAttempts = 0;

    const radius =
        document.getElementById(
            "radiusSelect"
        ).value;
    if(!automaticRefresh || !searchCoverageCircle) updateCoverage(location,radius);

    const refreshButton =
        document.getElementById(
            "refreshBtn"
        );

    if (!automaticRefresh) {
        refreshButton.disabled = true;
        if (!currentBuses.length) {
            showLoadingState();
            document.querySelector('#loadingState p').textContent = 'Requesting the latest GPS positions…';
        } else {
            updateLocationMessage("Refreshing GPS data… current verified positions remain visible.");
            document.querySelector(".results-section")?.classList.add("is-refreshing");
        }
    }

    refreshButton.classList.add(
        "loading"
    );

    const url =
        `${API_BASE_URL}/api/buses/nearby` +
        `?lat=${encodeURIComponent(
            location.lat
        )}` +
        `&lon=${encodeURIComponent(
            location.lon
        )}` +
        `&radius=${encodeURIComponent(
            radius
        )}` +
        `&_refresh=${Date.now()}`;

    try {
        let data;
        try {
            const response = await fetchWithTimeout(url, { cache: "no-store" }, 19000);
            if (!response.ok) {
                const body = await response.json().catch(() => null);
                if (body?.maintenance === true) { window.location.replace("./maintenance.html"); return; }
                nearbyPolling.observe(response);
                throw NoidaTrafficPolling.responseError(response.status, body);
            }
            data = await response.json();
            if (!Array.isArray(data?.buses)) throw NoidaTrafficPolling.trackerError("invalid_response");
            nearbyPolling.observe(response);
        } catch (nearbyError) {
            if (!NoidaTrafficPolling.shouldFallback(nearbyError)) throw nearbyError;
            if (!automaticRefresh) document.querySelector('#loadingState p').textContent = 'Nearby feed unavailable. Checking the alternate GPS feed…';
            console.error("Nearby API failed; falling back to all-buses API:", nearbyError);
            const fallbackResponse = await fetchWithTimeout(
                API_BASE_URL + "/api/buses?_refresh=" + Date.now(),
                { cache: "no-store" },
                19000
            );
            if (!fallbackResponse.ok) {
                const body = await fallbackResponse.json().catch(() => null);
                if (body?.maintenance === true) { window.location.replace("./maintenance.html"); return; }
                nearbyPolling.observe(fallbackResponse);
                throw NoidaTrafficPolling.responseError(fallbackResponse.status, body);
            }
            const fallbackData = await fallbackResponse.json();
            const allBuses = Array.isArray(fallbackData) ? fallbackData : fallbackData?.buses;
            if (!Array.isArray(allBuses)) throw NoidaTrafficPolling.trackerError("invalid_response");
            nearbyPolling.observe(fallbackResponse);
            const toRadians = value => value * Math.PI / 180;
            const distanceKm = (lat1, lon1, lat2, lon2) => {
                const dLat = toRadians(lat2 - lat1);
                const dLon = toRadians(lon2 - lon1);
                const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRadians(lat1)) * Math.cos(toRadians(lat2)) * Math.sin(dLon / 2) ** 2;
                return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
            };
            data = {
                buses: allBuses.filter(bus => {
                    const lat = Number(bus.latitude);
                    const lon = Number(bus.longitude);
                    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return false;
                    const distance = distanceKm(location.lat, location.lon, lat, lon);
                    if (distance > Number(radius)) return false;
                    bus.distance_km = Math.round(distance * 100) / 100;
                    return true;
                }),
                count: 0,
                total_buses: allBuses.length,
                data_stale: fallbackData.data_stale === true,
                enrichment_pending: fallbackData.enrichment_pending === true
            };
            data.count = data.buses.length;
            console.warn("Using client-side nearby filtering fallback.", {total: data.total_buses, nearby: data.count});
        }
        if (!automaticRefresh) document.querySelector('#loadingState p').textContent = 'Checking returned GPS fixes and matching nearby electric buses…';
        const { eligibleBus } = await import("./fleet-motion.mjs");
        data.buses = (data.buses || []).filter(bus => eligibleBus(bus) && NoidaTrafficPolling.busVisible(bus));
        if (data.data_stale) data.buses = data.buses.map(bus => ({...bus, data_stale: true}));
        data.count = data.buses.length;
        if (!confirmedLocation || confirmedLocation.lat !== location.lat || confirmedLocation.lon !== location.lon || String(document.getElementById("radiusSelect").value) !== String(radius)) return;
        lastNearbyKey = nearbyKey(location, radius);
        lastNearbySuccess = new Date();
        lastNearbyFailure = null;
        displayBuses(data.buses);
        scheduleEnrichmentRefresh(data.buses.some(bus => bus.enrichment_status === "pending"), location, radius);

        updateLastRefreshed();

        if (data.count === 0 && data.total_buses === 0) {
            updateLocationMessage("No local electric buses are currently present in the live feed. The feed may be temporarily empty.");
        } else if (data.count === 0) {
            updateLocationMessage(`No Noida or Greater Noida electric depot buses were found within ${radius} km.`);
        } else {
            updateLocationMessage(nearbyGpsMessage(data.buses, radius));
        }

    } catch (error) {
        console.error(
            "Failed to load buses:",
            error
        );

        if (!nearbyPolling.remaining()) nearbyPolling.fail();
        if (!confirmedLocation || nearbyKey(confirmedLocation, document.getElementById("radiusSelect").value) !== nearbyKey(location, radius)) return;
        lastNearbyFailure = error;
        const sameSearch = lastNearbyKey === nearbyKey(location, radius);
        const retained = sameSearch && currentBuses.some(bus => NoidaTrafficPolling.busVisible(bus));
        if (retained) {
            displayBuses(currentBuses.map(bus => ({...bus, data_stale: true, is_stale: true,
                snapshot_stale: true, prediction_applied: false, prediction_available: false,
                forecast_3m_available: false, forecast_3m: null, movement_is_current: false,
                movement_label: "Last known movement", heading: null, gps_heading: null})));
        } else if (currentBuses.length) {
            displayBuses([]);
        }
        const failure = NoidaTrafficPolling.describeFailure(error, {
            online: navigator.onLine, retained, retryMs: nearbyPolling.remaining()
        });
        document.getElementById("lastRefreshed").textContent = retained && lastNearbySuccess
            ? "Last successful check: " + lastNearbySuccess.toLocaleTimeString("en-IN")
            : "Live data unavailable";
        updateLocationMessage(failure.message);
        if (!retained) showErrorState(failure.message);
    } finally {
        isLoading = false;

        refreshButton.classList.remove("loading");
        document.querySelector(".results-section")?.classList.remove("is-refreshing");
        refreshButton.disabled = !confirmedLocation;
        if (confirmedLocation) startAutoRefresh();
    }
}

const BUS_PAGE_SIZE = 10;
let cardLimit = BUS_PAGE_SIZE;
let cardSearch = null;

function displayBuses(buses) {
    const now = Date.now();
    buses = (buses || []).filter(bus => NoidaTrafficPolling.busVisible(bus, now)).map(bus => ({...bus, _visibilityDeadline: NoidaTrafficPolling.busVisibilityDeadline(bus, now)}));
    const visibleIds = new Set(buses.map(bus => String(bus.bus_id)));
    busMarkers = busMarkers.filter(marker => {
        if (visibleIds.has(String(marker.busId))) return true;
        const animation = busMarkerAnimations.get(marker.busId);
        if (animation) cancelAnimationFrame(animation.frame);
        busMarkerAnimations.delete(marker.busId);
        marker.remove();
        return false;
    });
    if (selectedBusId && !visibleIds.has(String(selectedBusId))) { selectedBusId = null; updateSelectedBusPanel(null); }
    if (followedBusId && !visibleIds.has(String(followedBusId))) followedBusId = null;
    const resultsSection = document.querySelector(".results-section");
    if (resultsSection) {
        resultsSection.classList.remove("is-loading");
        resultsSection.classList.remove("is-empty");
    }

    const busList = document.getElementById("busList");
    const busCount = document.getElementById("busCount");

    buses = (buses || []).slice().sort((a, b) => {
        if (selectedBusId) {
            const aSelected = String(a.bus_id) === String(selectedBusId);
            const bSelected = String(b.bus_id) === String(selectedBusId);

            if (aSelected && !bSelected) return -1;
            if (!aSelected && bSelected) return 1;
        }

        return compareBusRanking(a, b);
    });

    window.noidaMergeServerHistory?.(buses);
    currentBuses = buses.slice();
    busCount.textContent = buses.length + (buses.length===1 ? " bus" : " buses");
    hideAllStates();
    // Keep the same bus under the reader's finger when polling reorders results.
    const phoneList = matchMedia("(max-width:850px)").matches;
    const anchorY = document.querySelector(".finder-jumps")?.getBoundingClientRect().bottom || 0;
    const anchor = phoneList && busList.getBoundingClientRect().top < anchorY
        ? document.elementFromPoint(innerWidth / 2, Math.ceil(anchorY) + 12)?.closest(".bus-card")
        : null;
    const anchorTop = anchor?.getBoundingClientRect().top;
    const existingCards = new Map(
        Array.from(busList.querySelectorAll(".bus-card")).map(card => [
            card.id,
            card
        ])
    );

    if (!buses.length) {
        clearBusMarkers();
        busList.replaceChildren();
        showEmptyState();
        highlightSelectedRoute(null);
        return;
    }

    // Keep the whole marker layer, but limit expensive card construction.
    const search = lastNearbyKey;
    if (search !== cardSearch) {
        cardSearch = search;
        cardLimit = BUS_PAGE_SIZE;
    }
    busList.dataset.total = String(buses.length);
    const more = document.getElementById("moreBuses");
    more.hidden = buses.length <= cardLimit;
    if (!more.hidden) {
        more.textContent = "Show " + Math.min(BUS_PAGE_SIZE, buses.length - cardLimit)
            + " more · " + cardLimit + " of " + buses.length;
        more.onclick = () => {
            const firstNew = cardLimit;
            cardLimit += BUS_PAGE_SIZE;
            displayBuses(currentBuses);
            const first = busList.children[firstNew];
            if (first) {
                first.tabIndex = -1;
                first.focus({preventScroll:true});
                first.scrollIntoView({block:"nearest", behavior:uxReducedMotion() ? "instant" : "smooth"});
            }
        };
    }
    cardSizes?.disconnect();
    const nextIds = new Set();

    buses.forEach((bus, index) => {
        bus._rank = index + 1;
        updateOrCreateBusMarker(bus);
        if (index >= cardLimit) return;
        nextIds.add(String(bus.bus_id));
        const existing = existingCards.get("bus-card-" + bus.bus_id);
        const expanded = existing?.querySelector(".ride-details")?.open;
        if (existing) existing.remove();
        const card = createBusCard(bus, index, expanded, existing?.querySelector(".journey-earlier")?.open);
        cardSizes?.observe(card);
    });

    Array.from(existingCards.values()).forEach(card => {
        if (!nextIds.has(String(card.dataset.busId || ""))) card.remove();
    });

    if (selectedBusId) highlightBus(selectedBusId);
    if (anchor && busList.contains(document.getElementById(anchor.id))) {
        const shift = document.getElementById(anchor.id).getBoundingClientRect().top - anchorTop;
        if (Math.abs(shift) > 1) window.scrollBy({top:shift,behavior:"instant"});
    }
    highlightSelectedRoute(currentBuses.find(b=>String(b.bus_id)===String(selectedBusId)));
    if (followedBusId && map) {
        const followedBus = currentBuses.find(item => String(item.bus_id) === String(followedBusId));
        if (followedBus) {
            const pos = getBusDisplayPosition(followedBus);
            if (Number.isFinite(pos.latitude) && Number.isFinite(pos.longitude)) {
                map.panTo([pos.latitude, pos.longitude], { animate: true, duration: 0.35 });
            }
        }
    }
}

// Local expiry also works during API outages and backoff, without network calls.
function pruneExpiredBuses() {
    const visible = currentBuses.filter(bus => NoidaTrafficPolling.busVisible(bus));
    if (visible.length !== currentBuses.length) displayBuses(visible);
    else if(routeMode==="auto"&&selectedBusId)highlightSelectedRoute(currentBuses.find(b=>String(b.bus_id)===String(selectedBusId)));
}
setInterval(() => {
    if (!document.hidden) pruneExpiredBuses();
    document.querySelectorAll(".journey-preview[data-expires]").forEach(strip=>{
        if (lastNearbyFailure || Date.now()>=Number(strip.dataset.expires))
            strip.dispatchEvent(new Event("gpsdelay"));
    });
}, 1000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) pruneExpiredBuses(); });

function getBusDisplayPosition(bus) {
    const predictedLatitude = Number(bus.display_latitude);
    const predictedLongitude = Number(bus.display_longitude);

    if (
        bus.prediction_applied &&
        Number.isFinite(predictedLatitude) &&
        Number.isFinite(predictedLongitude)
    ) {
        return {
            latitude: predictedLatitude,
            longitude: predictedLongitude
        };
    }

    return {
        latitude: Number(bus.latitude),
        longitude: Number(bus.longitude)
    };
}

let journeyTools, journeyLoad;
function loadJourneyTools() {
    return journeyLoad ??= import("./journey.mjs").then(module=>journeyTools=module)
        .catch(()=>{ journeyLoad=null; });
}
function liveDirection(bus) {
    if (!routeNetwork || !routeDirectionHelpers || !bus) return null;
    const fresh=getBusFreshness(bus);
    return routeDirectionHelpers.busDirection(routeNetwork,reportedRoute(bus),{pathId:bus.route_path_id,confidence:bus.route_confidence,fresh:fresh.hasAge&&!fresh.stale&&routeDirectionHelpers.directionIsFresh(bus._visibilityDeadline)&&!bus.snapshot_stale&&!bus.is_stale&&!lastNearbyFailure,moving:getBusMovementState(bus)==="moving",ambiguous:String(bus.destination_confidence).toLowerCase()==="unknown",pending:bus.enrichment_status==="pending"});
}

function journeyDirection(bus) {
    if (!journeyTools || !routeNetwork || lastNearbyFailure ||
        !routeDirectionHelpers.directionIsFresh(bus._visibilityDeadline) ||
        getBusMovementState(bus)!=="moving" || getBusFreshness(bus).stale ||
        bus.snapshot_stale || bus.is_stale) return null;
    return liveDirection(bus) || journeyTools.matchedDirection(routeNetwork,bus);
}

function animateBusMarker(marker, bus) {
    const targetPosition = getBusDisplayPosition(bus);
    const target = L.latLng(targetPosition.latitude, targetPosition.longitude);
    const from = marker.getLatLng();
    const previous = marker.lastBus;
    marker.lastBus = bus;
    const state = busMarkerAnimations.get(marker.busId);
    if (state?.frame) cancelAnimationFrame(state.frame);
    busMarkerAnimations.delete(marker.busId);
    const seconds = Number(bus.gps_fix_time) - Number(previous?.gps_fix_time);
    const metres = map.distance(from,target);
    const safe = !document.hidden && !uxReducedMotion() && seconds>0 && seconds<=120 &&
        metres>5 && metres/seconds<=25 && (previous.route_path_id || previous.matched_route_id)===(bus.route_path_id || bus.matched_route_id) &&
        !previous.prediction_applied && !bus.prediction_applied &&
        !previous.snapshot_stale && !previous.is_stale && !getBusFreshness(previous).stale;
    const leg = safe && journeyTools?.roadLeg([from.lng,from.lat],[target.lng,target.lat],journeyDirection(bus));
    if (!leg) {
        marker.setLatLng(target);
        return;
    }
    const startedAt = performance.now();
    const tick = now => {
        const progress = document.hidden || uxReducedMotion() ? 1 :
            Math.max(0,Math.min(1,(now-startedAt)/BUS_MARKER_ANIMATION_MS));
        const [lon,lat] = journeyTools.roadPoint(leg,progress);
        marker.setLatLng([lat,lon]);
        if (String(selectedBusId || "") === String(marker.busId || "")) positionSelectedBusPanel();

        if (progress < 1) {
            const frame = requestAnimationFrame(tick);
            busMarkerAnimations.set(marker.busId, {frame});
        } else {
            busMarkerAnimations.delete(marker.busId);
        }
    };

    const frame = requestAnimationFrame(tick);
    busMarkerAnimations.set(marker.busId, {frame});
}

function updateOrCreateBusMarker(bus) {
    const existing = busMarkers.find(
        item => String(item.busId) === String(bus.bus_id)
    );

    if (!existing) {
        createBusMarker(bus);
        return;
    }

    animateBusMarker(existing, bus);

    if (Number.isFinite(Number(bus.heading))) {
        const body = document.getElementById("marker-" + bus.bus_id)?.querySelector(".bus-body");
        if (body) body.style.transform = "rotate(" + Number(bus.heading) + "deg)";
    }

    const markerNode = document.getElementById("marker-" + bus.bus_id);
    if (markerNode) {
        const fixTime = Number(bus.gps_fix_time);
        if (bus.gps_fix_time != null && Number.isFinite(fixTime) && Number.isFinite(existing.uxFixTime) && fixTime > existing.uxFixTime && !getBusFreshness(bus).stale && !uxReducedMotion()) {
            markerNode.animate?.([{filter:'brightness(1)'},{filter:'brightness(1.5)'},{filter:'brightness(1)'}],{duration:450});
        }
        if (bus.gps_fix_time != null && Number.isFinite(fixTime)) existing.uxFixTime=fixTime;
        markerNode.classList.toggle('ux-stale',getBusFreshness(bus).stale);
        markerNode.classList.remove("confidence-high", "confidence-medium", "confidence-low");
        markerNode.classList.add("confidence-" + String(bus.position_confidence || "medium").toLowerCase());
    }
}

function createBusMarker(bus) {
    const position = getBusDisplayPosition(bus);
    const confidenceClass = String(bus.position_confidence || "medium").toLowerCase();
    const icon = L.divIcon({
        className: "",
        html: `
            <div class="bus-marker confidence-${escapeHtml(confidenceClass)}" id="marker-${bus.bus_id}" aria-label="Bus ${bus.bus_id}">
                <span class="bus-body">
                    <i class="bus-window"></i>
                    <b class="bus-wheel wheel-left"></b>
                    <b class="bus-wheel wheel-right"></b>
                </span>
            </div>
        `,
        iconSize: [54, 54],
        iconAnchor: [27, 27]
    });

    const marker = L.marker(
        [position.latitude, position.longitude],
        { icon: icon }
    ).addTo(map);

    marker.on("click", event => {
        L.DomEvent.stopPropagation(event);
        selectBus(bus.bus_id, "marker");
    });

    marker.busId = bus.bus_id;
    marker.lastBus = bus;
    if (bus.gps_fix_time != null && Number.isFinite(Number(bus.gps_fix_time))) marker.uxFixTime=Number(bus.gps_fix_time);
    document.getElementById('marker-'+bus.bus_id)?.classList.toggle('ux-stale',getBusFreshness(bus).stale);
    busMarkers.push(marker);
}

// Size the desktop results viewport to the tallest rendered card. A single
// observer also covers late action buttons, font changes and earlier stops.
const cardSizes = typeof ResizeObserver==="undefined" ? null : new ResizeObserver(()=>{
    const list = document.getElementById("busList");
    if (!list) return;
    const cards = [...list.querySelectorAll(".bus-card")];
    if (cards.length<2 || matchMedia("(max-width:850px)").matches) return;
    const room = Math.max(...cards.map(card=>card.offsetHeight))+24;
    list.style.setProperty("--card-room",room+"px");
});

function createBusCard(bus, rankIndex = 0, expanded = false, earlier = false) {
    const card = document.createElement("div");
    card.className = "bus-card rank-" + Math.min(rankIndex + 1, 3);
    card.style.animationDelay = Math.min(rankIndex * 35, 400) + "ms";
    card.id = "bus-card-" + bus.bus_id;
    card.dataset.busId = String(bus.bus_id || "");


    const movementState = getBusMovementState(bus);
    const freshness = getBusFreshness(bus);
    const lost = movementState === "no_signal";
    const old = lost || freshness.stale || bus.snapshot_stale === true || bus.is_stale === true;
    const state = lost ? "offline" : old ? "delayed" : movementState;
    card.dataset.moving = String(movementState === "moving");
    card.dataset.state = state;
    const status = {moving:"Moving", stationary:"Stationary", offline:"No signal",
        delayed:"GPS delayed", unknown:"Status unknown"}[state];
    const route = reportedRoute(bus);
    const place = String(currentBusPlace(bus) || "").replace(/, Noida \/ Greater Noida$/i, "");
    const bearing = String(bus.direction || "").trim();
    const direction = /^(moving|stationary|unknown|direction unavailable|no signal)$/i.test(bearing) ? "" : bearing;
    function reading(value) {
        return value != null && String(value).trim() && Number.isFinite(Number(value)) && Number(value)>=0
            ? Number(value) : null;
    }
    const distance = reading(bus.distance_km);
    const speed = reading(bus.speed);
    const distanceText = distance === null ? "—" : distance < 1
        ? Math.round(distance * 1000) + " m" : distance.toFixed(2) + " km";
    const speedText = speed === null ? "—" : Number(speed.toFixed(1)) + " km/h";
    card.dataset.distance = String(distance ?? 9999);

    const rawMovement = bus && bus.movement_km;
    const movement = rawMovement !== undefined && rawMovement !== null && rawMovement !== "" ? Number(rawMovement) : NaN;
    const rawHistory = bus && bus.history_minutes;
    const history = rawHistory !== undefined && rawHistory !== null && rawHistory !== "" ? Number(rawHistory) : NaN;
    const movementHtml = Number.isFinite(movement) && movement >= 0 && Number.isFinite(history) && history > 0
        ? "<span class='bus-meta'>Movement " + movement.toFixed(2) + " km / " + history.toFixed(1) + " min</span>"
        : "";

    const nextStop = String(bus && (bus.likely_next_stop || bus.likely_towards) || "").trim();
    const routeMatched = Boolean(bus && (bus.route_path_id || bus.route_id) && nextStop && bus.route_confidence);
    const showNext = !old && nextStop && !/unknownroute|^unknown$|unavailable/i.test(nextStop) &&
        nextStop.toLowerCase() !== place.replace(/^near /i,"").toLowerCase();
    const lastPassedStop = String(bus && (bus.last_passed_stop || bus.last_stop) || "").trim();
    const lastStopHtml = lastPassedStop && !/not enough route history|unknownroute|^unknown$/i.test(lastPassedStop)
        ? "<div class='bus-terminal-stop'><small>PREVIOUS ROUTE LOCATION</small><strong>" + escapeHtml(lastPassedStop) + "</strong></div>"
        : "";
    const etaValue = String(bus && bus.eta_label || "").trim();
    const etaNumeric = reading(bus.eta_minutes);
    const etaLabel = /disabled/i.test(etaValue)
        ? "ETA unavailable while estimates refresh"
        : etaValue || (String(bus && bus.eta_status || "").toLowerCase() === "arriving"
            ? "Arriving soon"
            : Number.isFinite(etaNumeric)
            ? "Estimated arrival ~" + Math.round(etaNumeric) + " min"
            : "ETA unavailable");
    const historyCount = Number(bus && bus.history_points_used);
    const historyHtml = Number.isFinite(historyCount) && historyCount > 0
        ? "<span class='bus-meta'>History " + Math.round(historyCount) + " recent points</span>"
        : "";
    const previousRoute = recentEstimate(bus, bus.previous_route_estimate);
    const previousForecast = recentEstimate(bus, bus.previous_forecast_3m);
    const pendingLabel = previousRoute ? "Previous route estimate: " + previousRoute.next_stop + " · " + estimateTime(previousRoute) + " · updating" : "Route estimates updating…";
    const etaHtml = /unavailable/i.test(etaLabel) ? "" : "<p class='updated bus-eta'>" + escapeHtml(bus.enrichment_status === "pending" ? pendingLabel : etaLabel) + "</p>";
    const forecastHtml = (bus.forecast_3m_available === true ? "<p class='updated'>3-minute ML forecast available · select bus for details</p>" : previousForecast ? "<p class='updated'>Previous ML forecast · " + escapeHtml(estimateTime(previousForecast)) + " · awaiting valid current estimate</p>" : "<p class='updated'>ML forecast unavailable for current GPS fix</p>");

    const id = escapeHtml(bus.bus_id || "Unknown bus");
    const saved = isFavoriteBus(bus.bus_id);
    const age = freshness.hasAge ? freshness.ageLabel : "GPS time unknown";
    const nextLabel = routeMatched ? (/^(high|medium)$/i.test(String(bus.route_confidence)) ? "Likely next stop" : "Possible next stop") : "Likely towards";
    const locationLabel = old ? "Last known location" : "Current location";
    const sector = escapeHtml(place || "Location unavailable");
    const showEta = movementState==="moving" && !old && bus.enrichment_status !== "pending" && !/unavailable|unknown|disabled/i.test(etaLabel);
    card.innerHTML = `
        <div class="ride-head">
            <button type="button" class="bus-select-title" aria-label="Select bus ${id}">
                <svg class="ride-icon" viewBox="0 0 24 24" aria-hidden="true">
                    <rect x="5" y="3" width="14" height="16" rx="3"/>
                    <path d="M5 7h14M5 13h14M8 19v2m8-2v2M9 16h.5m5 0h.5"/>
                </svg>
                <span>${id}</span>
            </button>
            <span class="ride-state">${status}</span>
            <button type="button" class="favorite-button${saved ? " is-favorite" : ""}" aria-pressed="${saved}"
                aria-label="${saved ? "Remove bus " + id + " from favourites" : "Save bus " + id + " to favourites"}">
                <svg width="19" height="19" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v17l-6-4-6 4Z"/></svg>
            </button>
        </div>
        ${route ? '<div class="ride-route">Route ' + escapeHtml(route) + '</div>' : ""}
        <div class="ride-body">
            <div class="ride-places">
                <div class="ride-point"><small>${locationLabel}</small><strong>${sector}</strong></div>
                ${showNext ? `<div class="ride-point"><small>${nextLabel}</small><strong>${escapeHtml(nextStop)}</strong></div>` : ""}
            </div>
            <div class="ride-readings">
                <small>${old ? "Last distance" : "Distance"}</small>
                <strong>${distanceText}</strong>
                <span>${old ? "Last speed<br>" : ""}${speedText}</span>
            </div>
        </div>
        ${showEta ? '<div class="ride-arrival">' + escapeHtml(etaLabel) + '</div>' : ""}
        <details class="ride-details" ${expanded ? "open" : ""}>
            <summary><span>${escapeHtml(age)}</span><span>Trip details</span></summary>
            <div class="ride-extra">
                <span class="bus-rank">#${rankIndex+1}</span>
                <span>${old ? "Last known location" : escapeHtml(freshness.sourceLabel)}</span>
                ${direction ? '<span>' + (old ? "Last heading" : "Heading") + " · " + escapeHtml(direction) + '</span>' : ""}
                ${lastStopHtml}${movementHtml}${historyHtml}
                ${old || showEta ? "" : etaHtml}
                ${old ? "" : forecastHtml}
            </div>
        </details>`;

    const details = card.querySelector(".ride-details");
    async function setupJourney() {
        if (!details) return;
        await Promise.all([initializeRouteCatalog(), loadJourneyTools()]);
        if (!details.isConnected || !journeyTools) return;
        let strip, panel;
        function draw() {
            const delayed = old || lastNearbyFailure ||
                !routeDirectionHelpers?.directionIsFresh(bus._visibilityDeadline);
            const trip = journeyTools.busTimeline(routeNetwork,bus,delayed?"Last known":status,details.open);
            card.nextEstimate=trip.rows[trip.next] || trip.approach;
            if (card.nextEstimate) {
                card.querySelector(".ride-arrival")?.remove();
                card.querySelector(".bus-eta")?.remove();
            }
            const hint = journeyTools.preview(trip,showNext && nextStop===trip.rows[trip.next]?.name);
            if (!delayed) {
                hint.dataset.expires = bus._visibilityDeadline - 3480000;
                hint.addEventListener("gpsdelay",draw,{once:true});
            } else card.querySelector(".ride-arrival")?.remove();
            strip?.remove();
            strip = hint;
            details.before(strip);
            earlier = panel?.querySelector(".journey-earlier")?.open ?? earlier;
            panel?.remove();
            if (details.open) {
                panel = journeyTools.timeline(trip,trip.direction);
                const history = panel.querySelector(".journey-earlier");
                if (history) history.open = earlier;
                details.querySelector("summary").after(panel);
            }
        }
        details.addEventListener("toggle",draw);
        draw();
    }
    setupJourney();
    const openBus = () => {
        details.open = !details.open;
        if (details.open) selectBus(bus.bus_id, "card");
    };
    // Keep the reader at the timeline when they use its own disclosure.
    details?.querySelector("summary")?.addEventListener("click", () => {
        if (!details.open) selectBus(bus.bus_id, "details");
    });
    const titleButton = card.querySelector(".bus-select-title");
    if (titleButton) {
        titleButton.addEventListener("click", event => {
            event.stopPropagation();
            openBus();
        });
    }
    const favButton = card.querySelector(".favorite-button");
    if (favButton) {
        favButton.addEventListener("click", event => {
            event.stopPropagation();
            toggleFavoriteBus(bus.bus_id);
        });
    }
    card.addEventListener("click", event => {
        if (event.target.closest("button, a, input, select, details")) return;
        openBus();
    });

    document.getElementById("busList").appendChild(card);
    return card;
}

function selectBus(busId, source = "card") {
    selectedBusId = busId;
    if (!document.getElementById("bus-card-" + busId) && currentBuses.some(b => String(b.bus_id) === String(busId))) {
        displayBuses(currentBuses);
    }

    const list = document.getElementById("busList");
    const selectedCard = document.getElementById("bus-card-" + busId);

    if (source !== "details" && selectedCard && list && list.firstElementChild !== selectedCard) {
        list.prepend(selectedCard);
    }

    document.querySelectorAll(".bus-card").forEach(card => {
        card.classList.toggle("selected", card.id === "bus-card-" + busId);
    });

    document.querySelectorAll(".bus-card").forEach((card, index) => {
        const rank = card.querySelector(".bus-rank");
        if (rank) rank.textContent = "#" + (index + 1);
    });

    document.querySelectorAll(".bus-marker").forEach(marker => {
        marker.classList.remove("selected");
    });

    const selectedMarker = document.getElementById("marker-" + busId);
    if (selectedMarker) selectedMarker.classList.add("selected");

    const bus = currentBuses.find(item => String(item.bus_id) === String(busId));
    updateSelectedBusPanel(bus);
    if (bus && map && source !== "refresh") {
        const position = getBusDisplayPosition(bus);
        if (Number.isFinite(position.latitude) && Number.isFinite(position.longitude)) {
            const target = [position.latitude, position.longitude];
            const options = {animate:!uxReducedMotion(),duration:.3};
            if (source === "card" || source === "details") {
                if (followedBusId && String(followedBusId)!==String(busId)) toggleFollowBus(null);
                map.setView(target, Math.max(15, map.getZoom()), options);
            } else {
                map.panTo(target, options);
            }
        }
    }
    highlightSelectedRoute(bus);

    if (source === "refresh" || source === "details") return;
    if (matchMedia("(max-width:850px)").matches) {
        if (source === "card") document.getElementById("nearby-map")?.scrollIntoView({
            behavior: uxReducedMotion() ? "instant" : "smooth", block:"start"
        });
        return;
    }
    if (selectedCard) {
        selectedCard.scrollIntoView({behavior:uxReducedMotion()?"auto":"smooth",block:"nearest"});
        if(!uxReducedMotion()) selectedCard.animate?.([{opacity:.65},{opacity:1}],{duration:220});
    }
}

function clearBusSelection() {
    selectedBusId = null;
    updateSelectedBusPanel(null);
    highlightSelectedRoute(null);

    document.querySelectorAll(".bus-card.selected").forEach(card => {
        card.classList.remove("selected");
    });

    document.querySelectorAll(".bus-marker.selected").forEach(marker => {
        marker.classList.remove("selected");
    });

    const list = document.getElementById("busList");
    if (list) {
        const cards = Array.from(list.querySelectorAll(".bus-card"));

        cards.sort((a, b) => {
            const aDistance = Number(a.dataset.distance);
            const bDistance = Number(b.dataset.distance);
            const aMoving = a.dataset.moving === "true";
            const bMoving = b.dataset.moving === "true";

            if (aMoving !== bMoving) return aMoving ? -1 : 1;

            return (Number.isFinite(aDistance) ? aDistance : 9999) -
                (Number.isFinite(bDistance) ? bDistance : 9999);
        });

        cards.forEach((card, index) => {
            list.appendChild(card);
            const rank = card.querySelector(".bus-rank");
            if (rank) rank.textContent = `#${index + 1}`;
        });
    }
}

function highlightBus(busId) {
    selectBus(busId, "refresh");
}

function createPopupContent(bus) {
    const movementState = getBusMovementState(bus);
    const freshness = getBusFreshness(bus);
    const rawSpeed = bus && bus.speed;
    const popupSpeed = rawSpeed !== undefined && rawSpeed !== null && rawSpeed !== ""
        ? Number(rawSpeed)
        : NaN;
    const rawMovement = bus && bus.movement_km;
    const popupMovement = rawMovement !== undefined && rawMovement !== null && rawMovement !== ""
        ? Number(rawMovement)
        : NaN;
    const rawHistory = bus && bus.history_minutes;
    const historyMinutes = rawHistory !== undefined && rawHistory !== null && rawHistory !== ""
        ? Number(rawHistory)
        : NaN;

    const nextStop = String(bus.likely_next_stop || bus.likely_towards || "").trim();
    const lastPassedStop = String(bus.last_passed_stop || bus.last_stop || "").trim();
    const routeMatched = Boolean(nextStop && (bus.route_path_id || bus.route_id) && bus.route_confidence);

    let movementText = "Direction unavailable";
    if (movementState === "moving") {
        movementText = routeMatched
            ? "Moving towards " + escapeHtml(nextStop)
            : "Currently moving" + (bus.direction && !/^(moving|stationary|unknown)$/i.test(String(bus.direction)) ? " " + escapeHtml(String(bus.direction)) : "");
    } else if (movementState === "no_signal") {
        const towards = bus.likely_towards || bus.direction;
        movementText = towards
            ? "Last known movement towards " + escapeHtml(String(towards)) + " · No signal"
            : "No signal";
    } else if (movementState === "stationary") {
        movementText = freshness.stale ? "Last known stationary" : "Stationary";
    }

    const speedText = Number.isFinite(popupSpeed)
        ? (Number.isInteger(popupSpeed) ? String(popupSpeed) : popupSpeed.toFixed(1)) + " km/h"
        : "Unavailable";
    const rawLatitude = bus && bus.latitude;
    const rawLongitude = bus && bus.longitude;
    const latitude = rawLatitude !== undefined && rawLatitude !== null && rawLatitude !== "" ? Number(rawLatitude) : NaN;
    const longitude = rawLongitude !== undefined && rawLongitude !== null && rawLongitude !== "" ? Number(rawLongitude) : NaN;
    const coordinates = Number.isFinite(latitude) && Number.isFinite(longitude)
        ? latitude.toFixed(5) + ", " + longitude.toFixed(5)
        : "Unavailable";
    const locationText = currentBusPlace(bus);
    const rawDistance = bus && bus.distance_km;
    const distanceValue = rawDistance !== undefined && rawDistance !== null && rawDistance !== "" ? Number(rawDistance) : NaN;
    const distanceText = Number.isFinite(distanceValue)
        ? distanceValue.toFixed(2) + " km away"
        : "Unavailable";
    const movementStats = Number.isFinite(popupMovement) && popupMovement >= 0 && Number.isFinite(historyMinutes) && historyMinutes > 0
        ? "<br>Movement: " + popupMovement.toFixed(2) + " km in " + historyMinutes.toFixed(1) + " min"
        : "";
    const historyPoints = Number(bus.history_points_used);
    const historySummary = Number.isFinite(historyPoints) && historyPoints > 1
        ? "<br>History: " + Math.round(historyPoints) + " recent points"
        : "";
    const lastStopLine = lastPassedStop && !/not enough route history|unknownroute|^unknown$/i.test(lastPassedStop)
        ? "<br>Previous route location: " + escapeHtml(lastPassedStop)
        : "";
    const nextStopLine = nextStop && !/unknownroute|^unknown$/i.test(nextStop)
        ? "<br>Upcoming route location: " + escapeHtml(nextStop) + (routeMatched ? "" : " · unconfirmed")
        : "<br>Upcoming route location: Not route-matched yet";
    const etaLine = "<br>ETA: " + escapeHtml(String(bus.eta_label || "Unavailable").replace(/^ETA:\s*/i, ""));
    const previousForecast = recentEstimate(bus, bus.previous_forecast_3m);
    const forecast = bus.forecast_3m;
    const forecastLine = forecast && Number.isFinite(Number(forecast.latitude)) && Number.isFinite(Number(forecast.longitude))
        ? "<br>Model forecast (~3 min): " + Number(forecast.latitude).toFixed(5) + ", " + Number(forecast.longitude).toFixed(5) + " · " + escapeHtml(forecast.model_type || "ML model")
        : previousForecast && Number.isFinite(previousForecast.latitude) && Number.isFinite(previousForecast.longitude)
        ? "<br>Previous ML estimate: " + previousForecast.latitude.toFixed(5) + ", " + previousForecast.longitude.toFixed(5) + " · GPS " + escapeHtml(estimateTime(previousForecast))
        : "";
    const statusText = freshness.stale
        ? "Location update delayed"
        : movementState === "moving"
        ? "Moving"
        : movementState === "stationary"
        ? "Stationary"
        : movementState === "no_signal"
        ? "No signal"
        : "Movement status unavailable";

    return `
        <strong>${escapeHtml(bus.bus_id || "Unknown Bus")}</strong>
        <br><br>
        <span class="bus-inline-icon" aria-hidden="true"><svg viewBox="0 0 24 24" focusable="false"><path d="M5 5.5h14a2 2 0 0 1 2 2v8.5a2 2 0 0 1-2 2h-1v1.5a1.5 1.5 0 0 1-3 0V18H9v1.5a1.5 1.5 0 0 1-3 0V18H5a2 2 0 0 1-2-2V7.5a2 2 0 0 1 2-2Z"></path><path d="M6 8h12v4H6z"></path><circle cx="7" cy="15.5" r="1.2"></circle><circle cx="17" cy="15.5" r="1.2"></circle></svg></span> ${movementText}
        <br>
        ${bus.nearby_place_source === "gps_depot" ? "Location" : "Currently near"}: ${escapeHtml(locationText)}
        <br>
        GPS fix: ${escapeHtml(coordinates)}
        <br>
        Speed: ${escapeHtml(speedText)}
        <br>
        Distance: ${escapeHtml(distanceText)}
        ${lastStopLine}
        ${nextStopLine}
        ${movementStats}
        ${historySummary}
        ${etaLine}
        ${forecastLine}
        <br>
        Status: ${escapeHtml(statusText)}
        <br>
        ${escapeHtml(freshness.ageLabel)} · ${escapeHtml(freshness.sourceLabel)}
    `;
}

function initializeRouteCatalog() {
    if (routeCatalogPromise) return routeCatalogPromise;
    const status = document.getElementById("nearbyRoutesStatus");
    routeCatalogPromise = (async () => {
        try {
            const [motion, helpers, palette, directions] = await Promise.all([import("./fleet-motion.mjs"), import("./fleet-catalogue.mjs"), import("./route-colors.mjs?v=6"), import("./fleet-direction.mjs?v=2")]);
            routeDirectionHelpers = directions;
            routeNetwork = await motion.loadNetwork();
            routeHelpers = helpers;

            const placeInput=document.getElementById("placeSearch");
            if(placeInput?.getAttribute("aria-busy")==="true" && placeInput.value.trim().length>=2){const box=document.getElementById("searchSuggestions");if(box&&!box.classList.contains("hidden"))renderPlaceSuggestions(getLocalPlaceMatches(placeInput.value),placeInput,box,"Searching places…",true);}
            selectedRouteColor = palette.selectedRouteColor;
            const select = document.getElementById("nearbyRouteSelect");
            if (select) {
                const options = [["auto","Selected bus (automatic)"],["all","All mapped routes"],["none","Hide route lines"],...helpers.mappedRoutes(routeNetwork).map(r=>[r.id,r.name])];
                select.replaceChildren(...options.map(([value,label])=>new Option(label,value)));
                select.value = routeMode;
                select.disabled = false;
                select.onchange = () => {
                    routeMode = select.value;
                    const direction=document.getElementById("nearbyRouteDirection");if(direction)direction.value="both";
                    highlightSelectedRoute(currentBuses.find(b=>String(b.bus_id)===String(selectedBusId)));
                    if(routeMode!=="auto" && routeMode!=="none" && selectedRouteLayer?.getBounds().isValid()) map.fitBounds(selectedRouteLayer.getBounds(),{padding:[24,24],animate:!uxReducedMotion()});
                };
            }
            const direction=document.getElementById("nearbyRouteDirection");
            if(direction)direction.onchange=()=>{highlightSelectedRoute(currentBuses.find(b=>String(b.bus_id)===String(selectedBusId)));if(selectedRouteLayer?.getBounds().isValid())map.fitBounds(selectedRouteLayer.getBounds(),{padding:[24,24],animate:!uxReducedMotion()});};
            if(status) status.textContent = "Mapped routes are estimates; live bus GPS is unchanged.";
            highlightSelectedRoute(currentBuses.find(b=>String(b.bus_id)===String(selectedBusId)));
        } catch (_) {
            routeCatalogPromise = null;
            if(status) status.textContent = "Routes unavailable. Reopen Routes to retry; live buses still work.";
        }
    })();
    return routeCatalogPromise;
}

function bindNearbyRoutes() {
    const button = document.getElementById("nearbyRoutesBtn"), panel = document.getElementById("nearbyRoutesPanel");
    if(!button || !panel) return;
    button.onclick = () => {
        panel.hidden = !panel.hidden;
        button.setAttribute("aria-expanded", String(!panel.hidden));
        if(!panel.hidden) {
            initializeRouteCatalog();
            panel.scrollIntoView({block:"nearest"});
        }
    };
}

function isFavoriteBus(busId) {
    return favoriteBusIds.has(String(busId));
}

function toggleFavoriteBus(busId) {
    const id = String(busId);
    const added = !favoriteBusIds.has(id);
    if (added) favoriteBusIds.add(id);
    else favoriteBusIds.delete(id);
    try {localStorage.setItem("noidaBusFavorites", JSON.stringify([...favoriteBusIds]));}
    catch (_) {if(added)favoriteBusIds.delete(id);else favoriteBusIds.add(id);uxNotice("Could not save favourites. Try again.");return;}
    const message=added ? "Saved " + id + " to favourites." : "Removed " + id + " from favourites.";
    updateLocationMessage(message);
    displayBuses(currentBuses);
    uxNotice(message,()=>{if(favoriteBusIds.has(id)===added)toggleFavoriteBus(id);});
    if(!uxReducedMotion())document.getElementById('bus-card-'+id)?.animate?.([{opacity:.65},{opacity:1}],{duration:250});
}

function toggleFollowBus(busId) {
    const id = busId ? String(busId) : null;
    followedBusId = id && followedBusId !== id ? id : null;
    const bus = followedBusId
        ? currentBuses.find(item => String(item.bus_id) === String(followedBusId))
        : null;
    if (followedBusId && bus && map) {
        const pos = getBusDisplayPosition(bus);
        if (Number.isFinite(pos.latitude) && Number.isFinite(pos.longitude)) {
            map.setView([pos.latitude, pos.longitude], Math.max(map.getZoom() || 14, 15), { animate: true, duration: 0.35 });
        }
        updateLocationMessage("Following " + followedBusId + ". Map stays centred as new GPS updates arrive.");
    } else {
        updateLocationMessage("Bus follow mode stopped.");
    }
    document.querySelectorAll(".feature-actions button[data-f='follow']").forEach(button => {
        const card = button.closest(".bus-card");
        const active = Boolean(card && followedBusId && card.id === "bus-card-" + followedBusId);
        button.textContent = active ? "Following" : "Follow";
        button.setAttribute("aria-pressed", active ? "true" : "false");
    });
    const panelFollow = document.getElementById("selectedFollowBtn");
    if (panelFollow && selectedBusId) {
        const active = String(selectedBusId) === String(followedBusId);
        panelFollow.textContent = active ? "Following" : "Follow bus";
        panelFollow.setAttribute("aria-pressed", active ? "true" : "false");
    }
    let followStatus=document.getElementById('ux-follow-status');
    if(!followStatus){followStatus=document.createElement('div');followStatus.id='ux-follow-status';followStatus.className='ux-follow-status';document.getElementById('busList').before(followStatus);}
    followStatus.replaceChildren();followStatus.hidden=!followedBusId;
    if(followedBusId){const label=document.createElement('span');label.textContent='Following '+followedBusId+' · waiting for incoming GPS fixes';label.setAttribute('role','status');const stop=document.createElement('button');stop.type='button';stop.textContent='Stop following';stop.onclick=()=>toggleFollowBus(followedBusId);followStatus.append(label,stop);}
    return followedBusId;
}
window.toggleFollowBus = toggleFollowBus;
window.getFollowedBusId = () => followedBusId;

function highlightSelectedRoute(bus) {
    if (!map || !routeNetwork || !routeHelpers || !routeDirectionHelpers) return;
    const id = routeMode === "auto" ? (bus ? reportedRoute(bus) : null) : routeMode;
    const routes = id === "all" ? routeHelpers.mappedRoutes(routeNetwork).filter(r=>!r.previewOnly) : [routeHelpers.mappedRoute(routeNetwork,id)].filter(r=>r && (!r.previewOnly || routeMode!=="auto"));
    const select=document.getElementById("nearbyRouteDirection"),status=document.getElementById("nearbyRoutesStatus");
    const manual=routeMode!=="auto" && routes.length===1 && routeMode!=="all";
    const route=routes[0];
    let direction=null;
    if(select){
        const choiceKey=manual?route.id:"none";
        if(select.dataset.route!==choiceKey){
            select.dataset.route=choiceKey;
            select.replaceChildren(new Option("Both directions","both"),...(manual?routeHelpers.mapDirections(route).map((d,i)=>new Option(d.label||("Direction "+(i+1)),String(i))):[]));
        }
        select.disabled=!manual;
        if(manual && select.value!=="both")direction=routeDirectionHelpers.directionOption(routeNetwork,route.id,Number(select.value));
    }
    if(routeMode==="auto"&&bus&&route){
        direction=liveDirection(bus);
    }
    const message=manual && route?.previewOnly ? route.note : direction?(direction.estimated?"Estimated bus direction · "+direction.label+" · "+direction.confidence+" confidence":"Route preview · "+direction.label)+(direction.status?" · "+direction.status:""):routeMode==="auto"&&bus?"Direction not confirmed · showing available corridor without arrows.":"Mapped route corridors · choose a direction to see arrows.";
    if(status&&status.textContent!==message)status.textContent=message;
    const key=routes.map(r=>r.id).join("|")+"/"+(direction?.key||"both");
    if(key===routeLayerKey)return;
    routeLayerKey=key;
    if(selectedRouteLayer)map.removeLayer(selectedRouteLayer);
    selectedRouteLayer=null;
    if(!routes.length)return;
    if(direction){
        selectedRouteLayer=routeDirectionHelpers.leafletDirectionLayer(L,direction).addTo(map);
    }else{
        selectedRouteLayer=L.featureGroup(routes.map(r=>L.polyline(r.paths.map(path=>path.map(([lon,lat])=>[lat,lon])),{color:r.color||selectedRouteColor(r.id),weight:r.id==="R1"?6:3.5,opacity:.9,lineCap:"round",lineJoin:"round",interactive:false}))).addTo(map);
    }
}

function clearBusMarkers() {
    busMarkers.forEach(
        marker => {
            map.removeLayer(
                marker
            );
        }
    );

    busMarkers = [];
}

function showLoadingState() {
    cardLimit = BUS_PAGE_SIZE;
    hideAllStates();

    clearBusMarkers();
    currentBuses = [];
    selectedBusId = null;
    highlightSelectedRoute(null);

    const busList = document.getElementById("busList");
    if (busList) busList.replaceChildren();

    updateSelectedBusPanel(null);

    const resultsSection = document.querySelector(".results-section");
    if (resultsSection) resultsSection.classList.add("is-loading");

    document
        .getElementById(
            "loadingState"
        )
        .classList.remove(
            "hidden"
        );
}

function showErrorState(message) {
    hideAllStates();

    document.getElementById(
        "errorMessage"
    ).textContent =
        message;

    document
        .getElementById(
            "errorState"
        )
        .classList.remove(
            "hidden"
        );
}

function showEmptyState() {
    hideAllStates();

    const resultsSection = document.querySelector(".results-section");
    if (resultsSection) resultsSection.classList.add("is-empty");
    const radiusSelect=document.getElementById('radiusSelect'), empty=document.getElementById('emptyState');
    let expand=empty.querySelector('[data-ux-expand]');
    if(!expand){expand=document.createElement('button');expand.type='button';expand.className='small-button';expand.dataset.uxExpand='true';empty.append(expand);}
    const next=[...radiusSelect.options].find(o=>Number(o.value)>Number(radiusSelect.value));
    expand.hidden=!next||!confirmedLocation;
    if(next){expand.textContent='Expand to '+next.value+' km';expand.onclick=()=>{radiusSelect.value=next.value;radiusSelect.dispatchEvent(new Event('change'));};}

    document
        .getElementById(
            "emptyState"
        )
        .classList.remove(
            "hidden"
        );
}

function hideAllStates() {
    document.getElementById("moreBuses").hidden = true;
    document
        .getElementById(
            "loadingState"
        )
        .classList.add(
            "hidden"
        );

    document
        .getElementById(
            "errorState"
        )
        .classList.add(
            "hidden"
        );

    document
        .getElementById(
            "emptyState"
        )
        .classList.add(
            "hidden"
        );

    const resultsSection = document.querySelector(".results-section");
    if (resultsSection) resultsSection.classList.remove("is-loading");
}

function updateLocationMessage(
    message
) {
    document.getElementById(
        "locationMessage"
    ).textContent =
        message;
}

function updateLastRefreshed() {
    const now =
        new Date();

    document.getElementById(
        "lastRefreshed"
    ).textContent =
        `Last checked: ${now.toLocaleTimeString(
            "en-IN",
            {
                hour: "2-digit",
                minute: "2-digit",
                second: "2-digit"
            }
        )}`;
}

function formatStatus(status) {
    if (!status) {
        return "Unknown";
    }

    return String(status)
        .replace(
            /_/g,
            " "
        )
        .replace(
            /\b\w/g,
            char =>
                char.toUpperCase()
        );
}


function initializePinControl() {
    const button = document.getElementById("adjustPinBtn");
    if (!button) return;

    button.addEventListener("click", () => {
        pinAdjustMode = !pinAdjustMode;

        if (locationMarker) {
            if (pinAdjustMode) {
                locationMarker.dragging.enable();
                button.textContent = "Done";
                button.classList.add("active");
                updateLocationMessage("Drag the pin to move the search area.");
            } else {
                locationMarker.dragging.disable();
                button.textContent = "Move pin";
                button.classList.remove("active");
                updateLocationMessage("Pin locked.");
            }
        } else {
            button.textContent = "Move pin";
        }
    });
}

function initializePlaceSearch() {
    const input = document.getElementById("placeSearch");
    const suggestions = document.getElementById("searchSuggestions");
    if (!input || !suggestions) return;

    input.addEventListener("input", () => {
        const clearButton = document.getElementById("clearSearch");
        if (clearButton) clearButton.classList.toggle("hidden", input.value.trim().length === 0);
        const query = input.value.trim();
        clearTimeout(searchTimer);

        if (searchController) searchController.abort();

        if (query.length < 2) {
            if (searchController) {
                searchController.abort();
                searchController = null;
            }
            input.setAttribute("aria-busy", "false");
            suggestions.classList.add("hidden");
            suggestions.innerHTML = "";
            return;
        }

        input.setAttribute("aria-busy","true");
        renderPlaceSuggestions(getLocalPlaceMatches(query),input,suggestions,"Searching places…",true);
        suggestions.classList.remove("hidden");
        placeSearchModule.then(()=>{if(input.value.trim()===query && input.getAttribute("aria-busy")==="true") renderPlaceSuggestions(getLocalPlaceMatches(query),input,suggestions,"Searching places…",true);});
        searchTimer = setTimeout(() => searchPlaces(query), 400);
    });

    const clearButton = document.getElementById("clearSearch");
    if (clearButton) {
        clearButton.addEventListener("click", () => {
            clearTimeout(searchTimer);
            searchController?.abort();
            searchController=null;
            input.setAttribute("aria-busy","false");
            input.value = "";
            suggestions.innerHTML = "";
            suggestions.classList.add("hidden");
            clearButton.classList.add("hidden");
            input.focus();
        });
    }

    document.addEventListener("click", event => {
        if (!event.target.closest(".search-wrap")) {
            suggestions.classList.add("hidden");
        }
    });
}

const LOCAL_PLACES = [
    { name: "Botanical Garden Metro Station, Noida", latitude: 28.5672, longitude: 77.3346, aliases: ["botanical garden", "botanical metro"] },
    { name: "Sector 37, Noida", latitude: 28.5650, longitude: 77.3440, aliases: ["sec 37"] },
    { name: "Noida City Center Metro Station", latitude: 28.5740, longitude: 77.3560, aliases: ["noida city center", "sector 32 metro", "city centre"] },
    { name: "Sector 52 Metro Station, Noida", latitude: 28.5850, longitude: 77.3700, aliases: ["sector 52", "sec 52", "sector 52 metro", "noida sector 52"] },
    { name: "Parthala", latitude: 28.597607, longitude: 77.400276, aliases: ["parthala", "parthala flyover", "sector 121 cng station", "sector 121 cng pump"] },
    { name: "Chaar Murti, Greater Noida West", latitude: 28.6020, longitude: 77.4180, aliases: ["char murti", "chaarmurti", "gaur chowk"] },
    { name: "Ek Murti Chowk, Greater Noida West", latitude: 28.6063, longitude: 77.4337, aliases: ["ek murti", "ekmurti"] },
    { name: "Jagat Farm Market, Gamma I, Greater Noida", latitude: 28.4812, longitude: 77.4996, aliases: ["jagat farm", "jagat farm market", "gamma i market"] },
    { name: "Surajpur, Greater Noida", latitude: 28.5185, longitude: 77.4990, aliases: ["surajpur"] },
    { name: "Pari Chowk, Greater Noida", latitude: 28.4652, longitude: 77.5080, aliases: ["pari chowk", "pari chowk metro"] }
];

function getLocalPlaceMatches(query) {
    if(placeSearchHelpers) return placeSearchHelpers.localSearch(routeNetwork,query,LOCAL_PLACES);
    const q=String(query||"").toLowerCase();
    return LOCAL_PLACES.filter(p=>[p.name,...p.aliases].some(n=>n.toLowerCase().includes(q))).slice(0,5);
}

function renderPlaceSuggestions(results, input, suggestions, emptyMessage = "No matching place found", searching = false) {
    suggestions.innerHTML = "";
    results = results.filter(r=>r.kind!=="route");

    if (!results.length) {
        const empty = document.createElement("div");
        empty.className = searching ? "search-empty search-loading" : "search-empty";
        empty.setAttribute("role", "status");
        empty.setAttribute("aria-live", "polite");
        empty.textContent = emptyMessage;
        suggestions.appendChild(empty);
        if(!searching && /unavailable|timed out|busy/i.test(emptyMessage)){const retry=document.createElement('button');retry.type='button';retry.className='small-button';retry.textContent='Retry search';retry.onclick=()=>searchPlaces(input.value);suggestions.append(retry);}
        return;
    }

    results.slice(0, 9).forEach(result => {
        const item = document.createElement("button");
        item.type = "button";
        item.className = "search-result";

        const label = result.name || "Unnamed place";
        const primary=label.split(",")[0], query=input.value.trim();
        const matchAt=primary.toLowerCase().indexOf(query.toLowerCase());
        const formatted=query && matchAt>=0 ? escapeHtml(primary.slice(0,matchAt))+"<mark>"+escapeHtml(primary.slice(matchAt,matchAt+query.length))+"</mark>"+escapeHtml(primary.slice(matchAt+query.length)) : escapeHtml(primary);
        item.innerHTML =
            "<strong>" + formatted + "</strong>" +
            "<span>" + escapeHtml(result.subtitle || (label.includes(",")?label.slice(label.indexOf(",")+1).trim():"Local place")) + "</span>";

        item.addEventListener("click", () => {
            clearTimeout(searchTimer);
            searchController?.abort();
            searchController=null;
            input.setAttribute("aria-busy","false");
            const lat = Number(result.latitude);
            const lon = Number(result.longitude);
            if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;

            setLocationMarker(lat, lon);
            confirmedLocation = { lat, lon };

            const refreshButton = document.getElementById("refreshBtn");
            if (refreshButton) refreshButton.disabled = false;

            window.noidaBusAnalytics?.recordSearchArea(lat, lon);
            updateLocationMessage("Place selected. Finding nearby electric buses...");
            loadNearbyBuses(confirmedLocation);
            startAutoRefresh();

            map.setView([lat, lon], 15, { animate: true, duration: 0.5 });

            input.value = label;
            suggestions.classList.add("hidden");
            pinAdjustMode = false;

            const button = document.getElementById("adjustPinBtn");
            if (button) {
                button.textContent = "Move pin";
                button.classList.remove("active");
            }

            if (locationMarker) locationMarker.dragging.disable();
        });

        suggestions.appendChild(item);
    });

    if (!searching && /unavailable|timed out|busy/i.test(emptyMessage)) {
        const retry=document.createElement('button');retry.type='button';retry.className='small-button';retry.textContent='Retry online search';retry.onclick=()=>searchPlaces(input.value);suggestions.append(retry);
    }
    if (searching) {
        const loading = document.createElement("div");
        loading.className = "search-empty search-loading";
        loading.setAttribute("role", "status");
        loading.setAttribute("aria-live", "polite");
        loading.textContent = "Searching for more places…";
        suggestions.appendChild(loading);
    }
}

async function searchPlaces(query) {
    const input = document.getElementById("placeSearch");
    const suggestions = document.getElementById("searchSuggestions");
    if (!input || !suggestions) return;

    const cleanQuery = String(query || "").trim();
    if (cleanQuery.length < 2) return;

    if (searchController) searchController.abort();
    const controller = new AbortController();
    searchController = controller;

    input.setAttribute("aria-busy", "true");

    await placeSearchModule;
    if(controller.signal.aborted || input.value.trim()!==cleanQuery) return;
    const localResults = getLocalPlaceMatches(cleanQuery);
    renderPlaceSuggestions(
        localResults,
        input,
        suggestions,
        "Searching places…",
        true
    );
    suggestions.classList.remove("hidden");

    const timeoutId = setTimeout(() => controller.abort(), 10000);

    try {
        let externalResults = [];
        let backendFailed = false;

        try {
            const response = await fetch(
                API_BASE_URL + "/api/search-location?q=" + encodeURIComponent(cleanQuery),
                { signal: controller.signal, cache: "no-store" }
            );

            if (response.ok) {
                const data = await response.json();
                externalResults = Array.isArray(data.results) ? data.results : [];
                backendFailed = data.degraded===true;
            } else {
                backendFailed = true;
            }
        } catch (error) {
            if (error.name === "AbortError") throw error;
            backendFailed = true;
        }

        if (controller.signal.aborted || input.value.trim() !== cleanQuery) return;
        const latestLocal = getLocalPlaceMatches(cleanQuery);
        const merged = placeSearchHelpers ? placeSearchHelpers.mergeSearch(latestLocal,externalResults,cleanQuery) : latestLocal;

        renderPlaceSuggestions(
            merged,
            input,
            suggestions,
            backendFailed
                ? "Online place search is busy. Try again or use the map pin."
                : "No matching place found. Try a sector, metro station, or nearby landmark.",
            false
        );
        suggestions.classList.remove("hidden");
    } catch (error) {
        if (searchController === controller && input.value.trim() === cleanQuery) {
            renderPlaceSuggestions(
                localResults,
                input,
                suggestions,
                error.name === "AbortError"
                    ? "Search timed out. Please try again."
                    : "Search is temporarily unavailable. Please try again.",
                false
            );
            suggestions.classList.remove("hidden");
        }
    } finally {
        clearTimeout(timeoutId);
        if (searchController === controller) {
            searchController = null;
            input.setAttribute("aria-busy", "false");
        }
    }
}

function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, char => ({
        "&":"&amp;",
        "<":"&lt;",
        ">":"&gt;",
        '"':"&quot;",
        "'":"&#039;"
    }[char]));
}


async function showAddress(latitude, longitude) {
    const message = document.getElementById("locationMessage");
    if (!message) return;

    try {
        const response = await fetch(
            "https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=" +
            encodeURIComponent(latitude) +
            "&lon=" +
            encodeURIComponent(longitude) +
            "&zoom=18&addressdetails=1"
        );

        if (!response.ok) throw new Error("Reverse geocoding failed");

        const data = await response.json();
        const address = data.display_name || "Current location selected";
        if (!confirmedLocation) message.textContent = "Current location selected.";
        const input = document.getElementById("placeSearch");
        if (input && !input.value) {
            input.value = address.split(",").slice(0, 2).join(", ");
        }
    } catch (error) {
        if (!confirmedLocation) message.textContent = "Current location selected.";
    }
}


const selectedPlaceCache = new Map();
const selectedPlacePending = new Set();
let lastSelectedPlaceLookupAt = 0;

function busPlaceCell(bus) {
    if (bus?.latitude == null || bus?.longitude == null || bus.latitude === "" || bus.longitude === "") return null;
    const lat = Number(bus.latitude), lon = Number(bus.longitude);
    return Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180
        ? lat.toFixed(3) + "," + lon.toFixed(3) : null;
}

function currentBusPlace(bus) {
    const cached = selectedPlaceCache.get(busPlaceCell(bus));
    const local = routeNetwork && routeHelpers
        ? routeHelpers.visibleStopEntries(routeNetwork).map(([name,[longitude,latitude]])=>({name,latitude,longitude}))
        : LOCAL_PLACES;
    return NoidaTrafficPolling.busPlaceLabel(bus, local,
        cached && Date.now() - cached.at < 300000 ? cached.label : null);
}

async function resolveSelectedBusPlace(bus) {
    const placeNode = document.getElementById("selectedBusPlace");
    const coordinateNode = document.getElementById("selectedBusCoordinates");
    const key = busPlaceCell(bus);
    const latitude = Number(bus?.latitude), longitude = Number(bus?.longitude);
    if (coordinateNode) coordinateNode.textContent = key
        ? "GPS fix " + latitude.toFixed(5) + ", " + longitude.toFixed(5)
        : "GPS coordinates unavailable";
    if (placeNode) placeNode.textContent = currentBusPlace(bus);
    // The label is already visible. Reverse lookup is an optional refinement,
    // not a prerequisite for displaying the current location.
    if (!key || getBusFreshness(bus).stale || bus.is_stale || bus.snapshot_stale ||
        latitude < 28.10 || latitude > 28.80 || longitude < 77.20 || longitude > 77.75) return;
    const cached = selectedPlaceCache.get(key);
    if ((cached && Date.now() - cached.at < 300000) || selectedPlacePending.has(key) ||
        Date.now() - lastSelectedPlaceLookupAt < 15000) return;
    lastSelectedPlaceLookupAt = Date.now();
    selectedPlacePending.add(key);
    try {
        const response = await fetchWithTimeout(
            API_BASE_URL + "/api/location-label?lat=" + encodeURIComponent(latitude) + "&lon=" + encodeURIComponent(longitude),
            {cache:"no-store"}, 10000
        );
        if (!response.ok) return;
        const data = await response.json();
        const label = typeof data?.label === "string" ? data.label.trim() : "";
        if (!label || data.source !== "reverse_geocoded") return;
        selectedPlaceCache.set(key,{label,at:Date.now()});
        if (selectedPlaceCache.size > 100) selectedPlaceCache.delete(selectedPlaceCache.keys().next().value);
        const selected = currentBuses.find(item => String(item.bus_id) === String(selectedBusId));
        if (!selected || busPlaceCell(selected) !== key || getBusFreshness(selected).stale) return;
        const resolved = currentBusPlace(selected);
        if (placeNode) placeNode.textContent = resolved;
        const directionNode = document.getElementById("selectedBusDirection");
        const nextStop = String(selected.likely_next_stop || selected.likely_towards || "").trim();
        const matched = Boolean(nextStop && (selected.route_path_id || selected.route_id) &&
            /^(high|medium)$/i.test(String(selected.route_confidence)));
        if (directionNode && getBusMovementState(selected) === "moving" && !matched) {
            const direction = String(selected.direction || "").trim();
            const safe = /^(moving|stationary|unknown|direction unavailable)$/i.test(direction) ? "" : direction;
            directionNode.textContent = [resolved,safe].filter(Boolean).join(" · ");
        }
    } catch (_) {
        // Keep the immediate GPS/landmark label if the optional request fails.
    } finally {
        selectedPlacePending.delete(key);
    }
}

function getLocalSpeedHistoryForBus(busId) {
    return window.noidaGetServerHistory?.(busId) || [];
}

function renderSelectedBusSpeedChart(bus) {
    const mountNode = document.getElementById("selectedBusSpeedChartMount");
    if (!mountNode) return;
    if (!bus) {
        if (window.NoidaBusSpeedChart && typeof window.NoidaBusSpeedChart.unmount === "function") {
            window.NoidaBusSpeedChart.unmount(mountNode);
        }
        return;
    }
    if (window.NoidaBusSpeedChart && typeof window.NoidaBusSpeedChart.mount === "function") {
        // Preserve current speed as a separate observation, not a fabricated history point.
        const chartBus = {...bus, prediction_history: []};
        window.NoidaBusSpeedChart.mount(
            mountNode,
            chartBus,
            getLocalSpeedHistoryForBus(bus.bus_id),
            positionSelectedBusPanel
        );
    }
}

function updateSelectedBusPanel(bus) {
    const panel = document.getElementById("selectedBusPanel");
    if (!panel) return;

    if (!bus) {
        renderSelectedBusSpeedChart(null);
        panel.classList.add("hidden");
        return;
    }

    const idNode = document.getElementById("selectedBusId");
    const routeNode = document.getElementById("selectedBusRoute");
    const statusNode = document.getElementById("selectedBusStatus");
    const directionNode = document.getElementById("selectedBusDirection");
    const directionLabelNode = document.getElementById("selectedBusDirectionLabel");
    const lastStopNode = document.getElementById("selectedBusLastStop");
    const nextStopNode = document.getElementById("selectedBusNextStop");
    const arrowNode = document.getElementById("selectedBusArrow");
    const distanceNode = document.getElementById("selectedBusDistance");
    const speedNode = document.getElementById("selectedBusSpeed");
    const movementNode = document.getElementById("selectedBusMovement");
    const etaNode = document.getElementById("selectedBusEta");
    const followButton = document.getElementById("selectedFollowBtn");

    const movementState = getBusMovementState(bus);
    const freshness = getBusFreshness(bus);
    const moving = movementState === "moving";
    const nextStop = String(bus.likely_next_stop || bus.likely_towards || "").trim();
    const hasRouteStop = Boolean(
        nextStop &&
        (bus.route_path_id || bus.route_id) &&
        bus.route_confidence &&
        !/unknownroute|^unknown$/i.test(nextStop)
    );
    const matchedNextStop = Boolean(hasRouteStop && /^(high|medium)$/i.test(String(bus.route_confidence)));
    const place = currentBusPlace(bus);
    const cardinalDirection = String(bus.direction || "").trim();
    const normalizedDirection = /^(moving|stationary|unknown|direction unavailable)$/i.test(cardinalDirection)
        ? ""
        : cardinalDirection;

    if (idNode) idNode.textContent = bus.bus_id || "Unknown Bus";

    if (routeNode) {
        const route = reportedRoute(bus) || "";
        routeNode.textContent = route;
        routeNode.classList.toggle("hidden", !route);
    }

    if (statusNode) {
        statusNode.textContent = freshness.stale
            ? "LOCATION DELAYED"
            : movementState === "no_signal"
            ? "NO SIGNAL"
            : movementState === "stationary"
            ? "STATIONARY"
            : moving
            ? "MOVING"
            : "STATUS UNKNOWN";
    }

    if (directionLabelNode) {
        directionLabelNode.textContent = freshness.stale && moving
            ? matchedNextStop ? "LAST KNOWN MOVEMENT TOWARDS" : "LAST KNOWN LOCATION"
            : moving && matchedNextStop
            ? "MOVING TOWARDS"
            : moving
            ? "CURRENTLY MOVING THROUGH"
            : movementState === "stationary"
            ? "CURRENT STATUS"
            : "TRAVEL DIRECTION";
    }
    if (directionNode) {
        const compactPlace = place.replace(/^Near /i, "").trim();
        directionNode.textContent = moving && matchedNextStop
            ? (freshness.stale ? "Last known towards " : "") + nextStop + (compactPlace ? " · Near " + compactPlace : "")
            : moving
            ? [freshness.stale ? "Last seen near " + compactPlace : place, normalizedDirection].filter(Boolean).join(" · ")
            : movementState === "stationary"
            ? bus.nearby_place_source === "gps_depot" ? place : compactPlace ? "Stationary near " + compactPlace : "Stationary"
            : normalizedDirection || "Direction unavailable";
    }

    if (lastStopNode) {
        const labelNode = lastStopNode.parentElement?.querySelector("span");
        const lastStop = String(bus.last_passed_stop || bus.last_stop || "").trim();
        const hasLastStop = Boolean(lastStop && !/not enough route history|unknownroute|^unknown$/i.test(lastStop));
        if (labelNode) labelNode.textContent = hasLastStop
            ? String(bus.last_stop_confidence || "").toLowerCase() === "low" ? "Likely previous location" : "Previous route location · estimate"
            : "Previous route location";
        lastStopNode.textContent = hasLastStop
            ? lastStop
            : "No location confirmed from recent history";
    }

    if (nextStopNode) {
        nextStopNode.textContent = matchedNextStop
            ? nextStop
            : hasRouteStop
            ? nextStop + " · low-confidence estimate"
            : recentEstimate(bus, bus.previous_route_estimate)
            ? "Previous estimate: " + bus.previous_route_estimate.next_stop + " · " + estimateTime(bus.previous_route_estimate) + " · updating"
            : "No route-matched stop yet";
    }

    if (arrowNode) {
        const heading = bus.heading != null && bus.heading !== "" ? Number(bus.heading) : NaN;
        arrowNode.style.transform = Number.isFinite(heading)
            ? "rotate(" + heading + "deg)"
            : "rotate(0deg)";
        arrowNode.classList.toggle("hidden", !Number.isFinite(heading));
    }

    if (distanceNode) {
        const distance = bus.distance_km != null && bus.distance_km !== "" ? Number(bus.distance_km) : NaN;
        distanceNode.textContent = Number.isFinite(distance)
            ? distance.toFixed(2) + " km away"
            : "Distance unavailable";
    }

    if (speedNode) {
        const speed = bus.speed != null && bus.speed !== "" ? Number(bus.speed) : NaN;
        speedNode.textContent = Number.isFinite(speed)
            ? (Number.isInteger(speed) ? String(speed) : speed.toFixed(1)) + " km/h"
            : "Speed unavailable";
    }

    if (movementNode) {
        const historyCount = bus.history_points_used != null && bus.history_points_used !== ""
            ? Number(bus.history_points_used)
            : NaN;
        const historyMinutes = bus.history_span_minutes != null && bus.history_span_minutes !== ""
            ? Number(bus.history_span_minutes)
            : NaN;
        movementNode.textContent = Number.isFinite(historyCount) && historyCount >= 2
            ? "History " + Math.round(historyCount) + " points" + (Number.isFinite(historyMinutes) && historyMinutes > 0 ? " · " + historyMinutes.toFixed(1) + " min" : "")
            : "Collecting movement history";
    }

    const forecastNode = document.getElementById("selectedBusForecast");
    if (forecastNode) {
        const f = bus.forecast_3m;
        const valid = bus.forecast_3m_available === true && !freshness.stale && f &&
            Number.isFinite(f.latitude) && Number.isFinite(f.longitude) &&
            Number.isFinite(f.origin_fix_time) && f.origin_fix_time === Number(bus.gps_fix_time) &&
            Date.now() / 1000 - f.origin_fix_time <= 120;
        forecastNode.textContent = valid
            ? f.latitude.toFixed(5) + ", " + f.longitude.toFixed(5) + " · GPS " +
                new Date(f.origin_fix_time * 1000).toLocaleTimeString("en-IN")
            : (() => {
                const previous = recentEstimate(bus, bus.previous_forecast_3m);
                return previous && Number.isFinite(previous.latitude) && Number.isFinite(previous.longitude)
                    ? "Previous estimate: " + previous.latitude.toFixed(5) + ", " + previous.longitude.toFixed(5) + " · GPS " + estimateTime(previous) + " · updating"
                    : "Unavailable for current GPS fix";
            })();
    }

    if (etaNode) {
        const eta = String(bus.eta_label || "").trim();
        etaNode.textContent = eta
            ? eta.replace(/^ETA:\s*/i, "")
            : "Waiting for a reliable route match";
    }

    resolveSelectedBusPlace(bus);
    if (followButton) {
        const isFollowed = Boolean(followedBusId && String(followedBusId) === String(bus.bus_id));
        followButton.textContent = isFollowed ? "Following" : "Follow bus";
        followButton.setAttribute("aria-pressed", isFollowed ? "true" : "false");
    }
    panel.classList.remove("hidden");
    renderSelectedBusSpeedChart(bus);
    requestAnimationFrame(positionSelectedBusPanel);
}

function positionSelectedBusPanel() {
    const panel = document.getElementById("selectedBusPanel");
    if (!panel || panel.classList.contains("hidden") || !selectedBusId || !map) return;

    const marker = busMarkers.find(item => String(item.busId) === String(selectedBusId));
    const shell = panel.parentElement;
    if (!marker || !shell) return;

    const mapNode = map.getContainer();
    const point = map.latLngToContainerPoint(marker.getLatLng());
    const shellRect = shell.getBoundingClientRect();
    const mapRect = mapNode.getBoundingClientRect();
    const anchorX = mapRect.left - shellRect.left + point.x;
    const anchorY = mapRect.top - shellRect.top + point.y;
    const shellWidth = shell.clientWidth;
    const shellHeight = shell.clientHeight;
    const panelWidth = panel.offsetWidth;
    const panelHeight = panel.offsetHeight;

    const left = Math.min(
        shellWidth - panelWidth / 2 - 8,
        Math.max(panelWidth / 2 + 8, anchorX)
    );
    const aboveTop = anchorY - panelHeight - 36;
    const below = aboveTop < 8;
    const top = below
        ? Math.max(8, Math.min(shellHeight - panelHeight - 12, anchorY + 34))
        : Math.max(panelHeight + 8, Math.min(shellHeight - 12, anchorY - 36));

    panel.classList.toggle("panel-below", below);
    panel.style.left = left + "px";
    panel.style.top = top + "px";
    panel.style.bottom = "auto";
    panel.style.transform = below ? "translate(-50%, 0)" : "translate(-50%, -100%)";
}

function closeSelectedBusPanel() {
    clearBusSelection();
}
