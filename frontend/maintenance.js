(function(){
  var endpoint=window.NoidaApiConfig.baseUrl + "/api/web-status";
  var fromFleet=new URLSearchParams(location.search).get("view")==="fleet" || /(?:^|\/)fleet\.html(?:[?#]|$)/.test(document.referrer) || /;\s*wv\b|Version\/4\.0.*Mobile Safari/i.test(navigator.userAgent);
  var feedbackEndpoint=window.NoidaApiConfig.baseUrl+"/api/feedback";
  var endAt=null;
  var timer=document.getElementById("countdown");
  var note=document.getElementById("countdownNote");
  var statusCheckInFlight=false;
  var redirecting=false;
  function pad(n){return String(n).padStart(2,"0")}
  function returnToTracker(){
    if(redirecting)return;
    redirecting=true;
    note.textContent="Maintenance has ended. Returning you to the tracker…";
    window.location.replace(fromFleet?"./fleet.html":"./");
  }
  function tick(){
    if(!endAt){timer.hidden=true;note.textContent="Our team is working to bring the tracker back as soon as possible.";return}
    timer.hidden=false;
    var total=Math.max(0,Math.floor((endAt-Date.now())/1000));
    document.getElementById("hours").textContent=pad(Math.floor(total/3600));
    document.getElementById("minutes").textContent=pad(Math.floor(total%3600/60));
    document.getElementById("seconds").textContent=pad(total%60);
    if(total<=0){
      note.textContent="Maintenance window ended. Returning to the tracker…";
      checkStatus();
      return;
    }
    note.textContent="Service is scheduled to return when this countdown reaches zero.";
  }
  function checkStatus(){
    if(statusCheckInFlight||redirecting)return;
    statusCheckInFlight=true;
    fetch(endpoint,{cache:"no-store"}).then(function(response){
      if(!response.ok)throw new Error("status unavailable");
      return response.json();
    }).then(function(state){
      if(state.enabled&&state.kind==="sleep"){
        redirecting=true;window.location.replace("./sleep.html"+(fromFleet?"?view=fleet":""));return;
      }
      if(!state.enabled){returnToTracker();return}
      document.getElementById("message").textContent=state.message||"We are making a few improvements. Please check back shortly.";
      endAt=state.expires_at==null?null:Number(state.expires_at);
      if(!Number.isFinite(endAt))endAt=null;
      timer.hidden=!endAt;
      tick();
    }).catch(function(){
      note.textContent="We’re still working on it. We’ll keep checking service status.";
    }).finally(function(){statusCheckInFlight=false;});
  }
  var feedbackToggle=document.getElementById("feedbackToggle");
  var feedbackForm=document.getElementById("maintenanceFeedbackForm");
  var feedbackStatus=document.getElementById("feedbackStatus");
  var feedbackSubmit=document.getElementById("feedbackSubmit");
  if(feedbackToggle&&feedbackForm){
    feedbackToggle.addEventListener("click",function(){
      var open=feedbackForm.classList.toggle("open");
      feedbackToggle.setAttribute("aria-expanded",String(open));
      feedbackToggle.textContent=open?"Hide feedback form":"Feedback & suggestions";
      if(open)document.getElementById("feedbackRating").focus();
    });
    feedbackForm.addEventListener("submit",function(event){
      event.preventDefault();
      if(!feedbackForm.reportValidity())return;
      feedbackSubmit.disabled=true;
      feedbackStatus.textContent="Sending your feedback…";
      var payload={
        rating:document.getElementById("feedbackRating").value,
        feedback_type:document.getElementById("feedbackType").value,
        message:document.getElementById("feedbackMessage").value.trim(),
        time:new Date().toLocaleString("en-IN",{dateStyle:"medium",timeStyle:"short"})
      };
      fetch(feedbackEndpoint,{method:"POST",headers:{"Content-Type":"application/json","Accept":"application/json"},body:JSON.stringify(payload)})
        .then(function(response){return response.json().then(function(data){if(!response.ok||!data.success)throw new Error(data.message||"failed");return data;});})
        .then(function(){
          feedbackForm.reset();
          feedbackStatus.textContent="Feedback received. Thank you for helping us improve the tracker.";
          feedbackSubmit.textContent="Feedback sent";
        })
        .catch(function(){feedbackStatus.textContent="Could not send feedback right now. Please try again later.";})
        .finally(function(){feedbackSubmit.disabled=false;});
    });
  }
  checkStatus();
  setInterval(tick,1000);
  setInterval(checkStatus,5000);
})();
