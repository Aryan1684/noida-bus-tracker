// Shared display palette; changing a colour never changes GPS route geometry.
export const EK_MURTI_COLOR = "#7c3aed";
export const JEWAR_COLOR = "#f97316";
export const EXPRESSWAY_COLOR = "#16a34a";
export const PHASE2_COLOR = "#0891b2";
export const VIJAY_COLOR = "#dc2626";
export const routeColors = Object.freeze({
    Expressway: EXPRESSWAY_COLOR,
    "N-R8": "#0f766e",
    "Y-R26": "#0f766e",
    "G-R17": "#15803d",
    "N-R9": "#aa2052",
    "N-R2": "#1d4ed8",
    "G-R14": "#713f9a",
    R1: EK_MURTI_COLOR,
    R2: JEWAR_COLOR,
    R3: PHASE2_COLOR,
    R4: "#92400e",
    R5: "#db2777",
    "Ek Murti": EK_MURTI_COLOR,
    "Via D-Mart": "#236c69",
    "Via Vijay Nagar": VIJAY_COLOR,
    GR01: "#395fa4",
});
export function selectedRouteColor(id) {
    return routeColors[id] || "#E85D26";
}
