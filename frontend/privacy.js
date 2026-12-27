const resetButton=document.getElementById("resetLocalData");
const resetMessage=document.getElementById("resetMessage");

if(resetButton){
  resetButton.addEventListener("click",async()=>{
    resetButton.disabled=true;
    resetButton.textContent="Clearing…";

    const keys=[
      "noidaBusFeatureHistory",
      "noidaBusFavorites",
      "noidaNearbyAlert",
      "lastNoidaBusAlert",
      "noidaBusTheme",
      "tradeFairNoticeDismissed",
      "movementWarningAcknowledged",
      "noidaTrackerWarningAcknowledged"
    ];

    keys.forEach(key=>localStorage.removeItem(key));
    sessionStorage.removeItem("tradeFairNoticeDismissed");

    try{
      if("caches" in window){
        const cacheNames=await caches.keys();
        await Promise.all(cacheNames.map(name=>caches.delete(name)));
      }
    }catch(error){}

    resetMessage.classList.remove("hidden");
    resetMessage.textContent="✓ Local data cleared successfully. Your saved preferences, favourites, local history and alert settings were removed.";

    resetButton.textContent="✓ Data cleared";
    setTimeout(()=>window.location.reload(),1400);
  });
}
