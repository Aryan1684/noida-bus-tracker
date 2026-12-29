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
    return id === "R01" || id === "Ek Murti" ? "R1" : id;
}

// User-supplied Noida Bus Type Checker, 29 Dec 2026. A registration's deck
// count is independent of route assignment, depot, movement and GPS age.
const doubleDeckers = new Set([
    "UP16ST7204", "UP16ST7205", "UP16ST7206", "UP16ST7207", "UP16ST7208", "UP16ST7209",
    "UP16ST7210", "UP21GT2143", "UP21GT2144", "UP21GT2145", "UP70PT6855",
]);
const normalBuses = new Set([
    "UP14RT9753", "UP14RT9754", "UP14ST3546", "UP14ST3548", "UP14ST3549", "UP14ST3557",
    "UP14ST3558", "UP14TT1664", "UP14TT1665", "UP14TT1666", "UP14TT1667", "UP14TT1668",
    "UP14TT1669", "UP14TT1670", "UP14TT1671", "UP14TT1672", "UP14TT1673", "UP14TT1674",
    "UP14TT1675", "UP14TT1676", "UP14TT1677", "UP14TT1679", "UP14TT1680", "UP14TT1681",
    "UP14TT1683", "UP14TT1684", "UP14TT1685", "UP14TT1686", "UP14TT1688", "UP14TT1689",
    "UP14TT1701", "UP14TT1702", "UP21FT7961", "UP21FT7962", "UP21FT7963", "UP21FT7964",
    "UP21GT2017", "UP21GT2018", "UP21GT2019", "UP21GT2021", "UP21GT2022", "UP21GT2023",
    "UP21GT2024", "UP21GT2025", "UP21GT2026", "UP21GT2027", "UP21GT2028", "UP21GT2029",
    "UP21GT2030", "UP21GT2031", "UP21GT2032", "UP21GT2033", "UP21GT2034", "UP21GT2035",
    "UP21GT2036", "UP21GT2037", "UP21GT2038", "UP21GT2039", "UP21GT2041", "UP21GT2042",
    "UP21GT2043", "UP21GT2044", "UP70PT5652", "UP70PT6077", "UP70PT6267", "UP70PT6268",
    "UP70PT7009", "UP70PT7010", "UP70PT7012", "UP70PT7193", "UP70PT7525", "UP70PT7566",
    "UP70PT7567", "UP80KT3630", "UP80KT3631", "UP80KT3699", "UP80KT3701", "UP80KT3702",
    "UP80KT3703", "UP80KT4579", "UP80KT4580", "UP80KT4581", "UP80KT4582", "UP80KT4583",
    "UP80KT7187", "UP80KT7188", "UP80KT7189", "UP80KT7191", "UP80KT7192", "UP80KT7193",
    "UP80LT4113", "UP80LT4114", "UP80LT4117", "UP80LT4120", "UP80LT4121", "UP80LT4126",
]);
function busType(registration) {
    const id = String(registration ?? "").toUpperCase().replace(/[\s-]+/g, "");
    if (doubleDeckers.has(id)) return "Double-decker";
    if (normalBuses.has(id)) return "Normal";
    return "Type unknown";
}

function busTypeBadge(registration) {
    const badge = document.createElement("span");
    badge.className = "deck-label";
    badge.textContent = busType(registration);
    if (badge.textContent === "Double-decker") badge.classList.add("double");
    return badge;
}
