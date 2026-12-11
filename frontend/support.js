(()=>{"use strict";
try{document.body.classList.toggle("dark",localStorage.getItem("noidaBusTheme")==="dark");}catch{}
const qr=document.getElementById("supportQr"),status=document.getElementById("qrStatus"),instructions=document.getElementById("qrInstructions");
if(!qr)return;
const base=window.NoidaApiConfig?.baseUrl;
if(!base){status.textContent="Payment QR is temporarily unavailable.";return;}
fetch(base+"/api/support/qr",{cache:"no-store",signal:AbortSignal.timeout(8000)}).then(async r=>{
 if(r.status===404){status.textContent="Contributions aren't open yet. The payment QR is being set up.";return;}
 if(!r.ok||!r.headers.get("content-type")?.includes("image/svg+xml"))throw Error("unavailable");
 const url=URL.createObjectURL(await r.blob());
 qr.onload=()=>{status.hidden=true;qr.hidden=false;instructions.hidden=false;};
 qr.onerror=()=>{status.textContent="Payment QR is temporarily unavailable.";};
 qr.src=url;window.addEventListener("pagehide",()=>URL.revokeObjectURL(url),{once:true});
}).catch(()=>{status.textContent="Payment QR is temporarily unavailable. Please check again later.";});
})();