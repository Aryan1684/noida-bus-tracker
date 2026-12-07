# MapTiler standby configuration

The existing MapTiler styles remain primary. The standby is disabled by default. Enable only after obtaining authorization for the second key and its use by this project; MapTiler's [terms](https://www.maptiler.com/terms/) prohibit obtaining extra free quota through multiple accounts, and its [Cloud terms](https://www.maptiler.com/terms/cloud/) prohibit using another person's API key.

Set Render environment variables (never commit values):
- `MAPTILER_STANDBY_ENABLED=1` only when authorized.
- `MAPTILER_STANDBY_BROWSER_KEY`: a public browser API key restricted to approved website/app origins, not a service token. Returned by /api/map-config.
- `MAPTILER_STANDBY_SERVER_KEY`: optional separate server geocoding key, never returned by the endpoint.

Nearby and admin raster maps switch once after three tile errors in ten seconds. Fleet Map vector mode switches once on recognized MapTiler authorization/rate-limit/server errors, reattaching route layers on style load. The existing camera and DOM markers are not replaced. A browser stores a 2-minute retry window; a later map load tries the primary after expiry. Server geocoding prefers standby for 2 minutes after an eligible primary HTTP error. No quota counter or exact billing reset detector is claimed. If both keys fail the system does not repeatedly rotate. Reverse lookup retains its existing fallback. Native Android Nearby uses its existing OSM tiles; the shared Fleet Map code is included in a future app build, not an automatic upgrade of installed APKs. Public browser keys are visible by design; restrict origins and review provider usage. Disable the feature to roll back.

Preview checklist: confirm default behavior without backup, simulate MapTiler 403/429 or failed raster tiles, verify single switch, route toggles, selected bus, camera, markers, zoom and app webview, verify both providers failing leaves the bus list functional, then confirm primary retry after expiry. No actual credentials or production changes are included.

## Explicit account migration
Set `MAPTILER_ACTIVE_PROVIDER=secondary` and enable the authorized secondary configuration to select the secondary browser and geocoding keys directly. Raster layers select before attaching; vector maps select before style loading. This mode does not rotate back on quota errors and does not consume service tokens. If configuration cannot be fetched or a key is missing, the corresponding existing primary key remains the compatibility fallback. Verify the public endpoint and map load before promoting. Use only credentials authorized for this project.
