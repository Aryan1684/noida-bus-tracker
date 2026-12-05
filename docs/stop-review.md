# Experimental bus stop accuracy lab

This is a separate review page. It cannot be enabled on the production hostname and does not change the existing catalogue, route matching, ETA, Aiven database, or APK. On an approved Netlify deploy preview, open /stop-review.html?stop-review=1. Alternatively serve frontend/ locally and open that path.

Sources:
- OpenStreetMap via a bounded, explicit Overpass request, with ODbL attribution. No automatic requests on page load. Use a local JSON extract if Overpass is unavailable.
- Noida GTFS: https://maps.reclaim.city/gtfs/noida.zip (publisher: Reclaim.city, source Chalo scheduler; 24 routes, 34 stops, 330 trips in the published catalogue). Verify the pinned SHA-256 before importing. The publisher states no source licence, so the archive is not redistributed or bundled. This preview is for internal evaluation only; obtain confirmed reuse permission before public deployment.
- Optional local GPS history JSON: array of bus_id, event_time (epoch seconds, epoch milliseconds or ISO timestamp), latitude, longitude, speed (km/h). Export only authorized fleet history; never upload visitor location or credentials. GPS data remains local to the browser and only aggregate counts are displayed.

Candidate review uses 80 m route-corridor proximity, 150 m mapped-stop comparison, and dwell observations within 35 m at <=5 km/h over at least two fixes and 10 seconds. Ambiguous nearest candidates and gaps >90 seconds do not count as one continuous visit. These are provisional thresholds; proximity and dwell do not establish a legal boarding point or direction of service. OSM and GTFS IDs remain separate; GTFS route names are not automatically mapped to tracker route IDs. Cross-source duplicates and opposite-side stops require manual review. GTFS times are not used for ETA. Candidate display capped at 350; GTFS prioritized.

Before merging:
1. Run node --test tests/stop-review.test.mjs and verify CI; run existing fleet and backend checks.
2. Open the preview; fetch the GTFS archive and OSM extract. Confirm actual counts against publisher, spot-check coordinates and compare plotted candidates; test both file fallbacks and network failures.
3. Review Botanical Garden, Chaar Murti, Ek Murti, Pari Chowk, Advant, Surajpur and Jewar corridors; check opposite-side boarding points, intersections, duplicate sources and service applicability.
4. Export authorized Aiven fleet fixes for a representative window, compare dwell evidence against observed bus stops; a 45-minute history alone is insufficient to certify stops.
5. Test mobile browser layout, map navigation, table and attribution; confirm main site remains unchanged.
6. Do not merge until accuracy, licences and regression tests have been approved. No automatic APK publication.

## User feedback (preview only)
Surajpur, Pari Chowk, Noida Authority, GIMS, Botanical Garden and Sector 37 were reported correct by the project owner. Greater Noida West GTFS points are flagged, not corrected or used automatically. Name rules and the approximate West bounding rectangle are review aids, not official boundaries. Exact-name OSM suggestions remain separate candidates, not replacement coordinates. The new regional importer prioritizes West, tries Private.coffee and the main Overpass endpoint sequentially, then splits failures into four smaller tiles. Partial success is explicitly reported, existing imports are retained and de-duplicated by OSM ID. OSM JSON file import remains available. Real upstream fetches must still be tested.
