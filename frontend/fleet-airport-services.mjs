// UPSRTC Atal Seva, 24 Dec 2026 PDF (footer 21 Nov). Times in IST.
// https://media.niairport.in/-/jssmedia/dxn/portal/documents/public_transport/upsrtc--atal-seva-ac-electric-bus-24dec-26.pdf
// Each tuple is city departure, airport arrival, airport departure, optional return variant.
export const timetable = {
    "N-R8": [["06:00","08:00","09:00"],["07:30","09:30","11:00"]],
    "Y-R26": [["07:00","09:00","09:30"],["10:10","12:00","13:30"],["11:10","13:00","14:30"]],
    "G-R17": [["07:35","09:40","10:15"],["08:05","10:10","10:45"],["08:35","10:40","11:30"],
        ["12:25","14:30","16:00"],["13:00","15:05","17:00"],["14:00","16:05","17:30"]],
    "N-R9": [["16:30","18:30","19:30","City Centre"],["19:30","21:00","22:00"]],
    "G-R14": [["10:27","12:55","14:00"],["10:57","13:25","15:00"],["11:42","14:10","15:30"],["12:12","14:40","16:30"]],
    "N-R2": [["07:00","09:00","10:00"],["08:00","10:00","12:00"],["09:00","11:00","12:30"],
        ["09:30","11:30","13:00"],["15:00","17:00","18:30"],["17:00","19:00","20:00"],
        ["17:45","19:45","21:00"],["18:00","20:00","21:30"]]
};

const pari = "Pari Chowk Gol Chakkar";
const vijay = "Vijay Nagar (NE-3 / NH-9)";
const city = "Noida City Centre";
const garden = "Botanical Garden";
const airport = "Jewar Airport";

// Only join at exact road vertices. Never connect a landmark to a carriageway.
function split(path, at) {
    const i = path.findIndex(([x,y]) => x === at[0] && y === at[1]);
    if (i < 0) throw new Error("Missing airport corridor junction");
    return [path.slice(0,i+1), path.slice(i)];
}
function extend(source, trunk, name, trim) {
    const paths = [], directions = [];
    for (const i of [0,1]) {
        const leg = source.directions[i].stops;
        const approach = trim ? split(source.paths[i],trim[i])[1-i] : source.paths[i];
        const stops = trim ? (i ? leg.slice(0,leg.indexOf(vijay)+1) : leg.slice(leg.indexOf(vijay))) : leg;
        const spine = trunk.directions[i].stops;
        const tail = split(trunk.paths[i], i ? approach[0] : approach.at(-1))[1-i];
        paths.push(i ? tail.concat(approach.slice(1)) : approach.concat(tail.slice(1)));
        directions.push({
            label: i ? "Airport → "+name : name+" → Airport",
            status: trim ? "Provisional via Pari Chowk. Yamuna Shore City access unverified." : "Road references only. Boarding points may differ.",
            stops: i ? spine.slice(0,spine.indexOf(pari)).concat(stops) : stops.concat(spine.slice(spine.indexOf(pari)+1))
        });
    }
    return {paths,directions,stops:directions[0].stops,geometryStatus:"provisional_up_down"};
}

// The Phase 2 boarding reference is east of the through road. Following
// that pin forced both directions to double back past Sector 37.
const botanicalStop = "Botanical Garden Bus Stop";
const sector37 = "Sector 37";
const sharedPins = {
    [botanicalStop]: [77.338723,28.561759],
    [sector37]: [77.34015,28.56275]
};

function throughRoad(path, road, from, to) {
    const prefix = split(path,from)[0];
    const middle = split(split(road,from)[1],to)[0];
    return prefix.concat(middle.slice(1),split(path,to)[1].slice(1));
}

function cityCentreRoad(byId) {
    const route = byId["N-R8"];
    const paths = [
        throughRoad(route.paths[0],byId.R1.paths[1],[77.339455,28.562058],[77.337324,28.561059]),
        throughRoad(route.paths[1],byId.Expressway.paths[1],[77.334012,28.55992],[77.339942,28.562771])
    ];
    const directions = route.directions.map((d,i)=>({...d,
        label:i?"Airport → City Centre":"City Centre → Airport",
        status:"Sector 37 and Botanical Garden are shared road references. Boarding positions are approximate.",
        stops:d.stops.flatMap(s=>s==="Sector 37 (Phase 2)"
            ? (i ? [botanicalStop,sector37] : [sector37,botanicalStop]) : [s])
    }));
    return {paths,directions,stops:directions[0].stops};
}

// Web map only. Leave the underlying GPS catalogue and trip planner unchanged.
export function airportNetwork(network) {
    const byId = Object.fromEntries(network.routes.map(r=>[r.id,r]));
    if (!byId["N-R8"] || !byId.R1 || !byId.Expressway || !byId["Via Vijay Nagar"]) return network;
    const trunk = cityCentreRoad(byId);
    const road = extend(byId.Expressway,trunk,garden);
    const north = extend(byId["Via Vijay Nagar"],trunk,"Vijay Nagar",
        [[77.411126,28.638935],[77.41129403,28.63896513]]);
    const via = " via Advant and Pari Chowk";
    const routes = network.routes.map(r=>{
        const trips = timetable[r.id];
        if (!trips) return r;
        const service = {...r,trips};
        if (r.id==="N-R2") return {...service, timetableOnly:true,
            stops:[garden,"Rahpur","Noida Airport Bus Stop (Jewar)"],
            note:"Rahpur road alignment is unconfirmed. This is a separate service from R2 via Chaar Murti."};
        if (r.id==="G-R14") return {...service,...north,
            name:"Vijay Nagar ↔ Jewar Airport via Surajpur, Pari Chowk and Yamuna Shore City",
            landmarks:["Surajpur","Pari Chowk","Yamuna Shore City (location unconfirmed)"],
            note:"Provisional route using the existing Vijay Nagar and airport roads. The timetable names Yamuna Shore City. Its exact turn and boarding point are unconfirmed."};
        if (r.id==="G-R17" || r.id==="N-R9") {
            const variant = r.id==="N-R9";
            return {...service,...road,name:garden+" ↔ "+airport+via,
                ...(variant ? {aliasOf:"G-R17",color:byId["G-R17"].color,directions:[road.directions[0],
                    {...road.directions[1],label:"22:00 → Botanical Garden"},
                    {...trunk.directions[1],label:"19:30 → City Centre",status:"Return destination as printed. City Centre road is provisional.",viaRoute:"N-R8",viaIndex:1}],
                    paths:[...road.paths,trunk.paths[1]]} : {}),
                note:variant ? "Shares G-R17 to the airport. The 19:30 return lists City Centre, the 22:00 return lists Botanical Garden."
                    : "Shares the N-R9 outbound corridor. Uses the direct Expressway to Pari Chowk, then the airport road."};
        }
        return {...service,...trunk,name:city+" ↔ "+airport+via,
            note:"N-R8 and Y-R26 share this road. Use the service code to check departure times."};
    });
    const references = {...network.routeReferenceStops};
    for (const id of ["N-R8","Y-R26"]) {
        const refs = {...references[id]};
        delete refs["Sector 37 (Phase 2)"];
        for (const [name,coordinates] of Object.entries(sharedPins)) {
            refs[name] = {coordinates,method:"midpoint_of_directional_road_references"};
        }
        references[id] = refs;
    }
    return {...network,routes,stops:{...network.stops,...sharedPins},routeReferenceStops:references};
}

export function serviceRoutes(network) {
    return network.routes.filter(r=>r.paths?.length && (!r.aliasOf || r.trips));
}
