(() => {
  const button = document.getElementById("loadRouteHistory");
  const rows = document.getElementById("routeHistoryRows");
  const status = document.getElementById("routeHistoryStatus");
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
      const data = await window.NoidaAdminApi.get(API + "/api/admin/route-observations", auth());
      if (request !== generation) return;
      const buses = data.buses.slice().sort((a,b) =>
        (b.history_bonus ?? -1) - (a.history_bonus ?? -1) || a.bus_id.localeCompare(b.bus_id));
      let pending = 0;
      for (const bus of buses) {
        const ready = Number.isFinite(bus.verified_slots) && Number.isFinite(bus.history_bonus);
        if (!ready) pending++;
        const row = rows.insertRow();
        const share = ready && bus.majority_route && bus.verified_slots > 0 ? (100 * bus.majority_slots / bus.verified_slots).toFixed(1) + "%" : "—";
        for (const value of [bus.bus_id, Object.entries(bus.route_counts || {}).map(([route, n]) => route + " (" + n + ")").join(", ") || "—", ready ? bus.majority_route || "No majority" : "Pending", share,
          (ready ? bus.verified_slots : "—") + " / " + bus.observed_slots, ready ? bus.history_bonus.toFixed(4) : "—"]) {
          row.insertCell().textContent = value;
        }
      }
      const eligible = buses.filter(bus => bus.history_bonus > 0).length;
      status.textContent = !buses.length ? "No observations recorded in the last 14 days."
        : buses.length + (buses.length === 1 ? " bus observed" : " buses observed") +
          (pending < buses.length ? " · " + eligible + " eligible for weighting" : "") +
          (pending ? " · Route counts available. Verified results pending for " + pending + "." : "");
    } catch {
      if (request === generation) status.textContent = "Could not load route history. Check admin access and retry.";
    } finally {
      button.disabled = false;
    }
  });
})();
