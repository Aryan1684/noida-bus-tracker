// Requested asynchronously in the head and reused by fleet-map. Static roads
// can load during the status check. Live GPS must wait for the site gate.
import {loadNetwork} from "./fleet-motion.mjs";

loadNetwork().catch(()=>{}); // The view handles errors, including offline retry.
let initial = trackerReady.then(open => {
    if (!open || document.hidden) return null;
    return requestFleet();
}).catch(error=>({error}));

function requestFleet() {
    return (window.NoidaApiConfig?.fetchFleet || fetch)(TRACKER_API + "/api/buses", {
        cache:"no-store",signal:AbortSignal.timeout(19000)
    });
}

export async function fleetResponse() {
    const first = initial;
    initial = null;
    const result = await first;
    if (result?.error) throw result.error;
    return result || requestFleet();
}
