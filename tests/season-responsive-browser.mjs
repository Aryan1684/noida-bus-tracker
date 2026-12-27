import assert from "node:assert/strict";
import { chromium } from "playwright";
import { execFileSync } from "node:child_process";
execFileSync(process.execPath, ["scripts/sync-fundraiser.mjs","--check"], {stdio:"inherit"});
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH});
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
      if(u.pathname==="/app-experience.json"){
       const event=theme==="christmas-2026"
        ?{id:"christmas-2026",start:"2026-12-17T00:00:00+05:30",end:"2026-12-27T00:00:00+05:30",title:"Christmas ride",greeting:"Merry Christmas, Noida!",description:"A little winter magic on every electric ride.",color:"#176C61",accent:"#FFE2A1",effect:"snow",sleep_title:"Santa’s last stop",sleep_message:"The Fleet Map is taking a festive nap."}
        :{id:"new-year-2027",start:"2026-12-31T00:00:00+05:30",end:"2027-01-02T00:00:00+05:30",title:"Next stop: 2027",greeting:"Happy New Year, Noida!",description:"New journeys, same electric dreams.",color:"#51417D",accent:"#F7D795",effect:"confetti",sleep_title:"Midnight express is resting",sleep_message:"Nearby buses remain available."};
       return route.fulfill({json:{schema:1,events:[event],slots:[]},headers:{"cache-control":"no-store"}});
      }
      if(u.hostname==="127.0.0.1"&&!u.pathname.includes("/api/"))return route.continue();
      if(u.pathname.includes("/api/")){
        const headers={"access-control-allow-origin":"*","access-control-allow-headers":"*","access-control-allow-methods":"GET,POST,OPTIONS"};
        if(route.request().method()==="OPTIONS")return route.fulfill({status:204,headers});
        return route.fulfill({json:u.pathname.endsWith("/web-status")?{enabled:sleep,kind:sleep?"sleep":null,server_time:now,sleep_start_at:Date.parse(day+"T00:30:00+05:30"),expires_at:Date.parse(day+"T04:45:00+05:30")}:u.pathname.includes("/buses")?{buses:[]}: {},headers});
      }return route.abort();
    });
    await page.goto("http://127.0.0.1:8765/"+path,{waitUntil:"domcontentloaded"});
    const expected=sleep && day==="2026-12-17" ? null : theme;
    if(!expected){
      await page.waitForFunction(()=>document.getElementById("countdown").textContent!=="--:--:--");
      assert.equal(await page.locator(".christmas-greeting,.christmas-snow").count(),0);
    } else {
    await page.waitForFunction(theme=>document.documentElement.classList.contains(theme),expected);
    const slot = path==="index.html" ? "#weatherActions" : ".christmas-greeting";
    await page.locator(slot+" .christmas-toggle").waitFor({state:"attached"});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),theme+" "+path+" "+width+" horizontal overflow");
    const banner=await page.locator(slot).boundingBox();
    assert.ok(banner&&banner.x>=-1&&banner.x+banner.width<=width+1,"Inline seasonal controls fit "+path+" "+width);
    assert.ok(await page.locator(slot).evaluate(el=>!!el.closest("#noidaWeather,.explorer-head,.content")),"Inline controls");
    }
    if(sleep){
     await page.waitForFunction(()=>document.getElementById("countdown").textContent!=="--:--:--");
     const timer=await page.locator("#countdown").boundingBox(),clock=await page.locator(".clock").boundingBox();
     assert.ok(timer&&clock&&timer.x>=clock.x-1&&timer.x+timer.width<=clock.x+clock.width+1,"Countdown fits "+width);
     const actions=await page.locator(".actions").boundingBox();
     assert.ok(actions&&actions.x>=0&&actions.x+actions.width<=width+1,"Actions fit "+width);
    }
    if(path==="index.html"){
     const mast=await page.locator("#noidaWeather").boundingBox();
     assert.equal(await page.locator(".simple-link .mode-new").textContent(),"New");
     assert.equal((await page.locator(".finder-fleet-link").textContent()).trim(),"3D Fleet Map");
     const scene=page.locator(".weather-scene");
     assert.ok(await scene.isVisible() && await scene.locator(".weather-bus").isVisible() && await scene.locator(".aqua-train").isVisible());
     assert.ok(await scene.evaluate(el=>getComputedStyle(el).overflowX==="hidden" || getComputedStyle(el.parentElement).overflowX==="hidden"));
     assert.ok(await page.locator(".weather-copy").evaluate(el=>el.scrollWidth<=el.clientWidth+1));
     if(width<=430){
      const fleet=page.locator(".finder-fleet-link"), effects=page.locator(".christmas-toggle");
      const f=await fleet.boundingBox(), e=await effects.boundingBox();
      assert.ok(mast.height<=245,"Mobile transit scene fits "+width+" actual "+mast.height);
      assert.ok(f&&e&&f.x+f.width<=e.x+1&&f.height>=44&&e.height>=44,"Separate tap targets "+width);
      for(const button of [fleet,effects]){
       assert.ok(await button.evaluate(el=>{const r=el.getBoundingClientRect();return el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))}),"Header controls unobstructed "+width);
      }
      const map=await page.locator("#nearby-map").boundingBox();
      console.log(theme, width, "mast height",mast.height,"map top",map.y);
      assert.ok(map.y < height + mast.height, "Map reachable in one short scroll "+width);
     }
     if(theme==="christmas-2026"){
      assert.equal(await page.locator(".weather-region").textContent(),"Merry Christmas, Noida!");
      assert.equal(await page.locator("#finder-title").textContent(),"Find your bus");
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
      const meter=page.locator("[data-play-meter] progress");
      const amount=await meter.evaluate(el=>el.value);
      assert.equal(await meter.evaluate(el=>el.max),2500);
      const nearby=page.locator("#nearby-results .nearby-fundraiser");
      assert.equal(await nearby.isVisible(),amount<2500);
      if(amount<2500){
       assert.equal(await nearby.getAttribute("href"),"support.html");
       const bar=nearby.locator("progress");
       assert.deepEqual(await bar.evaluate(el=>[el.value,el.max]),[amount,2500]);
       const card=await nearby.boundingBox(),track=await bar.boundingBox();
       assert.ok(track&&track.width>120&&track.height>=4&&track.x>=card.x&&track.x+track.width<=card.x+card.width+1,"Nearby meter fits "+width);
       assert.ok(card.height>=44&&card.height<=66,"Compact tap target "+width);
       assert.ok(await nearby.evaluate(el=>el.scrollWidth<=el.clientWidth+1),"No horizontal scrolling "+width);
       assert.ok((await nearby.innerText()).includes("₹"+amount.toLocaleString("en-IN")+" / ₹2,500"));
      }
      await page.goto("http://127.0.0.1:8765/support.html");
      assert.equal(await meter.evaluate(el=>el.value),amount);
      if(amount<2500){
      assert.equal(await page.locator("#contribute").getAttribute("href"),"https://www.sygil.app/noidabus");
      assert.equal(await page.locator("#contribute").getAttribute("target"),"_blank");
      const qr = page.locator(".support-qr img");
      await qr.scrollIntoViewIfNeeded();
      await qr.evaluate(img=>img.decode());
      assert.ok(await qr.evaluate(img=>img.complete&&img.naturalWidth>0));
      }else assert.equal(await page.locator("#contribute").count(),0);
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),"Support fits "+width);
     }
    }
    if(path==="fleet.html"){
     assert.ok(await page.locator(".support-egg").isVisible());
     const map=await page.locator(".map-area").boundingBox();
     assert.ok(map&&map.height>=140,"Map remains usable "+width);
    }
    await page.close();
   }await context.close();
  }
 }
 // A failed remote schedule fetch must not reactivate hard-coded seasonal dates.
 {
  const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:"block",reducedMotion:"reduce"});
  const page=await context.newPage();
  await page.clock.setFixedTime(new Date("2026-12-25T12:00:00+05:30"));
  await page.route("**/*",async route=>{
   const u=new URL(route.request().url());
   if(u.pathname==="/app-experience.json")return route.abort();
   if(u.hostname==="127.0.0.1"&&!u.pathname.includes("/api/"))return route.continue();
   if(u.pathname.includes("/api/")){
    const headers={"access-control-allow-origin":"*","access-control-allow-headers":"*","access-control-allow-methods":"GET,POST,OPTIONS"};
    if(route.request().method()==="OPTIONS")return route.fulfill({status:204,headers});
    return route.fulfill({json:u.pathname.endsWith("/web-status")?{enabled:false,kind:null,server_time:Date.parse("2026-12-25T12:00:00+05:30")}:u.pathname.includes("/buses")?{buses:[]}:{},headers});
   }
   return route.abort();
  });
  await page.goto("http://127.0.0.1:8765/index.html",{waitUntil:"domcontentloaded"});
  assert.equal(await page.locator(".christmas-greeting,.christmas-snow").count(),0,"Unavailable remote schedule must leave seasonal themes disabled");
  assert.equal(await page.evaluate(()=>document.documentElement.classList.contains("season-2026")),false);
  await context.close();
 }
 // Exercise the support flow with a deterministic clock and the real script/styles.
 for (const width of [320, 390, 1280]) {
  const context=await browser.newContext({viewport:{width,height:740},serviceWorkers:"block",reducedMotion:"reduce"});
  const page=await context.newPage();
  await page.clock.install({time:new Date("2026-12-18T10:00:00+05:30")});
  await page.route("**/support-test.html*", route=>route.fulfill({contentType:"text/html; charset=utf-8",body:`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/support-prompt.css?v=4"><button class="support-egg">✦</button><input id="search"><dialog id="warning">Notice</dialog>
    <a class="nearby-fundraiser" hidden><span data-nearby-total></span><progress></progress></a>
    <div id="warningModal" class="hidden" hidden aria-modal="true" role="dialog">
      <button id="warningAcceptBtn"><span>Continue to tracker</span></button>
      <button id="warningCloseBtn">Close welcome</button>
      <button id="warningFeedbackBtn">Feedback</button>
    </div>
    <script>
      const notice=document.getElementById("warningModal");
      notice.addEventListener("click",()=>{notice.hidden=true;notice.classList.add("hidden")});
    </script><script src="/support.js?v=6" defer></script>`}));
  // Simulate receipts in this isolated browser only. Never change the public total.
  let receipts=100;
  await page.route("**/support.js*",async route=>{
   const response=await route.fetch();
   const body=(await response.text()).replace(/const confirmedINR = \d+;/,"const confirmedINR = "+receipts+";");
   await route.fulfill({response,body});
  });
  await page.goto("http://127.0.0.1:8765/support-test.html");
  const prompt=page.locator("#support-prompt"), egg=page.locator(".support-egg");
  assert.ok(await prompt.isHidden());
  assert.deepEqual(await page.locator(".nearby-fundraiser progress").evaluate(el=>[el.value,el.max]),[100,2500]);
  await page.clock.runFor(44000);
  assert.ok(await prompt.isHidden(),"Never prompt before 45 seconds");
  await page.evaluate(()=>document.querySelector("#warning").showModal());
  await page.clock.runFor(1000);
  assert.ok(await prompt.isHidden(),"Do not interrupt a blocking notice");
  await page.evaluate(()=>document.querySelector("#warning").close());
  await page.clock.runFor(1000);
  assert.ok(await prompt.isVisible(),"Show once eligible after 45s");
  assert.match(await prompt.innerText(),/₹100 of ₹2,500/);
  const box=await prompt.boundingBox();
  assert.ok(box&&box.x>=0&&box.x+box.width<=width,"Prompt fits viewport");
  assert.equal(await prompt.locator("a").getAttribute("href"),"support.html");
  await prompt.locator("button").click();
  assert.ok(await prompt.isHidden());
  await page.reload();
  await page.clock.runFor(46000);
  assert.ok(await prompt.isHidden(),"Daily cooldown survives refresh");
  await egg.click();
  assert.ok(await prompt.isVisible());
  assert.match(await prompt.locator("h2").textContent(),/found a little heart/i);
  await page.keyboard.press("Escape");
  assert.ok(await prompt.isHidden());
  assert.ok(await egg.evaluate(el=>el===document.activeElement));
  await page.evaluate(()=>{localStorage.clear();sessionStorage.clear()});
  await page.reload();
  await page.evaluate(()=>Object.defineProperty(document,"hidden",{configurable:true,value:true}));
  await page.evaluate(()=>document.dispatchEvent(new Event("visibilitychange")));
  await page.clock.runFor(50000);
  assert.ok(await prompt.isHidden(),"Background time does not count");
  await page.evaluate(()=>{Object.defineProperty(document,"hidden",{configurable:true,value:false});document.dispatchEvent(new Event("visibilitychange"))});
  await page.clock.runFor(46000);
  assert.ok(await prompt.isVisible());
  await page.evaluate(()=>{localStorage.clear();sessionStorage.clear()});
  async function welcomeClick(selector){
   await page.locator("#warningModal").evaluate(el=>{el.hidden=false;el.classList.remove("hidden")});
   await page.locator(selector).click();
  }
  await page.reload();
  await welcomeClick("#warningFeedbackBtn");
  assert.ok(await prompt.isHidden(),"Feedback path is not interrupted");
  await welcomeClick("#warningAcceptBtn span");
  assert.ok(await prompt.isVisible(),"Show immediately after welcome");
  await prompt.getByRole("button").click();
  await page.clock.runFor(47000);
  assert.ok(await prompt.isHidden(),"No second reminder after 45 seconds");
  await page.reload();
  await welcomeClick("#warningCloseBtn");
  assert.ok(await prompt.isHidden(),"Welcome respects cooldown");
  await page.evaluate(()=>{localStorage.clear();sessionStorage.clear()});
  await page.reload();
  await welcomeClick("#warningCloseBtn");
  assert.ok(await prompt.isVisible());
  await page.keyboard.press("Escape");
  assert.ok(await prompt.isHidden());
  await page.evaluate(()=>{localStorage.clear();sessionStorage.clear()});
  receipts=2500;
  await page.reload();
  await welcomeClick("#warningAcceptBtn");
  await page.clock.runFor(46000);
  assert.ok(await prompt.isHidden(),"Fully funded campaign stops automatic prompts");
  assert.ok(await page.locator(".nearby-fundraiser").isHidden(),"Stop soliciting in Nearby Buses");
  await page.route(/^https?:\/\/(?!127\.0\.0\.1:8765\/)/,route=>route.abort());
  await page.goto("http://127.0.0.1:8765/support.html");
  assert.equal(await page.locator("[data-play-meter] progress").evaluate(el=>el.value),2500);
  assert.equal(await page.locator("#contribute, .support-qr").count(),0);
  await context.close();
 }
 console.log("Contribution prompt, cooldown, map surprise, foreground timing and payment link checked.");
 console.log("Both seasonal themes checked at six phone/tablet/desktop widths.");
}finally{await browser.close();}
