import {chromium} from "playwright";
import {fileURLToPath} from "node:url";
import assert from "node:assert/strict";

const frontend = fileURLToPath(new URL("../frontend/", import.meta.url));
const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
try {
    for (const width of [360, 1280]) {
        const page = await browser.newPage({viewport:{width,height:820}, reducedMotion:"reduce"});
        await page.route("**/*", route => {
            const url = new URL(route.request().url());
            if (url.origin === "https://tracker.test" && /^\/(index\.html|[\w-]+\.css|nearby\.js)$/.test(url.pathname)) {
                return route.fulfill({path:frontend+url.pathname});
            }
            return route.abort();
        });
        await page.goto("https://tracker.test/index.html");
        await page.addScriptTag({path:frontend+"traffic-polling.js"});
        await page.addScriptTag({path:frontend+"fleet-routes.js"});
        await page.addScriptTag({path:frontend+"verified-speed-chart.js"});
        await page.evaluate(()=>{window.TRACKER_API = location.origin;});
        await page.addScriptTag({path:frontend+"app.js"});
        await page.evaluate(()=>{
            // Replace the external map renderer. Keep the real sorting, cards, states and click handlers.
            window.markers = new Set();
            window.updateOrCreateBusMarker = bus => markers.add(bus.bus_id);
            window.items = Array.from({length:23}, (_,i)=>({
                bus_id:"UP14TT"+(1000+i), gps_fix_time:Date.now()/1000,
                latitude:28.55,longitude:77.35,speed:17,distance_km:i/10,
                gps_age_seconds:2,vehicle_status:"live",nearby_place:"Botanical Garden"
            }));
            showLoadingState();
            displayBuses(items);
        });
        const cards = page.locator("#busList .bus-card");
        const more = page.locator("#moreBuses");
        assert.equal(await cards.count(),10);
        assert.equal(await page.evaluate(()=>markers.size),23);
        assert.equal(await page.locator("#jumpCount").textContent(),"23");
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth + 1));
        await more.click({timeout:4000});
        assert.equal(await cards.count(),20);
        await page.evaluate(()=>displayBuses(items));
        assert.equal(await cards.count(),20);
        await page.evaluate(()=>selectBus("UP14TT1022","marker"));
        assert.equal(await cards.first().getAttribute("id"),"bus-card-UP14TT1022");
        await more.click({timeout:4000});
        assert.equal(await cards.count(),23);
        assert.ok(await more.isHidden());
        await page.evaluate(()=>displayBuses([]));
        assert.ok(await page.locator("#emptyState").isVisible());
        await page.close();
    }
} finally {
    await browser.close();
}
