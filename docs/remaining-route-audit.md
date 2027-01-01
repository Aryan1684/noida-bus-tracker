# Route audit — 7 December 2026

User-supplied corridors take precedence over older proposed maps. OSRM driving geometry is only a road-alignment candidate, not observed bus GPS or surveyed boarding stops.

## Preview routes
- R4 Botanical Garden–Ghaziabad: user-supplied Sector 52/62 and Vijay Nagar approach; UP 19.056 km, DOWN 21.618 km, road check 47822004060.
- R5 Botanical Garden–Anand Vihar: publicly listed route via Sector 16, Noida entry, Sector 14A, Akshardham and Kaushambi; UP 21.123 km, DOWN 19.296 km. Terminal/junction access remains provisional.
- N-R8/Y-R26: publicly listed City Centre–airport via Sector 37, Advant and Pari Chowk; one shared road pattern, UP 67.125 km, DOWN 71.000 km. Exact airport access and junction maneuvers remain provisional.
- Existing R1, R2, R3, Expressway and Via Vijay Nagar retained, except explicitly corrected Ek Murti DOWN and Pari Chowk terminal paths.

## Withheld
- G-R17/N-R9: schedule lists Sector 62 and Advant, but routed candidates have substantial backtracking; stored in Backend/services/airport_sector62_candidate.json for review, not active.
- N-R2: Rahpur/Dadri approach not reliably established.
- G-R14 was withheld in December. See the January update below.
- GR01: Sector 90–Kasna legacy alignment and fleet assignment not independently established.
- Via D-Mart: shared corridor already represented by R2/Via Vijay Nagar; legacy local service not independently established.

No new fleet vehicle assignments are assumed for R4, R5, N-R8 or Y-R26. Their backend road records are registered but live matching is disabled until assignments are established. Roundabout references use existing road vertices, not routing constraints; four per mapped roundabout group, except the single shared Pari Chowk ring reference requested by the user. References are not verified boarding points.

## Sources
- https://ndtv.in/utility-news/noida-greater-noida-e-buses-new-routes-released-check-full-list-11642604 — June 2026 route list attributed to Noida Authority.
- https://nia-bus-schedule.netlify.app/ — public timetable dated 21 November 2026; not independently verified as an official feed.
- https://www.niairport.in/en/passengers/transport/transport/public-transport — official airport transport information.
- https://www.niairport.in/en/company/news/2025/2025-11-20 — historical airport corridor announcement, not proof of current turn-by-turn routing.

## G-R14 update · 1 January 2027

The route owner identified the timetable’s Yamuna Shore City as Gaur Yamuna City beyond Dankaur. In each direction the map joins the Vijay Nagar road at Pari Chowk Gol Chakkar to the corresponding N-R8 airport road. Jagat Farm is between LG Gol Chakkar and Pari Chowk. The bus stays on Yamuna Expressway.

The shared marker uses the latitude of [Gaur Yamuna City on OpenStreetMap](https://www.openstreetmap.org/way/1482198970) and the midpoint between the two carriageways at that latitude. This is an approximate road reference. Actual boarding positions and vehicle assignments remain unverified.

## Botanical Garden airport services · 1 January 2027

The [UPSRTC airport timetable](https://media.niairport.in/-/jssmedia/dxn/portal/documents/public_transport/upsrtc--atal-seva-ac-electric-bus-24dec-26.pdf) lists G-R17 and N-R9 via Advant and Pari Chowk. Their shared path joins the existing Expressway and N-R8 roads at Pari Chowk, separately for each direction. Sector 62 is absent from the timetable. The 19:30 N-R9 return goes to City Centre and uses the N-R8 road as an approximation. Its 22:00 return goes to Botanical Garden.

N-R2 has eight published departures each way via “Rahpur”. The [June 2026 launch report](https://ndtv.in/utility-news/noida-greater-noida-e-buses-new-routes-released-check-full-list-11642604) describes a Botanical Garden airport service via the expressway, Pari Chowk, Galgotia University, Dankaur and Rabupura. That report does not establish that Rahpur and Rabupura refer to the same place. Keep the candidate available only for manual review until a depot sheet or passenger observations establish the alignment. No new fleet assignments are inferred.

The rider clarified that N-R2 stays on Yamuna Expressway past Dankaur and turns off for Rabupura. The preview uses an approximate junction on the approach into Rabupura, without continuing into the town centre. Exact bus access, turnaround and boarding points remain unverified.

Join the Expressway path at Pari Chowk to the OpenStreetMap OSRM driving route, requested separately in each direction via routing.openstreetmap.de/routed-car/route/v1/driving with overview=full, geometries=geojson and continue_straight=false. Controls in longitude/latitude order are Pari Chowk (77.510913,28.465218), Yamuna Expressway (77.556526,28.306242 outbound or 77.556312,28.306242 inbound), Rabupura junction (77.596846,28.254753), airport (77.597214,28.171085). The Dankaur reference is midway between the carriageways at latitude 28.351.
