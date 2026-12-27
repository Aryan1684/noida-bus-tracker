// Run with the frontend served on 127.0.0.1:8776.
import assert from "node:assert/strict";
import { chromium } from "playwright";
const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
try {
    for (const [width,motion] of [[360,"no-preference"],[320,"reduce"]]) {
        const page = await browser.newPage({viewport:{width,height:780},hasTouch:true,
            reducedMotion:motion,serviceWorkers:"block"});
        const visits = [];
        page.setDefaultTimeout(10000);
        await page.addInitScript(()=>{
            localStorage.setItem("noidaTrackerWarningAcknowledged","true");
            window.addEventListener("pagereveal",e=>{
                if (e.viewTransition) e.viewTransition.ready.then(()=>{
                    window.reveals = document.getAnimations().map(a=>a.animationName);
                });
            });
        });
        await page.route("**/*",route=>{
            const url = new URL(route.request().url());
            if (url.origin==="http://127.0.0.1:8776") return route.continue();
            if (url.pathname.startsWith("/api/")) {
                if (url.pathname.endsWith("/analytics/event") && route.request().method()==="POST") {
                    const event = route.request().postDataJSON();
                    if (event.event_name==="page_view") visits.push(event.path);
                }
                return route.fulfill({json:{enabled:false,buses:[]},headers:{"access-control-allow-origin":"*","access-control-allow-headers":"*"}});
            }
            return route.abort();
        });
        await page.goto("http://127.0.0.1:8776/");
        for (const [selector,target,animation] of [[".simple-link","/simple.html","lift-sheet"],[".normal-link","/","lower-sheet"]]) {
            const button=page.locator(selector);
            await button.scrollIntoViewIfNeeded();
            const rect=await button.boundingBox();
            assert.ok(rect.height>=44 && rect.x>=0 && rect.x+rect.width<=width+1);
            await button.tap();
            await page.waitForURL("http://127.0.0.1:8776"+target);
            if (motion==="no-preference") await page.waitForFunction(name=>window.reveals?.includes(name),animation);
            else assert.equal(await page.evaluate(()=>document.documentElement.dataset.reveal),undefined);
            await page.waitForFunction(()=>!document.documentElement.dataset.reveal);
        }
        assert.equal(visits.filter(v=>v==="/simple.html").length,1);
        console.log(width,motion,"round trip passed");
        await page.close();
    }
} finally { await browser.close(); }
