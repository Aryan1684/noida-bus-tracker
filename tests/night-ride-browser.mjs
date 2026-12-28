import assert from "node:assert/strict";
import { chromium } from "playwright";

// Start the frontend on localhost:8765. All API calls are intercepted.
const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
try {
  for (const width of [320,360,390,430,768,1280]) {
    const motion = width===390;
    const page = await browser.newPage({viewport:{width,height:800},hasTouch:true,
      serviceWorkers:"block", reducedMotion:motion?"no-preference":"reduce"});
    const errors=[];
    page.on("pageerror",e=>errors.push(e.message));
    page.setDefaultTimeout(6000);
    let awake=false;
    await page.route("**/*",route=>{
      const url = new URL(route.request().url());
      if (url.pathname.endsWith("/web-status")) {
        const now=Date.now();
        return route.fulfill({headers:{"access-control-allow-origin":"*"},json:{enabled:!awake,kind:"sleep",
          server_time:now,sleep_start_at:now-600000,expires_at:now+3600000}});
      }
      if (url.pathname==="/app-experience.json") return route.fulfill({json:{schema:1,events:[],slots:[]}});
      if (url.pathname==="/") return route.fulfill({contentType:"text/html",body:"Awake"});
      if (url.hostname==="127.0.0.1" && !url.pathname.includes("/api/")) return route.continue();
      return route.abort();
    });
    await page.goto("http://127.0.0.1:8765/sleep.html");
    await page.waitForFunction(()=>document.querySelector("#countdown").textContent!=="--:--:--");
    const button=page.locator("#pickup");
    const scene=page.locator(".scene");
    const fits=async()=>assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1 &&
      document.querySelector(".scene").clientWidth<=document.querySelector(".ride").clientWidth+1),"Fit "+width);
    await fits();
    const initial=await button.boundingBox();
    const checkStop=async()=>{
      const current=await button.boundingBox();
      for(const key of ["x","y","width","height"]) {
        assert.ok(Math.abs(current[key]-initial[key])<=1, "Pickup "+key+" shifted at "+width+" from "+initial[key]+" to "+current[key]);
      }
      const error=await page.evaluate(()=>{
        const center=selector=>{
          const rect=document.querySelector(selector).getBoundingClientRect();
          return rect.left+rect.width/2;
        };
        return Math.abs(center("#pickupPost rect")-center("#doorway path"));
      });
      assert.ok(error<=1,"Bus missed the stop by "+error+"px at "+width);
    };
    await checkStop();
    assert.equal(await page.locator(".kiosk text").last().textContent(),"CLOSED");
    assert.equal(await page.locator('image[href*="chai-stall"]').count(),0);
    const progress = page.locator("#progressBar");
    assert.ok(await progress.evaluate(el=>Math.abs(parseFloat(el.style.width)-100/7)<1));
    assert.equal(await page.locator(".paw.stamped").count(),0);
    assert.ok(await page.locator("#riders").evaluate(el=>performance.getEntriesByName(el.href.baseVal, "resource").length>0 ||
      performance.getEntriesByType("resource").some(r=>r.name.endsWith("/night-riders.webp") && r.decodedBodySize>0)));
    await button.focus();
    assert.ok(await button.evaluate(b=>b.matches(":focus-visible") && getComputedStyle(b).outlineStyle!=="none"));
    for(let i=1;i<=4;i++) {
      if(i===1) {
        await page.keyboard.press("Enter");
        if(motion) await button.evaluate(b=>b.click());
      } else if(i===2) await page.locator("#curbCat").tap();
      else await button.tap();
      if(motion && i<3) {
        await page.waitForSelector('.scene[data-arriving="'+i+'"]',{state:"attached"});
        assert.equal(await page.locator("#rider").getAttribute("href"),i===1?"#kulfi":"#biscuit");
      }
      await page.waitForSelector('#pickup:not([aria-disabled])');
      await checkStop();
      assert.equal(await scene.getAttribute("data-stop"),String(i%4));
      assert.equal(await page.locator(".paw.stamped").count(),i%4);
      assert.ok(await progress.evaluate(el=>Math.abs(parseFloat(el.style.width)-100/7)<1));
      if(i!==3) assert.equal(await page.locator("#rider").getAttribute("href"),["#chai","#kulfi","#biscuit"][i%4]);
      assert.equal(await page.locator(".kiosk").isVisible(),i===4);
      if(i===3){
        const download=page.waitForEvent("download");
        await page.locator("#postcard").tap();
        assert.equal((await download).suggestedFilename(),"good-night-noida.jpg");
      } else assert.ok(await page.locator("#postcard").isHidden());
      assert.equal(await page.locator("#passengers use").evaluateAll(seats=>seats.filter(s=>getComputedStyle(s).visibility==="visible").length),i%4);
      assert.equal(await page.locator("#stopSign").textContent(),["Botanical Garden","Sector 52","Pari Chowk","Home"][i%4]);
    }
    await page.locator("#wipeAll").tap();
    await page.locator("#penMode").tap();
    assert.equal(await page.locator("#penMode").getAttribute("aria-pressed"),"true");
    await page.keyboard.press("Escape");
    assert.ok(await page.locator("#mistPane").isHidden());
    await page.locator("#feedbackToggle").tap();
    assert.ok(await page.locator("#feedback select").first().evaluate(el=>el===document.activeElement));
    await page.addStyleTag({content:"html{font-size:200%}"});
    await fits();
    awake=true;
    await page.evaluate(()=>document.dispatchEvent(new Event("visibilitychange")));
    await page.waitForURL("http://127.0.0.1:8765/");
    assert.deepEqual(errors,[]);
    await page.close();
    console.log("PASS night ride",width);
  }
} finally { await browser.close(); }
