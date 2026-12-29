const csLabels = { tv: "Abonnement TV", intl_send: "Envoi international", intl_claim: "Réclamation internationale", airtime: "Recharge téléphonique" };
const csEsc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
function csRender(d) {
  $("cs-country").innerHTML = '<option value="">Choisir un pays</option>' + d.countries.map((c) => `<option>${csEsc(c)}</option>`).join("");
  $("cs-kinds").innerHTML = d.kinds.map((k) => `<label class="mr-3"><input type="checkbox" value="${k}" /> ${csLabels[k] || k}</label>`).join("");
  $("country-staff-list").innerHTML = d.scopes.length
    ? `<table class="table table-sm"><thead><tr><th>Responsable</th><th>Pays</th><th>Services</th><th></th></tr></thead><tbody>${d.scopes
        .map(
          (s) => `<tr><td>${csEsc(s.full_name)}<br><small class="text-muted">${csEsc(s.id_wallet || s.email || s.phone)}</small></td><td>${csEsc(s.country)}</td>
          <td>${s.services.length ? s.services.map((k) => csLabels[k] || k).join(", ") : "Tous"}</td>
          <td><button class="btn btn-sm btn-outline-danger" data-del="${s.id}" type="button">Retirer</button></td></tr>`,
        )
        .join("")}</tbody></table>`
    : "<p>Aucun responsable de pays nommé.</p>";
}
async function csCall(method, body) {
  const out = $("country-staff-state");
  out.textContent = "Enregistrement…";
  try {
    const d = await api("/api/staff-scopes", { method, headers: { "content-type": "application/json", "x-csrf-token": state.session.csrf }, body: JSON.stringify(body) });
    csRender(d);
    out.textContent = "Enregistré.";
  } catch (e) {
    out.textContent = e.message;
  }
}
async function bootCountryStaff() {
  $("country-staff-view").hidden = false;
  try {
    csRender(await api("/api/staff-scopes"));
  } catch (e) {
    $("country-staff-state").textContent = e.message;
    return;
  }
  $("country-staff-form").addEventListener("submit", (ev) => {
    ev.preventDefault();
    csCall("PUT", {
      identifier: $("cs-user").value.trim(),
      country: $("cs-country").value,
      services: [...document.querySelectorAll("#cs-kinds input:checked")].map((i) => i.value),
    });
  });
  $("country-staff-list").addEventListener("click", (ev) => {
    const b = ev.target.closest("[data-del]");
    if (b && confirm("Retirer ce responsable de ce pays ?")) csCall("DELETE", { id: Number(b.dataset.del) });
  });
}
