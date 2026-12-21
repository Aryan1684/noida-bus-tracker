(() => {
  const button = document.getElementById("loadRouteHistory");
  const rows = document.getElementById("routeHistoryRows");
  const status = document.getElementById("routeHistoryStatus");
  button.disabled = false;
  status.textContent = "Ready to load the last 14 days.";
  let generation = 0;
  document.getElementById("logout").addEventListener("click", () => {
    generation++;
    rows.replaceChildren();
    status.textContent = "";
  });
  button.addEventListener("click", async () => {
    const request = ++generation;
    button.disabled = true;
    rows.replaceChildren();
    status.textContent = "Loading route observations…";
    try {
      const data = await window.NoidaAdminApi.get(API + "/api/admin/route-observations?report=3", auth());
      if (request !== generation) return;
      if (!Array.isArray(data?.buses)) throw new TypeError("Invalid report");
      const buses = data.buses.filter(bus => bus?.bus_id).sort((a,b) =>
        (b.history_bonus ?? -1) - (a.history_bonus ?? -1) || String(a.bus_id).localeCompare(String(b.bus_id)));
      let pending = 0;
      for (const bus of buses) {
        const ready = Number.isFinite(bus.verified_slots) && Number.isFinite(bus.history_bonus);
        if (!ready) pending++;
        const row = rows.insertRow();
        const share = ready && bus.majority_route && Number.isFinite(bus.majority_slots) && bus.verified_slots > 0 ? (100 * bus.majority_slots / bus.verified_slots).toFixed(1) + "%" : "—";
        for (const value of [bus.bus_id, Object.entries(bus.route_counts || {}).map(([route, n]) => route + " (" + n + ")").join(", ") || "No route matched", ready ? bus.majority_route || "No majority" : "Pending", share,
          (ready ? bus.verified_slots : "—") + " / " + bus.observed_slots, ready ? bus.history_bonus.toFixed(4) : "—"]) {
          row.insertCell().textContent = value;
        }
      }
      const eligible = buses.filter(bus => bus.history_bonus > 0).length;
      status.textContent = !buses.length ? "No observations recorded in the last 14 days."
        : buses.length + (buses.length === 1 ? " bus observed" : " buses observed") +
          (pending < buses.length ? " · " + eligible + " eligible for weighting" : "") +
          (pending ? " · Route counts available. Verified results pending for " + pending + "." : "");
    } catch (error) {
      if (request === generation) status.textContent = error.status === 401
        ? "Admin session expired. Sign in again."
        : "Route history unavailable. Retry when the backend is reachable.";
    } finally {
      button.disabled = false;
    }
  });
})();
