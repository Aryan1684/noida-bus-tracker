import { chromium } from 'playwright';
import fs from 'node:fs/promises';
await fs.mkdir('screenshots',{recursive:true});
const browser=await chromium.launch({headless:true});
try {
 for(const [name,width,height] of [['desktop',1440,900],['mobile',390,844]]){
   const page=await browser.newPage({viewport:{width,height},reducedMotion:'reduce'});
   const response=await page.goto('https://noidabus.netlify.app/',{waitUntil:'domcontentloaded',timeout:60000});
   if(!response?.ok())throw new Error('Public site unavailable');
   await page.locator('#warningAcceptBtn').click({timeout:3000}).catch(()=>{});
   await page.getByRole('heading',{name:/find your bus/i}).waitFor({state:'visible',timeout:20000});
   await page.screenshot({path:'screenshots/'+name+'.png',fullPage:false,animations:'disabled',timeout:30000});
   await page.close();
 }
}finally{await browser.close();}
