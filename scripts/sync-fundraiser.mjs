// Sync only confirmed amounts. This script never contacts Sygil or deploys anything.
import { readFileSync, writeFileSync } from "node:fs";
const root = new URL("../", import.meta.url);
const read = path => readFileSync(new URL(path, root), "utf8");
const source = read("frontend/support.js");
function rupees(key) {
    const match = source.match(new RegExp("const " + key + " = (\\d+);"));
    if (!match || !Number.isSafeInteger(Number(match[1]))) throw Error("Invalid " + key);
    return Number(match[1]);
}
const amount = rupees("confirmedINR");
const goal = rupees("goalINR");
if (!goal) throw Error("Fundraising goal must be positive");
const money = n => "₹" + n.toLocaleString("en-IN");
// Android 2.1.16 and 2.1.17 render a plain ListTile, with a link to the full meter.
const body = amount >= goal
    ? "Thank you! We reached our " + money(goal) + " Google Play goal. View the final Sygil contribution total."
    : money(amount) + " of " + money(goal) + " confirmed (" + Math.floor(amount * 100 / goal) +
      "%). Tap for progress and optional contributions via Sygil. Tracking stays free.";
const paths = ["Backend/services/seasonal_defaults.json", "frontend/app-experience.json", "mobile/assets/app-experience.json"];
for (const path of paths) {
    const config = JSON.parse(read(path));
    const slot = config.slots.find(item => item.id === "support");
    if (!slot || slot.kind !== "support" || slot.path !== "support.html" || body.length > 180)
        throw Error("Invalid support card in " + path);
    if (slot.body === body) continue;
    if (process.argv.includes("--check")) throw Error("Run node scripts/sync-fundraiser.mjs to update " + path);
    slot.body = body;
    writeFileSync(new URL(path, root), JSON.stringify(config, null, 2) + "\n");
}
