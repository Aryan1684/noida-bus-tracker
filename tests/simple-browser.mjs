import assert from "node:assert/strict";
import { chromium } from "playwright";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../frontend/",import.meta.url));
const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
try {
    for (const width of [320,390,430,1280]) {
        const page = await browser.newPage({viewport:{width,height:740},hasTouch:true,
            permissions:["geolocation"],geolocation:{latitude:28.56,longitude:77.34}});
        page.setDefaultTimeout(4500);
        const errors = [], calls = [];
        if (width===320) await page.emulateMedia({reducedMotion:"reduce"});
        page.on("pageerror",err=>errors.push(err.message));
        await page.route("**/*",route=>{
            const u = new URL(route.request().url());
            if (u.pathname.startsWith("/api/buses")) {
                calls.push(u.pathname);
                if (u.pathname.endsWith("/nearby")) {
                    assert.equal(u.searchParams.get("radius"),"5");
                    const fix = (bus_id,m)=>({bus_id,latitude:28.56+m*180/(6371000*Math.PI),
                        longitude:77.34,distance_km:Number((m/1000).toFixed(2)),gps_age_seconds:12});
                    return route.fulfill({json:{feed_state:"available",buses:[
                        fix("OUTSIDE",6200),fix("ROUNDED",5001),fix("EDGE",5000),fix("NEAR",550)
                    ]}});
                }
                return route.fulfill({json:{feed_state:"available",buses:[{bus_id:"TEST123",distance_km:0.55,
                    latitude:28.564628,longitude:77.334834,route_id:"R1",route_path_id:"N-R01-BOTANICAL-OUT",
                    gps_age_seconds:15,speed:30,route_confidence:"high"}]}});
            }
            if (u.pathname.startsWith("/api/")) return route.fulfill({json:{enabled:false}});
            if (u.hostname==="tracker.test") return route.fulfill({path:root+u.pathname});
            if (process.env.LEAFLET_DIR && u.hostname==="unpkg.com")
                return route.fulfill({path:process.env.LEAFLET_DIR+"/"+u.pathname.split("/").pop()});
            return route.abort();
        });
        await page.goto("https://tracker.test/simple.html");
        const fit = async()=>assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
        assert.deepEqual(calls,[]);
        assert.equal(await page.locator("header img").getAttribute("src"),"assets/noida-bus-tracker-mark.svg");
        await page.waitForFunction(()=>document.querySelector("header img").naturalWidth>0);
        assert.equal(await page.locator("form").isVisible(),false);
        await page.tap("#locate");
        await page.waitForSelector(".card");
        assert.match(await page.innerText(".card"),/550 m/);
        assert.deepEqual(await page.locator(".card").evaluateAll(cards=>cards.map(c=>c.firstChild.firstChild.textContent)),["NEAR","EDGE"]);
        assert.equal(await page.locator("#summary").isVisible(),false);
        await fit();
        if (process.env.LEAFLET_DIR) {
            const credit = await page.locator(".leaflet-control-attribution").boundingBox();
            assert.ok(credit.height <= 36,"Keep the map credits compact");
            await page.locator(".card").first().tap();
            await page.waitForSelector(".leaflet-popup");
        }
        await page.tap('a[href="#trip"]');
        await page.selectOption("#from","Sector 52 Metro Station");
        await page.selectOption("#to","Pari Chowk Gol Chakkar");
        await page.tap("#find");
        await page.waitForSelector(".card");
        assert.match(await page.innerText(".card"),/~\d+ min/);
        assert.match(await page.innerText("#summary"),/Next bus.*min[\s\S]*₹/);
        await fit();
        await page.tap("#swap");
        await page.getByText("No approaching buses confirmed").waitFor();
        assert.deepEqual(calls,["/api/buses/nearby","/api/buses","/api/buses"]);
        await page.selectOption("#from","Botanical Garden");
        await page.selectOption("#to","Pari Chowk Gol Chakkar");
        await page.tap("#find");
        await page.getByText("No approaching buses confirmed").waitFor();
        await fit();
        const choices = page.locator("#choices button");
        assert.equal(await choices.count(),6);
        if (process.env.LEAFLET_DIR) assert.deepEqual(await page.locator(".trip-stop").allTextContents(),["A","B"]);
        assert.match(await choices.first().innerText(),/Preferred · Expressway/);
        assert.match(await page.innerText("footer"),/All fares are estimates. The actual fare may differ/);
        for (const option of (await choices.allTextContents()).filter(s=>s.includes("₹"))) {
            assert.match(option,/Est. ₹/);
        }
        assert.equal(await choices.first().getAttribute("aria-pressed"),"true");
        assert.match(await page.innerText("#summary"),/25.9 km ride · Estimated fare ₹30/);
        assert.match(await choices.nth(2).innerText(),/Shortest · Phase 2/);
        const requests = calls.length;
        await choices.nth(1).tap();
        await page.waitForSelector(".card");
        assert.match(await page.innerText("#summary"),/Arrived at Botanical Garden/);
        assert.equal(await page.innerText(".card.arrived b"),"Arrived");
        if (process.env.LEAFLET_DIR) assert.equal(await page.locator(".bus-pin.arrived").count(),1);
        assert.equal(await page.locator("#city,.coach").count(),0);
        assert.ok(await page.locator("#summary").evaluate(el=>el.closest("section") && el.offsetHeight<=64));
        assert.equal(calls.length,requests);
        await page.tap("#swap");
        await page.getByText("No approaching buses confirmed").waitFor();
        assert.equal(await choices.first().getAttribute("aria-pressed"),"true");
        assert.match(await page.innerText("#summary"),/26.9 km ride · Estimated fare ₹30/);
        assert.match(await choices.nth(2).innerText(),/24.4 km/);
        await fit();
        assert.deepEqual(errors,[]);
        await page.close();
        console.log(width,"passed");
    }
} finally { await browser.close(); }
