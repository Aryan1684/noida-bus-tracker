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
    const button=page.locator("#pauseRide");
    const scene=page.locator(".scene");
    const fits=async()=>assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1 &&
      document.querySelector(".scene").clientWidth<=document.querySelector(".ride").clientWidth+1),"Fit "+width);
    await fits();
    const checkStop=async index=>{
      assert.equal(await scene.getAttribute("data-stop"),String(index));
      assert.equal(await page.locator("#stopSign").textContent(),["Botanical Garden","Sector 52","Pari Chowk"][index]);
      assert.equal(await page.locator(".kiosk").isVisible(),index===0);
      assert.equal(await page.locator(".platform").isVisible(),index===1);
      const crossing=await page.locator(".express").evaluate(el=>el.getAnimations().some(a=>a.animationName==="cross"));
      assert.equal(crossing,index===1,"Start the train only when Sector 52 appears");
      const error=await page.evaluate(()=>{
        const center=selector=>{
          const rect=document.querySelector(selector).getBoundingClientRect();
          return rect.left+rect.width/2;
        };
        return Math.abs(center("#pickupPost rect")-center("#doorway path"));
      });
      assert.ok(error<=1,"Bus missed the stop by "+error+"px at "+width);
    };
    await checkStop(0);
    assert.equal(await page.locator(".kiosk text").last().textContent(),"CLOSED");
    assert.equal(await page.locator("#pickup,#waiting,#postcard,.ride-controls").count(),0);
    assert.ok(await page.locator("#progressBar").evaluate(el=>Math.abs(parseFloat(el.style.width)-100/7)<1));
    assert.equal(await button.isVisible(),motion);
    if(motion) {
      await button.focus();
      assert.ok(await button.evaluate(b=>b.matches(":focus-visible") && getComputedStyle(b).outlineStyle!=="none"));
      await page.keyboard.press("Enter");
      await page.waitForSelector(".scene.offscreen");
      const time=await page.locator("#countdown").textContent();
      await page.waitForFunction(value=>document.querySelector("#countdown").textContent!==value,time);
      assert.ok(await page.locator(".door").first().evaluate(el=>el.getAnimations()[0].playState==="paused"));
      await button.tap();
      // Advance only the artwork, without changing the status clock.
      for (const stop of [1,2,0]) {
        for (const selector of [".door","#coach","#roadside","#coach"]) {
          await page.waitForFunction(sel=>document.querySelector(sel).getAnimations()
            .some(a=>a.playState==="running"),selector);
          await scene.evaluate(el=>el.getAnimations({subtree:true}).forEach(a=>{
            if(a.constructor.name==="Animation" && a.playState==="running") a.finish();
          }));
        }
        await page.waitForFunction(()=>document.querySelector(".door").getAnimations().length>0);
        await checkStop(stop);
      }
      await page.emulateMedia({reducedMotion:"reduce"});
      await button.waitFor({state:"hidden"});
      await checkStop(0);
    }
    assert.equal(await page.locator("#coach").evaluate(el=>el.getAnimations().length),0);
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
