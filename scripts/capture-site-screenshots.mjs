import { chromium } from 'playwright';
import fs from 'node:fs/promises';
await fs.mkdir('screenshots',{recursive:true});
const browser=await chromium.launch({headless:true,args:['--enable-webgl','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
try {
 for(const [name,width,height] of [['desktop',1440,900],['mobile',390,844]]){
   const page=await browser.newPage({viewport:{width,height},reducedMotion:'reduce',deviceScaleFactor:1});
   const response=await page.goto('https://noidabus.netlify.app/fleet.html',{waitUntil:'domcontentloaded',timeout:60000});
   if(!response?.ok())throw new Error('Public fleet map unavailable');
   await page.locator('#fleetWarningAccept').click({timeout:5000}).catch(()=>{});
   await page.waitForFunction(()=>{
     const feed=document.querySelector('.source-dot');
     if(feed?.dataset.state!=='online')return false;
     return [...document.querySelectorAll('button.vehicle')].filter(el=>{
       const r=el.getBoundingClientRect(),style=getComputedStyle(el);
       return !el.hidden&&style.visibility!=='hidden'&&style.display!=='none'&&r.width>0&&r.height>0&&r.right>0&&r.left<innerWidth&&r.bottom>0&&r.top<innerHeight;
     }).length>=2;
   },null,{timeout:150000});
   await page.waitForTimeout(1800);
   await page.screenshot({path:'screenshots/'+name+'.png',fullPage:false,animations:'disabled',timeout:30000});
   console.log(name+' captured live fleet view with visible real bus markers');
   await page.close();
 }
}finally{await browser.close();}
