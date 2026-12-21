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
      if (data.buses.some(bus => bus.verified_slots == null)) {
        status.textContent = "Waiting for the route history backend update.";
        return;
      }
      const buses = data.buses.sort((a,b) => b.history_bonus - a.history_bonus || a.bus_id.localeCompare(b.bus_id));
      for (const bus of buses) {
        const row = rows.insertRow();
        const share = bus.majority_route ? (100 * bus.majority_slots / bus.verified_slots).toFixed(1) + "%" : "—";
        for (const value of [bus.bus_id, Object.entries(bus.route_counts).map(([route, n]) => route + " (" + n + ")").join(", ") || "—", bus.majority_route || "No majority", share,
          bus.verified_slots + " / " + bus.observed_slots, bus.history_bonus.toFixed(4)]) {
          row.insertCell().textContent = value;
        }
      }
      status.textContent = buses.length + " buses observed · " + buses.filter(bus => bus.history_bonus > 0).length + " eligible for weighting";
    } catch {
      if (request === generation) status.textContent = "Could not load route history. Check admin access and retry.";
    } finally {
      button.disabled = false;
    }
  });
})();
