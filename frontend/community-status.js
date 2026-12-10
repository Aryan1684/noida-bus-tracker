(() => {
 const form=document.getElementById("receipt-form"), input=document.getElementById("receipt"), status=document.getElementById("receipt-status");
 const reasonBox=document.getElementById("receipt-reason"), reasonText=document.getElementById("receipt-reason-text");
 const labels={received:"Feedback received",under_review:"Under review",planned:"Improvement planned",released:"Released",rejected:"Rejected"};
 const hash=location.hash.slice(1);const linked=/^[a-f0-9]{32}$/.test(hash);if(linked)input.value=hash;
 async function checkReceipt(){
   const button=form.querySelector("button");if(button.disabled||!form.reportValidity())return;
   button.disabled=true;status.textContent="Checking your feedback…";reasonBox.hidden=true;reasonText.textContent="";status.classList.remove("receipt-rejected");
   try {
     const response=await fetch(window.NoidaApiConfig.baseUrl+"/api/feedback-status?reference="+encodeURIComponent(input.value.trim()),{cache:"no-store",signal:AbortSignal.timeout(12000)});
     if(response.status===404){status.textContent="Reference not found. Check the reference and try again.";return;}
     if(!response.ok)throw Error("Unavailable");
     const data=await response.json();if(!labels[data.status])throw Error("Invalid response");
     status.textContent=labels[data.status]+" · Updated "+new Date(data.updated_at*1000).toLocaleString("en-IN");
     if(data.status==="rejected"){
       status.classList.add("receipt-rejected");
       reasonText.textContent=typeof data.rejection_reason==="string" && data.rejection_reason.trim()?data.rejection_reason:"No reason is currently available.";
       reasonBox.hidden=false;
     }
   }catch(_){status.textContent="Tracking temporarily unavailable. Try again later.";}finally{button.disabled=false;}
 }
 form.onsubmit=event=>{event.preventDefault();void checkReceipt();};
 if(linked)void checkReceipt();
 fetch("./downloads/android.json",{cache:"no-store"}).then(r=>{if(!r.ok)throw Error();return r.json();}).then(r=>{if(!/^\d+\.\d+\.\d+$/.test(r.version))throw Error();document.getElementById("published-release").textContent="Published Android version: "+r.version;}).catch(()=>{document.getElementById("published-release").textContent="Published version could not be checked. See the tracker homepage.";});
})();