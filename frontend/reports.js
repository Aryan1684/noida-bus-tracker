(function () {
      var api = window.NoidaApiConfig.baseUrl;
      var reportForm = document.getElementById("busReportForm");
      var reportType = document.getElementById("pageReportType");
      var occWrap = document.getElementById("pageReportOccWrap");
      var occSelect = document.getElementById("pageReportOcc");
      var reportStatus = document.getElementById("pageReportStatus");

      reportType.addEventListener("change", function () {
        var isOcc = reportType.value === "occupancy";
        occWrap.classList.toggle("hidden", !isOcc);
        occSelect.required = isOcc;
      });

      reportForm.addEventListener("submit", async function (e) {
        e.preventDefault();
        var btn = reportForm.querySelector("button[type='submit']");
        btn.disabled = true;
        reportStatus.textContent = "Submitting report…";
        try {
          var res = await fetch(api + "/api/report", {
            method: "POST",
            headers: { "Content-Type": "application/json", "Accept": "application/json" },
            body: JSON.stringify({
              bus_id: document.getElementById("pageReportBusId").value.trim().toUpperCase(),
              report_type: reportType.value,
              value: reportType.value === "occupancy" ? occSelect.value : "",
              note: document.getElementById("pageReportNote").value.trim(),
              consent: "accepted",
              time: new Date().toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })
            })
          });
          var data = await res.json().catch(function () { return {}; });
          if (!res.ok || !data.success) throw new Error(data.detail || "Submission failed");
          reportForm.reset();
          occWrap.classList.add("hidden");
          reportStatus.textContent = "Report submitted. Thank you.";
        } catch (err) {
          reportStatus.textContent = "Could not submit the report right now. Please try again shortly.";
        } finally {
          btn.disabled = false;
        }
      });

      var feedbackForm = document.getElementById("siteFeedbackForm");
      var feedbackStatus = document.getElementById("pageFeedbackStatus");
      feedbackForm.addEventListener("submit", async function (e) {
        e.preventDefault();
        var btn = feedbackForm.querySelector("button[type='submit']");
        btn.disabled = true;
        feedbackStatus.textContent = "Sending feedback…";
        try {
          var res = await fetch(api + "/api/feedback", {
            method: "POST",
            headers: { "Content-Type": "application/json", "Accept": "application/json" },
            body: JSON.stringify({
              rating: document.getElementById("pageFeedbackRating").value,
              feedback_type: document.getElementById("pageFeedbackType").value,
              message: document.getElementById("pageFeedbackMessage").value.trim(),
              time: new Date().toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })
            })
          });
          var data = await res.json().catch(function () { return {}; });
          if (!res.ok || !data.success) throw new Error(data.detail || "Submission failed");
          feedbackForm.reset();
          feedbackStatus.textContent = "Feedback sent. Thank you for helping us improve.";
        } catch (err) {
          feedbackStatus.textContent = "Could not send feedback right now. Please try again shortly.";
        } finally {
          btn.disabled = false;
        }
      });
    })();
