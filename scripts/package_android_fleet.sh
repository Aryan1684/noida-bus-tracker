#!/usr/bin/env bash
set -euo pipefail
dest=mobile/android/app/src/main/assets/fleet
mkdir -p "$dest/assets" "$dest/vendor"
cp frontend/{fleet.html,fleet-map.css,fleet-*.mjs,coach-model.mjs,fleet-routes.js,route-colors.mjs,traffic-polling.js,departure.css,api-config.js,map-provider.js,site-status.js,analytics.js,manifest.json,christmas.js,christmas.css} "$dest/"
cp frontend/assets/{noida-network.json,noida-bus-tracker-mark.svg,christmas-hat.svg,christmas-bus.svg,christmas-night.svg,newyear-hat.svg,newyear-bus.svg,newyear-night.svg,season-pines.svg} "$dest/assets/"
cp frontend/assets/noida-network.json mobile/assets/noida-network.json
cp frontend/app-experience.json mobile/assets/app-experience.json
for file in maplibre-gl@4.7.1/dist/maplibre-gl.{js,css} leaflet@1.9.4/dist/leaflet.{js,css}; do
  curl -fsSL --retry 3 "https://cdn.jsdelivr.net/npm/$file" -o "$dest/vendor/${file##*/}"
done

python3 scripts/prepare_mobile_renderer.py
for file in "$dest"/*.js "$dest"/*.mjs; do node --check "$file"; done
