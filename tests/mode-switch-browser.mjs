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
            document.addEventListener("animationend",event=>{
                if (event.animationName==="snap-roof" && event.target.closest(".assemble"))
                    sessionStorage.setItem("assembled",document.documentElement.dataset.reveal);
            },true);
            document.addEventListener("animationstart",event=>{
                if (event.animationName==="lift-roof" && event.target.closest(".unwind"))
                    window.wipeEnd = document.documentElement.dataset.reveal;
                if (event.animationName==="roll-in" && event.target.closest(".unwind")) window.logoSeparated = true;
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
        await page.locator(".install-web").click();
        for (const [selector,target,animation] of [[".simple-link","/simple.html","simple"],[".normal-link","/","normal"]]) {
            const button=page.locator(selector);
            await button.scrollIntoViewIfNeeded();
            const rect=await button.boundingBox();
            assert.ok(rect.height>=44 && rect.x>=0 && rect.x+rect.width<=width+1);
            await button.tap();
            await page.waitForURL("http://127.0.0.1:8776"+target);
            if (motion==="no-preference") {
                await page.waitForFunction(name=>window.wipeEnd===name && window.logoSeparated,animation);
                assert.equal(await page.evaluate(()=>sessionStorage.getItem("assembled")),animation);
            }
            else assert.equal(await page.evaluate(()=>document.documentElement.dataset.reveal),undefined);
            await page.waitForFunction(()=>!document.documentElement.dataset.reveal);
            assert.equal(await page.locator(".mode-wipe, #androidDownload[open]").count(),0);
        }
        assert.equal(visits.filter(v=>v==="/simple.html").length,1);
        console.log(width,motion,"round trip passed");
        await page.close();
    }
} finally { await browser.close(); }
