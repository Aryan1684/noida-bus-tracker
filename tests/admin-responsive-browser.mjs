import assert from "node:assert/strict";
import { chromium } from "playwright";
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH});
const timestamp=1796550000;
const fixture={available:true,window:"24h",process_started_at:timestamp,coverage_started_at:timestamp,history_saved_at:timestamp,uptime_seconds:3600,process_starts:2,lifetime:{accepted:120,rejected:3,hits:40,misses:60},today:{accepted:100,rejected:2},groups:[{name:"fleet",accepted:90,rejected:2}],series:Array.from({length:24},(_,i)=>({time:timestamp+i*3600,recorded:i>0,accepted:i?i*2:null,rejected:i?1:null,hits:i?3:null,misses:i?7:null})),starts:[timestamp]};
try{
 for(const width of [360,768,1440]){
  const page=await browser.newPage({viewport:{width,height:900}});
  let enabled=true, events=[{enabled:true,id:"test-ride",title:"Test ride",effect:"snow",color:"#176C61",accent:"#FFE2A1",
   start:new Date(Date.now()-3600000).toISOString(),end:new Date(Date.now()+3600000).toISOString()}];
  const defaults=[{...events[0],id:"default-ride",title:"Default ride"}];
  const writes=[];
  await page.addInitScript(()=>sessionStorage.setItem("noidaBusAdminToken","test-fixture"));
  await page.route("**/*",async route=>{
   const url=new URL(route.request().url());
   if(url.hostname==="127.0.0.1"&&url.port==="8765")return route.continue();
   if(url.pathname.startsWith("/api/")){
    const headers={"access-control-allow-origin":"*","access-control-allow-headers":"*","access-control-allow-methods":"GET,POST,OPTIONS"};
    if(route.request().method()==="OPTIONS")return route.fulfill({status:204,headers});
    if(url.pathname==="/api/admin/route-observations"){
     if(route.request().headers()["x-admin-token"]!=="test-fixture")return route.fulfill({status:401,headers});
     return route.fulfill({headers,json:{buses:[
      {bus_id:"OLD",route_counts:{R1:9},observed_slots:13},
      {bus_id:"NEW",route_counts:{R2:15},observed_slots:25,verified_slots:20,majority_route:"R2",majority_slots:15,history_bonus:0.4}
     ]}});
    }
    if(url.pathname==="/api/admin/seasonal-theme"){
     if(route.request().headers()["x-admin-token"]!=="test-fixture")return route.fulfill({status:401,headers});
     if(route.request().method()==="POST"){
      ({enabled,events}=route.request().postDataJSON());
      writes.push(events);
     }
     return route.fulfill({json:{schema:1,enabled,events,defaults},headers});
    }
    const data=url.pathname==="/api/admin/traffic/history"?{...fixture,window:url.searchParams.get("window")||"24h"}:url.pathname==="/api/admin/traffic"?{admission:{enabled:true,groups:{fleet:{limit:16,in_flight:1,accepted:4,rejected:0}}},fleet_cache:{hits:1,misses:3}}:url.pathname==="/api/admin/analytics"?{storage:"supabase-postgresql",page_activity:[{name:"Simple Mode",path:"/simple.html",visitors:4,views:7},{name:"Support",path:"/support.html",views:8,visitors:3},{name:"Reports & Feedback",path:"/reports.html",views:2,visitors:1}],recent_events_by_platform:{web:[{event:"page_view",path:"/support.html",page_name:"Support"}]},period_label:"Last 24 hours",daily_platform_usage:{days:[{date:"2026-12-06",website:11,android:5}]},platforms:[{name:"web",visitors:11,events:22,sessions:12,visitor_share:.6875},{name:"android",visitors:5,events:8,sessions:5,visitor_share:.3125}],audience_downloads:{website_active:11,android_active:5,apk_download_clicks:8,unique_download_visitors:6,apk_download_clicks_all_time:35}}:url.pathname==="/api/admin/mobile-analytics"?{period_label:"Last 24 hours",models:[{name:"realme GT 6T",codes:["RMX3853"],count:3,active_users:1,versions:[{version:"2.1.16",count:2},{version:"2.1.15",count:1}],last_active_at:"2026-12-08T04:00:00Z"},{name:"CPH2447",codes:["CPH2447"]},{name:"Unknown phone model",codes:["MODEL-X888"]},{name:"SM-A556E/DS",codes:["SM-A556E/DS"]},{name:"Unknown model",codes:[]}]}:{};
    return route.fulfill({json:data,headers});
   }
   return route.abort();
  });
  await page.goto("http://127.0.0.1:8765/admin.html");
  await page.waitForFunction(()=>document.getElementById("historyTotal")?.textContent==="123");
  await page.click("#loadRouteHistory");
  await page.waitForSelector("#routeHistoryRows tr:nth-child(2)",{timeout:6000});
  const historyRows=await page.locator("#routeHistoryRows tr").allTextContents();
  assert.match(historyRows[0],/NEW.*75\.0%/);
  assert.match(historyRows[1],/OLD.*R1 \(9\).*Pending/);
  assert.equal(await page.locator("#loadRouteHistory").isEnabled(),true);
  assert.equal(await page.locator("#historyCache").textContent(),"40.0%");
  assert.equal(await page.locator("#requestHistoryChart .metric-column").count(),24);
  assert.equal(await page.locator("#historyTable tr").count(),24);
  await page.waitForFunction(()=>document.getElementById("activeWebsiteUsers")?.textContent==="11");
  assert.equal(await page.locator("#activeAndroidUsers").textContent(),"5");
  assert.equal(await page.locator("#downloadClicks").textContent(),"8");
  assert.equal(await page.locator("#downloadTotal").textContent(),"35");
  assert.equal(await page.locator("#platformTable .platform-row").count(),3);
  await page.waitForFunction(()=>document.getElementById("mobileModelTable")?.textContent.includes("realme GT 6T"));
  assert.deepEqual(await page.locator("#mobileModelTable tbody td").allTextContents().then(values=>values.slice(0,2)),["3","1"]);
  await page.waitForFunction(()=>document.querySelector("#mobileModelTable").textContent.includes("OnePlus 11 5G"));
  const phones = await page.locator("#mobileModelTable").textContent();
  for(const value of ["RMX3853","CPH2447","MODEL-X888","Samsung Galaxy A55 5G","SM-A556E/DS","Not reported"]) assert.ok(phones.includes(value),value);
  assert.doesNotMatch(phones,/Unknown phone model/);
  assert.equal(await page.locator("#simpleVisitors").textContent(),"4");
  assert.equal(await page.locator("#simpleViews").textContent(),"7 views");
  assert.match(await page.locator("#mobileModelTable").textContent(),/v2\.1\.16/);
  assert.match(await page.locator("#mobileModelTable").textContent(),/v2\.1\.15/);
  assert.equal(await page.locator("#supportVisitors").textContent(),"3");
  assert.equal(await page.locator("#supportViews").textContent(),"8 views");
  assert.equal(await page.locator("#publicViews").textContent(),"17");
  assert.equal(await page.locator("#pageActivityRows tr").count(),3);
  assert.match(await page.locator("#recentWeb").textContent(),/page_viewSupport/);
  assert.ok(await page.locator(".dashboard-nav").isVisible());
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true,"No horizontal page overflow at "+width);
  const size=await page.locator("#trafficRefresh").evaluate(e=>e.getBoundingClientRect().height);
  assert.ok(size>=44,"Touch target at "+width);
  await page.locator("#trafficWindow").selectOption("7d");
  await page.waitForFunction(()=>document.getElementById("trafficHistoryStatus").textContent.includes("Recorded since"));
  // Exercise the actual HTML bindings, validation and authenticated requests.
  await page.getByText("Schedule loaded.",{exact:true}).waitFor({timeout:5000});
  assert.equal(await page.inputValue("#seasonalEvent"),"test-ride");
  await page.fill("#seasonTitle","Updated ride");
  await page.selectOption("#seasonEffect","glow");
  await page.click("#seasonSave");
  await page.getByText("Saved. Connected clients refresh automatically.",{exact:true}).waitFor({timeout:5000});
  assert.equal(writes[0][0].title,"Updated ride");
  assert.equal(writes[0][0].effect,"glow");
  await page.click("#seasonReload");
  await page.getByText("Schedule loaded.",{exact:true}).waitFor({timeout:5000});
  assert.equal(await page.inputValue("#seasonTitle"),"Updated ride");
  async function saveChange(selector) {
   const count=writes.length;
   await page.click(selector);
   await page.waitForFunction(()=>document.getElementById("seasonStatus").textContent.startsWith("Saved."));
   assert.equal(writes.length,count+1);
  }
  await saveChange("#seasonDisable");
  assert.equal(enabled,false);
  assert.equal(events.length,1);
  await page.click("#seasonReload");
  await page.getByText("Schedule loaded.",{exact:true}).waitFor({timeout:5000});
  assert.equal(await page.textContent("#seasonalState"),"Disabled");
  assert.equal(await page.inputValue("#seasonTitle"),"Updated ride");
  await saveChange("#seasonList button");
  assert.equal(events[0].enabled,false);
  await saveChange("#seasonDisable");
  assert.equal(enabled,true);
  assert.equal(events[0].enabled,false);
  await saveChange("#seasonList button");
  assert.equal(events[0].enabled,true);
  page.once("dialog",dialog=>dialog.accept());
  await saveChange("#seasonRestore");
  assert.equal(events.length,2);
  assert.equal(events[0].title,"Updated ride");
  assert.equal(events[1].enabled,false);
  assert.equal(await page.isDisabled("#seasonRestore"),true);
  page.once("dialog",dialog=>dialog.dismiss());
  await page.click("#seasonRemove");
  assert.equal(events.length,2);
  page.once("dialog",dialog=>dialog.accept());
  await saveChange("#seasonRemove");
  assert.equal(events.length,1);
  assert.equal(events[0].title,"Updated ride");
  await page.close();
 }
 const support=await browser.newPage();
 const visits=[];
 await support.route("**/api/analytics/event",route=>{
   const req=route.request();
   if(req.method()==="POST") visits.push(req.postDataJSON());
   return route.fulfill({json:{},headers:{"access-control-allow-origin":"*","access-control-allow-headers":"*","access-control-allow-methods":"POST, OPTIONS"}});
 });
 for(let i=0;i<2;i++){
   const sent=support.waitForResponse(r=>r.url().endsWith("/api/analytics/event")&&r.request().method()==="POST",{timeout:5000});
   await support.goto("http://127.0.0.1:8765/support.html?ref=test"+i);
   await sent;
 }
 assert.equal(visits.length,2);
 assert.ok(visits.every(v=>v.event_name==="page_view"&&v.path==="/support.html"&&v.visitor_id));
 assert.equal(visits[0].visitor_id,visits[1].visitor_id);
 await support.close();
 console.log("Admin responsive browser checks passed at 360, 768, 1440 pixels");
}finally{await browser.close();}
