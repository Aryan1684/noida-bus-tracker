/* Retry only safe read requests during transient backend outages. */
(function(root){
  "use strict";
  async function get(url,headers,{recovery=false,onRetry=()=>{},fetcher=globalThis.fetch,wait=ms=>new Promise(resolve=>setTimeout(resolve,ms))}={}){
    const delays=recovery?[1000,3000,7000,15000]:[1200,3000];
    for(let attempt=0;;attempt++){
      let response=null,problem=null;
      const controller=new AbortController();
      const timer=setTimeout(()=>controller.abort(),recovery?15000:12000);
      try{
        response=await fetcher(url,{method:"GET",headers,cache:"no-store",signal:controller.signal});
        if(response.ok)return await response.json();
      }catch(error){problem=error;}
      finally{clearTimeout(timer);}
      const status=response?.status;
      if(status===401){const error=new Error("Invalid admin token.");error.status=401;throw error;}
      const retryable=!response||[408,425,429,500,502,503,504].includes(status);
      if(retryable&&attempt<delays.length){
        onRetry(attempt+1);
        await wait(delays[attempt]);
        continue;
      }
      if(problem||retryable)throw new Error("Backend temporarily unavailable. Please retry; your admin token has not been changed.");
      const error=new Error("Request failed: HTTP "+status);error.status=status;throw error;
    }
  }
  const api=Object.freeze({get});
  if(typeof module!=="undefined"&&module.exports)module.exports=api;
  else root.NoidaAdminApi=api;
})(typeof window!=="undefined"?window:globalThis);
