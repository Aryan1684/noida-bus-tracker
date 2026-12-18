import assert from "node:assert/strict";
import { chromium } from "playwright";
const browser=await chromium.launch({headless:true});
try{
 for(const [theme,day] of [["christmas-2026","2026-12-17"],["christmas-2026","2026-12-25"],["newyear-2027","2027-01-01"]]){
  for(const [width,height] of [[320,640],[360,800],[390,844],[430,932],[768,1024],[1280,800]]){
   const context=await browser.newContext({viewport:{width,height},serviceWorkers:"block",reducedMotion:"reduce"});
   for(const path of ["index.html","fleet.html","sleep.html"]){
    const page=await context.newPage();
    const sleep=path==="sleep.html",now=Date.parse(day+(sleep?"T01:30:00+05:30":"T12:00:00+05:30"));
    await page.clock.setFixedTime(new Date(now));
    await page.route("**/*",async route=>{
      const u=new URL(route.request().url());
      if(u.hostname==="127.0.0.1"&&!u.pathname.includes("/api/"))return route.continue();
      if(u.pathname.includes("/api/")){
        const headers={"access-control-allow-origin":"*","access-control-allow-headers":"*","access-control-allow-methods":"GET,POST,OPTIONS"};
        if(route.request().method()==="OPTIONS")return route.fulfill({status:204,headers});
        return route.fulfill({json:u.pathname.endsWith("/web-status")?{enabled:sleep,kind:sleep?"sleep":null,server_time:now,sleep_start_at:Date.parse(day+"T00:30:00+05:30"),expires_at:Date.parse(day+"T04:45:00+05:30")}:u.pathname.includes("/buses")?{buses:[]}: {},headers});
      }return route.abort();
    });
    await page.goto("http://127.0.0.1:8765/"+path,{waitUntil:"domcontentloaded"});
    await page.waitForFunction(theme=>document.documentElement.classList.contains(theme),theme);
    await page.locator(".christmas-greeting").waitFor({state:"attached"});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),theme+" "+path+" "+width+" horizontal overflow");
    const banner=await page.locator(".christmas-greeting").boundingBox();
    assert.ok(banner&&banner.x>=-1&&banner.x+banner.width<=width+1,"Inline seasonal controls fit "+path+" "+width);
     assert.ok(await page.locator(".season-inline").evaluate(el=>!!el.closest(".finder-mast,.explorer-head,.content")),"No separate greeting card");
    if(sleep){
     await page.waitForFunction(()=>document.getElementById("countdown").textContent!=="--:--:--");
     const timer=await page.locator("#countdown").boundingBox(),clock=await page.locator(".clock").boundingBox();
     assert.ok(timer&&clock&&timer.x>=clock.x-1&&timer.x+timer.width<=clock.x+clock.width+1,"Countdown fits "+width);
     const actions=await page.locator(".actions").boundingBox();
     assert.ok(actions&&actions.x>=0&&actions.x+actions.width<=width+1,"Actions fit "+width);
    }
    if(path==="index.html"){
     const art=await page.locator(".christmas-bus-art").boundingBox(),mast=await page.locator(".finder-mast").boundingBox();
     assert.ok(art&&mast&&art.x>=mast.x-1&&art.x+art.width<=mast.x+mast.width+1,"Hero art fits "+width);
     if(theme==="christmas-2026"){const countdown=page.locator(".season-countdown");assert.ok(await countdown.isVisible());assert.equal(await countdown.textContent(),day==="2026-12-17"?"8 days to Christmas":"Merry Christmas!");
      const title=page.locator("#finder-title"),a=await title.locator(".season-title-line").boundingBox(),b=await title.locator(".season-title-accent").boundingBox();
      assert.ok(a&&b&&a.y+a.height<=b.y+1,"Headline lines must not overlap "+width);
      assert.ok(b.x>=mast.x&&b.x+b.width<=mast.x+mast.width+1,"Christmas ride headline fits "+width);
      assert.equal(await title.locator(".season-title-accent").textContent(),"Christmas ride.");
      const frost=page.getByRole("button",{name:"Toggle Frost Mode"});
      assert.equal(await frost.getAttribute("aria-pressed"),"true");
      await frost.click();assert.equal(await frost.getAttribute("aria-pressed"),"false");
      assert.equal(await page.evaluate(()=>document.documentElement.classList.contains("christmas-frost")),false);
      assert.equal(await page.evaluate(()=>localStorage.getItem("noidaUnifiedFrost")),"off");
      assert.equal(await page.locator(".christmas-toggle").count(),1);
      assert.ok(await page.locator(".christmas-snow").evaluate(el=>el.hidden));
      await frost.click();assert.equal(await frost.getAttribute("aria-pressed"),"true");
      assert.ok(await page.locator(".christmas-snow").evaluate(el=>el.hidden),"Reduced motion still wins over Frost Mode");
      await page.emulateMedia({reducedMotion:"no-preference"});
      await page.waitForFunction(()=>!document.querySelector(".christmas-snow").hidden);
       const snow=await page.locator(".christmas-snow").boundingBox();assert.ok(snow&&Math.abs(snow.x)<=1&&Math.abs(snow.y)<=1&&snow.width>=width-1&&snow.height>=height-1,"Snow covers viewport");
       assert.ok(await page.locator(".christmas-snow").evaluate(el=>getComputedStyle(el).pointerEvents==="none"&&el.children.length>=48),"Snow does not intercept controls");
      await frost.click();assert.ok(await page.locator(".christmas-snow").evaluate(el=>el.hidden));
      await frost.click();await page.emulateMedia({reducedMotion:"reduce"});
     }
     assert.equal(await page.locator("#placeSearch").count(),1);
     if(day==="2026-12-17"){
      const link=page.locator(".support-link");
      assert.ok(await link.isVisible());
      assert.equal(await link.getAttribute("href"),"support.html");
      await page.goto("http://127.0.0.1:8765/support.html");
      for(const value of ["20","50","100","200"]){
       await page.locator('input[name="amount"][value="'+value+'"]').check();
       const draft=new URL(await page.locator("#ask").getAttribute("href"));
       assert.equal(draft.protocol,"mailto:");
       assert.ok(draft.searchParams.get("body").includes("₹"+value+"."));
      }
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),"Support fits "+width);
     }
    }
    if(path==="fleet.html"){
     const map=await page.locator(".map-area").boundingBox();
     assert.ok(map&&map.height>=140,"Map remains usable "+width);
    }
    await page.close();
   }await context.close();
  }
 }
 console.log("Both seasonal themes checked at six phone/tablet/desktop widths.");
}finally{await browser.close();}

// Read-only production smoke test on the verification branch.
for (const [url, expected] of [
  ["https://noidabus.netlify.app/support.html", "Ask about contributing"],
  ["https://noidabus.netlify.app/", "Ways to contribute"],
  ["https://noidabus.netlify.app/app-experience.json", "Ask about contributing"],
  ["https://noida-bus-tracker.onrender.com/api/app-experience", "Ask about contributing"],
  ["https://noidabus.netlify.app/downloads/android.json", "2.1.17"]
]) {
  try {
    const response = await fetch(url+"?verify="+Date.now(), {signal:AbortSignal.timeout(14000)});
    const body=await response.text();
    console.log("SUPPORT-SMOKE",url,response.status,body.includes(expected)?"updated":"unconfirmed");
  } catch(e) { console.log("SUPPORT-SMOKE",url,e.name); }
}
