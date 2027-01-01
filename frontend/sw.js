const CACHE_NAME = "noida-bus-shell-v167";
const APP_SHELL = [
  "./",
  "./index.html",
  "./simple.html",
  "./mode-switch.js?v=9",
  "./mode-switch.css?v=8",
  "./simple.css",
  "./embed.js?v=1",
  "./simple.mjs?v=6",
  "./journey.css",
  "./journey.mjs",
  "./direct-trips.mjs?v=3",
  "./direct-trips.mjs?v=2",
  "./install.css?v=5",
  "./assets/phonepe-appstore.png",
  "./assets/android-apk.svg",
  "./winter-window.css?v=10",
  "./nearby.js?v=4",
  "./nearby.css?v=6",
  "./night-bus.svg",
  "./aqua-metro.svg",
  "./santa-bus.svg",
  "./night-glass.js?v=6",
  "./noida-weather.js?v=10",
  "./city.css?v=11",
  "./cityscape.js?v=6",
  "./assets/celebration-lights.svg",
  "./assets/chai-stall.svg",
  "./assets/electric-city-bus.svg",
  "./assets/noida-evening.svg",
  "./assets/roadside-stop.svg?v=2",
  "./site-status.js?v=5",
  "./sleep.js?v=9",
  "./christmas.js?v=13",
  "./fleet.html",
  "./maintenance.html",
  "./sleep.html",
  "./sleep.css?v=6",
  "./night-ride.js?v=5",
  "./christmas.js?v=10",
  "./christmas.css?v=9",
  "./assets/christmas-bus.svg",
  "./assets/christmas-hat.svg",
  "./assets/christmas-night.svg",
  "./assets/newyear-bus.svg",
  "./assets/newyear-hat.svg",
  "./assets/newyear-night.svg",
  "./assets/season-pines.svg",
  "./style.css?v=24",
  "./finder.css?v=6",
  "./fleet-map.css?v=8",
  "./departure.css?v=4",
  "./legal.css?v=3",
  "./about.html",
  "./release43.css",
  "./contact.html",
  "./support.html",
  "./support.css?v=2",
  "./support.js?v=6",
  "./support-prompt.css?v=4",
  "./assets/support-sygil-qr.svg",
  "./refund-policy.html",
  "./delivery-policy.html",
  "./app.js?v=88",
  "./traffic-polling.js?v=6",
  "./traffic-polling.js?v=8",
  "./fleet-map.mjs?v=40",
  "./fleet-view.mjs?v=17",
  "./fleet-canvas.mjs",
  "./coach-model.mjs?v=4",
  "./route-colors.mjs?v=6",
  "./fleet-catalogue.mjs",
  "./fleet-direction.mjs?v=2",
  "./place-search.mjs?v=3",
  "./fleet-motion.mjs",
  "./fleet-routes.js?v=2",
  "./verified-speed-chart.js?v=2",
  "./analytics.js?v=12",
  "./maintenance.js?v=1",
  "./beta-download.js?v=10",
  "./features.js?v=65",
  "./server-history.js?v=4",
  "./theme.js?v=10",
  "./api-config.js?v=2",
  "./map-provider.js?v=5",
  "./site-status.js?v=4",
  "./manifest.json",
  "./assets/noida-network.json",
  "./assets/noida-bus-tracker-mark.svg",
  "./assets/install-icon.webp",
  "./assets/app-icon-192.png",
  "./assets/app-icon-512.png"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL)).catch(() => undefined)
  );
  event.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((key) => key.startsWith("noida-bus-shell-") && key !== CACHE_NAME).map((key) => caches.delete(key)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  // Admin pages and scripts should never fall back to a stale app shell.
  if (/^\/admin(?:[.\/-]|$)/.test(url.pathname)) return;
  if (url.pathname === "/app-experience.json" || url.pathname.startsWith("/api/") || url.pathname.startsWith("/fleet-data/") || url.pathname.startsWith("/downloads/") || url.pathname.startsWith("/android-update") || url.pathname === "/beta-download.js" || url.pathname === "/api-config.js") {
    return;
  }

  event.respondWith(
    fetch(req, {cache: "no-cache"})
      .then((res) => {
        if (res && res.status === 200 && res.type === "basic") {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, clone)).catch(() => undefined);
        }
        return res;
      })
      .catch(async () => {
        const cache = await caches.open(CACHE_NAME);
        const cached = await cache.match(req);
        if (cached) return cached;
        if (req.mode === "navigate") return (await cache.match("./index.html")) || Response.error();
        return Response.error();
      })
  );
});
