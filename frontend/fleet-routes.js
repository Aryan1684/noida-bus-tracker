const BUS_ROUTES = {
    UP14ST3546: "GR01",
    UP14TT1668: "GR01",
    UP14TT1667: "GR01",
    UP14TT1671: "GR01",
    UP14TT1679: "GR01",
    UP14TT1680: "GR01",
};

function getBusRoute(busId) {
    return (
        BUS_ROUTES[
            String(busId || "")
                .trim()
                .toUpperCase()
        ] || null
    );
}

function reportedRoute(bus) {
    const path = String(bus.route_path_id || "");
    if (path.startsWith("N-R02-ADVANT")) return "Expressway";
    if (path.startsWith("N-R01")) return "R1";
    if (path.startsWith("N-R03-PHASE2")) return "R3";
    if (path.startsWith("VIJAY-NAGAR")) return "Via Vijay Nagar";
    if (path.startsWith("GR01-AIRPORT")) return null;
    const id = bus.route_id || getBusRoute(bus.bus_id);
    return id === "R01" || id === "Ek Murti" ? "R1" : id === "Y-R26" ? "N-R8" : id;
}
