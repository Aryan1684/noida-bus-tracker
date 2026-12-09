(function () {
  "use strict";
  const ID = "AW-18621984051";
  // Set the exact Google Ads conversion label once it is supplied. Never guess it.
  const DOWNLOAD_LABEL = "";
  const KEY = "noidaBusAdsConsentV1";
  const settingsOnly = document.currentScript?.hasAttribute("data-settings-only");
  if (window.Android || window.AndroidBridge || window.ReactNativeWebView ||
      /\bwv\b/i.test(navigator.userAgent || "") ||
      window.matchMedia?.("(display-mode: standalone)").matches || navigator.standalone) return;
  const panel = document.querySelector("[data-ads-consent]");
  const settings = document.querySelectorAll("[data-ads-settings]");
  let choice = readChoice();
  let loaded = false;
  function readChoice() {
    try { const value = localStorage.getItem(KEY); return ["granted","denied"].includes(value) ? value : null; }
    catch (_) { return null; }
  }
  window.dataLayer = window.dataLayer || [];
  function gtag() { window.dataLayer.push(arguments); }
  window.gtag = window.gtag || gtag;
  function consent(value) {
    window.gtag("consent", value === "default" ? "default" : "update", {
      ad_storage: value === "granted" ? "granted" : "denied",
      ad_user_data: value === "granted" ? "granted" : "denied",
      ad_personalization: "denied",
      analytics_storage: "denied"
    });
  }
  consent("default");
  function start() {
    if (loaded || settingsOnly || choice !== "granted") return;
    consent("granted");
    window.gtag("set", "allow_ad_personalization_signals", false);
    window.gtag("js", new Date());
    window.gtag("config", ID);
    loaded = true;
    const script = document.createElement("script");
    script.async = true;
    script.src = "https://www.googletagmanager.com/gtag/js?id=" + ID;
    document.head.appendChild(script);
  }
  function setChoice(next) {
    choice = next;
    try { localStorage.setItem(KEY, next); } catch (_) {}
    if (panel) panel.hidden = true;
    if (next === "granted") start();
    else if (loaded) { consent("denied"); location.reload(); }
  }
  window.noidaBusAds = {
    trackDownload() {
      if (!loaded || choice !== "granted" || !DOWNLOAD_LABEL) return false;
      window.gtag("event", "conversion", { send_to: ID + "/" + DOWNLOAD_LABEL });
      return true;
    }
  };
  settings.forEach(button => {
    button.hidden = false;
    button.addEventListener("click", () => { if (panel) { panel.hidden = !panel.hidden; if (!panel.hidden) panel.querySelector("button")?.focus(); } });
  });
  document.querySelectorAll("[data-ads-choice]").forEach(button => {
    button.addEventListener("click", () => setChoice(button.dataset.adsChoice));
  });
  if (panel && !settingsOnly) panel.hidden = choice !== null;
  if (choice === "granted") start();
  window.addEventListener("storage", event => {
    if (event.key !== KEY && event.key !== null) return;
    const next = readChoice();
    if (next === choice) return;
    choice = next;
    if (loaded && next !== "granted") { consent("denied"); location.reload(); return; }
    if (panel && !settingsOnly) panel.hidden = next !== null;
    if (next === "granted") start();
  });
})();
