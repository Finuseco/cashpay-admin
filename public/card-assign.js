function bootCardAssign() {
  $("card-assign-view").hidden = false;
  $("card-assign-form").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const out = $("card-assign-state");
    const btn = $("card-assign-submit");
    const identifier = $("card-assign-user").value.trim();
    if (!identifier) { out.textContent = "Indiquez l’utilisateur."; return; }
    btn.disabled = true;
    out.textContent = "Attribution en cours (quelques secondes)…";
    try {
      const r = await api("/api/cards/issue", {
        method: "POST",
        headers: { "content-type": "application/json", "x-csrf-token": state.session.csrf },
        body: JSON.stringify({ identifier, brand: $("card-assign-brand").value, currency: $("card-assign-currency").value }),
        timeoutMs: 70000,
      });
      out.textContent = r.message || "Carte attribuée.";
    } catch (e) {
      out.textContent = e.message;
    } finally {
      btn.disabled = false;
    }
  });
}
