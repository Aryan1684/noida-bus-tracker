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
        await page.tap("#locate");
        await page.waitForSelector(".card");
        assert.match(await page.innerText(".card"),/550 m/);
        await fit();
        if (process.env.LEAFLET_DIR) {
            const credit = await page.locator(".leaflet-control-attribution").boundingBox();
            assert.ok(credit.height <= 36,"Keep the map credits compact");
            await page.tap(".card");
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
        assert.equal(await choices.first().getAttribute("aria-pressed"),"true");
        assert.match(await page.innerText("#summary"),/25.9 km ride · Est. ₹30/);
        assert.match(await choices.nth(2).innerText(),/Shortest · Phase 2/);
        const requests = calls.length;
        await choices.nth(1).tap();
        await page.waitForSelector(".card");
        assert.match(await page.innerText("#summary"),/Arrived at Botanical Garden/);
        assert.equal(await page.innerText(".card.arrived b"),"Arrived");
        if (process.env.LEAFLET_DIR) assert.equal(await page.locator(".bus-pin.arrived").count(),1);
        assert.equal(await page.locator(".coach").evaluate(el=>getComputedStyle(el).animationName),
            width===320?"none":"pull-in");
        assert.equal(calls.length,requests);
        await page.tap("#swap");
        await page.getByText("No approaching buses confirmed").waitFor();
        assert.equal(await choices.first().getAttribute("aria-pressed"),"true");
        assert.match(await page.innerText("#summary"),/26.9 km ride · Est. ₹30/);
        assert.match(await choices.nth(2).innerText(),/24.4 km/);
        await fit();
        assert.deepEqual(errors,[]);
        await page.close();
        console.log(width,"passed");
    }
} finally { await browser.close(); }
