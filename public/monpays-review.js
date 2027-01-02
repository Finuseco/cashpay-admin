/* Page admin « MonPays : validations » : entreprises, chauffeurs de taxi et points CashPay. */
const mpvState = { data: { companies: [], drivers: [], points: [], hotspots: [] }, tab: "companies" };
const mpvEl = (id) => document.getElementById(id);
const MPV_STATUS = { pending: ["À traiter", "warning", "clock-outline"], verified: ["Validée", "success", "check-circle"], approved: ["Validé", "success", "check-circle"], active: ["Actif", "success", "check-circle"], inactive: ["Inactif", "secondary", "minus-circle"], rejected: ["Refusée", "danger", "close-circle"], suspended: ["Suspendue", "danger", "block-helper"] };
function mpvBadge(status) {
  const [label, tone, icon] = MPV_STATUS[String(status || "").toLowerCase()] || [String(status || ""), "secondary", "information"];
  const b = document.createElement("span");
  b.className = "badge badge-outline-" + tone;
  const i = document.createElement("i");
  i.className = "mdi mdi-" + icon;
  b.append(i, " " + label);
  return b;
}
function mpvNote(text) { mpvEl("mpv-state").textContent = text || ""; }
async function mpvPost(body) {
  try {
    mpvNote("Enregistrement…");
    await api("/api/monpays-review", { method: "POST", headers: { "content-type": "application/json", "x-csrf-token": state.session.csrf }, body: JSON.stringify(body) });
    mpvNote("Enregistré.");
    await mpvLoad();
    return true;
  } catch (e) { mpvNote(e.message); return false; }
}
function mpvButton(label, icon, tone, fn) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "btn btn-" + tone + " btn-icon-text btn-sm mr-1 mb-1";
  const i = document.createElement("i");
  i.className = "mdi mdi-" + icon + " btn-icon-prepend";
  b.append(i, label);
  b.onclick = fn;
  return b;
}
function mpvActions(kind, id, status) {
  const td = document.createElement("td");
  const ok = status === "verified" || status === "approved";
  if (!ok) td.append(mpvButton("Valider", "check", "success", () => mpvPost({ action: kind, decision: "approve", id })));
  const ask = (decision, label) => () => {
    const reason = prompt(label + " : indiquez le motif (facultatif)") ;
    if (reason === null) return;
    mpvPost({ action: kind, decision, id, reason });
  };
  if (ok) td.append(mpvButton("Suspendre", "block-helper", "danger", ask("suspend", "Suspension")));
  else if (status !== "rejected") td.append(mpvButton("Refuser", "close", "danger", ask("reject", "Refus")));
  return td;
}
function mpvRows(list, cols, empty, actions) {
  const body = mpvEl("mpv-rows");
  body.textContent = "";
  if (!list.length) { const tr = document.createElement("tr"); const td = document.createElement("td"); td.colSpan = cols; td.className = "text-muted"; td.textContent = empty; tr.append(td); body.append(tr); return; }
  list.forEach((row) => body.append(actions(row)));
}
function mpvRender() {
  const head = mpvEl("mpv-head");
  const { companies, drivers, points, hotspots } = mpvState.data;
  document.querySelectorAll("[data-mpv-tab]").forEach((b) => b.classList.toggle("btn-primary", b.dataset.mpvTab === mpvState.tab));
  document.querySelectorAll("[data-mpv-tab]").forEach((b) => b.classList.toggle("btn-outline-primary", b.dataset.mpvTab !== mpvState.tab));
  const line = (tr, text, sub) => { const td = document.createElement("td"); td.textContent = text || ""; if (sub) { const s = document.createElement("div"); s.className = "text-muted small"; s.textContent = sub; td.append(s); } tr.append(td); };
  if (mpvState.tab === "companies") {
    head.innerHTML = "<tr><th>Entreprise</th><th>Adresse</th><th>Propriétaire</th><th>Statut</th><th>Actions</th></tr>";
    mpvRows(companies, 5, "Aucune entreprise.", (c) => {
      const tr = document.createElement("tr");
      line(tr, c.company_name, [c.category, c.country].filter(Boolean).join(" · "));
      line(tr, [c.address, c.commune, c.province].filter(Boolean).join(", ") || "Non renseignée", c.latitude == null ? "Position GPS manquante" : "");
      line(tr, c.owner_name || "", [c.phone, c.email].filter(Boolean).join(" · "));
      const st = document.createElement("td"); st.append(mpvBadge(c.status)); if (c.review_note) { const n = document.createElement("div"); n.className = "text-muted small"; n.textContent = c.review_note; st.append(n); } tr.append(st);
      tr.append(mpvActions("company", c.id, c.status));
      return tr;
    });
  } else if (mpvState.tab === "drivers") {
    head.innerHTML = "<tr><th>Chauffeur</th><th>Véhicule</th><th>Documents</th><th>Statut</th><th>Actions</th></tr>";
    mpvRows(drivers, 5, "Aucun chauffeur.", (d) => {
      const tr = document.createElement("tr");
      line(tr, d.full_name, [d.phone, d.country_code].filter(Boolean).join(" · "));
      line(tr, [d.vehicle_model, d.vehicle_color].filter(Boolean).join(" · "), d.plate);
      line(tr, "Permis : " + (d.license_number || "—"), "Pièce : " + (d.id_number || "—"));
      const st = document.createElement("td"); st.append(mpvBadge(d.status)); if (d.is_online) { const o = document.createElement("div"); o.className = "small text-info"; o.textContent = "En ligne"; st.append(o); } tr.append(st);
      tr.append(mpvActions("driver", d.user_id, d.status));
      return tr;
    });
  } else if (mpvState.tab === "wifi") {
    head.innerHTML = "<tr><th>Réseau Wi-Fi</th><th>Adresse</th><th>Propriétaire</th><th>Statut</th><th>Actions</th></tr>";
    mpvRows(hotspots, 5, "Aucun réseau Wi-Fi.", (h) => {
      const tr = document.createElement("tr");
      line(tr, h.name, "Wi-Fi : " + (h.ssid || "—"));
      line(tr, [h.address, h.commune, h.province].filter(Boolean).join(", ") || "Non renseignée", h.router_last_seen && Date.now() - new Date(h.router_last_seen).getTime() < 180000 ? "Routeur connecté" : "Routeur non connecté");
      line(tr, h.owner_name || "", h.owner_phone || "");
      const st = document.createElement("td"); st.append(mpvBadge(h.status === "active" ? "approved" : h.status)); tr.append(st);
      tr.append(mpvActions("hotspot", h.id, h.status === "active" ? "approved" : h.status));
      return tr;
    });
  } else {
    head.innerHTML = "<tr><th>Point</th><th>Adresse</th><th>Position</th><th>Statut</th></tr>";
    mpvRows(points, 4, "Aucun point enregistré.", (p) => {
      const tr = document.createElement("tr");
      line(tr, p.name, p.kind === "agency" ? "Agence" : p.kind === "shop" ? "Shop" : "Agent de retrait");
      line(tr, [p.address, p.commune, p.province].filter(Boolean).join(", "), [p.phone, p.opening_hours].filter(Boolean).join(" · "));
      line(tr, p.latitude + ", " + p.longitude, p.country_code);
      const st = document.createElement("td"); st.append(mpvBadge(p.status)); tr.append(st);
      return tr;
    });
  }
  mpvEl("mpv-form-driver").hidden = mpvState.tab !== "drivers";
  mpvEl("mpv-form-point").hidden = mpvState.tab !== "points";
}
async function mpvLoad() {
  const data = await api("/api/monpays-review");
  mpvState.data = { companies: data.companies || [], drivers: data.drivers || [], points: data.points || [], hotspots: data.hotspots || [] };
  mpvRender();
}
function mpvCollect(prefix, keys) { const o = {}; keys.forEach((k) => { o[k] = mpvEl(prefix + k).value.trim(); }); return o; }
async function bootMonpaysReview() {
  mpvEl("mpv-view").hidden = false;
  document.querySelectorAll("[data-mpv-tab]").forEach((b) => { b.onclick = () => { mpvState.tab = b.dataset.mpvTab; mpvNote(""); mpvRender(); }; });
  mpvEl("mpv-refresh").onclick = () => mpvLoad().catch((e) => mpvNote(e.message));
  mpvEl("mpv-form-driver").onsubmit = async (e) => {
    e.preventDefault();
    const keys = ["country", "phone", "fullName", "vehicleModel", "vehicleColor", "plate", "licenseNumber", "idNumber"];
    if (await mpvPost({ action: "addDriver", ...mpvCollect("mpv-d-", keys) })) mpvEl("mpv-form-driver").reset();
  };
  mpvEl("mpv-form-point").onsubmit = async (e) => {
    e.preventDefault();
    const keys = ["kind", "country", "name", "province", "commune", "address", "phone", "openingHours", "latitude", "longitude"];
    if (await mpvPost({ action: "point", ...mpvCollect("mpv-p-", keys) })) mpvEl("mpv-form-point").reset();
  };
  try { await mpvLoad(); } catch (e) { mpvNote(e.message); }
}
