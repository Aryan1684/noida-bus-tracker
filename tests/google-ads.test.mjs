import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
const source = fs.readFileSync(new URL("../frontend/google-ads.js", import.meta.url),"utf8");
function setup(saved=null, settingsOnly=false, ua="Browser") {
  const added=[], values=new Map(), reloads=[], handlers={};
  if(saved) values.set("noidaBusAdsConsentV1",saved);
  const panel={hidden:true,querySelector:()=>null};
  const button=(value)=>({hidden:true,dataset:{adsChoice:value},addEventListener:(e,fn)=>handlers[value]=fn});
  const buttons=[button("granted"),button("denied")], setting=button("settings");
  const window={addEventListener:(e,fn)=>handlers[e]=fn};
  const document={currentScript:{hasAttribute:()=>settingsOnly},querySelector:()=>panel,querySelectorAll:s=>s==="[data-ads-choice]"?buttons:[setting],createElement:()=>({}),head:{appendChild:s=>added.push(s)}};
  vm.runInNewContext(source,{window,document,navigator:{userAgent:ua},localStorage:{getItem:k=>values.get(k),setItem:(k,v)=>values.set(k,v)},location:{reload:()=>reloads.push(true)}});
  return {added,values,handlers,panel,window,reloads};
}
test("fresh visits do not load Google before opt in",()=>{const c=setup();assert.equal(c.added.length,0);assert.equal(c.panel.hidden,false);assert.equal(c.window.noidaBusAds.trackDownload(),false);assert.equal(c.window.dataLayer[0][2].ad_storage,"denied");});
test("accept loads exactly one tag and does not enable personalization",()=>{const c=setup();c.handlers.granted();c.handlers.granted();assert.equal(c.added.length,1);assert.match(c.added[0].src,/AW-18621984051$/);assert.equal(c.values.get("noidaBusAdsConsentV1"),"granted");assert.equal(c.window.dataLayer[1][2].ad_personalization,"denied");assert.equal(c.window.noidaBusAds.trackDownload(),false);});
test("decline stays local; stored choice persists; withdrawal reloads",()=>{const c=setup();c.handlers.denied();assert.equal(c.added.length,0);assert.equal(setup("denied").added.length,0);const g=setup("granted");assert.equal(g.added.length,1);g.handlers.denied();assert.equal(g.reloads.length,1);assert.equal(g.window.noidaBusAds.trackDownload(),false);});
test("settings only and embedded Android view never load tag",()=>{assert.equal(setup("granted",true).added.length,0);assert.equal(setup("granted",false,"Android; wv").added.length,0);});
test("public landing pages include consent UI and tag, admin does not",()=>{for(const path of ["index.html","fleet.html"]){const html=fs.readFileSync(new URL("../frontend/"+path,import.meta.url),"utf8");assert.match(html,/google-ads\.js\?v=1/);assert.match(html,/data-ads-choice="denied"/);}assert.doesNotMatch(fs.readFileSync(new URL("../frontend/admin.html",import.meta.url),"utf8"),/google-ads\.js/);});
