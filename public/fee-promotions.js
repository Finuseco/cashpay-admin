const promoDays = ["dim", "lun", "mar", "mer", "jeu", "ven", "sam"];
const promoKinds = { weekly: "Chaque semaine", range: "Période", manual: "Immédiate" };
const promoTypes = { transfer: "Transferts", withdrawal: "Retraits", deposit: "Dépôts" };
function promoPost(body) {
  return api("/api/fee-promotions", {
    method: "POST",
    headers: { "content-type": "application/json", "x-csrf-token": state.session.csrf },
    body: JSON.stringify(body),
  });
}
function promoLocal(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 16);
}
function promoKindFields() {
  const kind = $("promo-kind").value;
  $("promo-weekly").hidden = kind !== "weekly";
  $("promo-dates").hidden = kind === "weekly";
}
function promoReset() {
  $("promo-form").reset();
  $("promo-id").value = "";
  $("promo-state").textContent = "";
  promoKindFields();
}
function promoFill(p) {
  $("promo-id").value = p.id;
  $("promo-kind").value = p.kind;
  $("promo-name").value = p.name;
  $("promo-rate").value = p.rate_percent;
  document.querySelectorAll(".promo-applies").forEach((c) => (c.checked = p.applies_to.includes(c.value)));
  document.querySelectorAll(".promo-day").forEach((c) => (c.checked = (p.weekdays || []).includes(Number(c.value))));
  $("promo-start-time").value = String(p.start_time || "00:00").slice(0, 5);
  $("promo-end-time").value = String(p.end_time || "23:59").slice(0, 5);
  $("promo-starts").value = promoLocal(p.starts_at);
  $("promo-ends").value = promoLocal(p.ends_at);
  $("promo-active").checked = !!p.active;
  promoKindFields();
  window.scrollTo({ top: 0, behavior: "smooth" });
}
function promoRule(p) {
  if (p.kind === "weekly")
    return (p.weekdays || []).slice().sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)).map((d) => promoDays[d]).join(", ") +
      " · " + String(p.start_time).slice(0, 5) + "–" + String(p.end_time).slice(0, 5);
  if (p.kind === "range") return date(p.starts_at) + " → " + date(p.ends_at);
  return (p.starts_at ? "dès " + date(p.starts_at) : "dès maintenant") + (p.ends_at ? " jusqu’au " + date(p.ends_at) : ", sans fin");
}
async function promoLoad() {
  const data = await api("/api/fee-promotions");
  const on = ["transfer", "withdrawal", "deposit"].filter((k) => data.now[k] !== null);
  $("promo-now").textContent = on.length
    ? "Promotion en cours : " + on.map((k) => promoTypes[k] + " à " + data.now[k] + " % max").join(" · ")
    : "Aucune promotion en cours : les frais normaux s’appliquent.";
  $("promo-now").className = "mb-2 " + (on.length ? "text-success" : "text-muted");
  fillRows(
    "promo-rows",
    data.promotions.map((p) => {
      const actions = element("div");
      for (const [label, fn] of [
        ["Modifier", async () => promoFill(p)],
        [p.active ? "Désactiver" : "Activer", async () => { await promoPost({ id: p.id, action: "toggle" }); await promoLoad(); }],
        ["Supprimer", async () => { if (confirm("Supprimer cette promotion ?")) { await promoPost({ id: p.id, action: "delete" }); await promoLoad(); } }],
      ]) {
        const btn = element("button", label, "btn btn-sm btn-outline-primary mr-2 mb-2");
        btn.type = "button";
        btn.addEventListener("click", () => fn().catch((e) => ($("promo-state").textContent = e.message)));
        actions.append(btn);
      }
      return [p.name, promoKinds[p.kind] + " · " + promoRule(p), p.rate_percent + " %", p.applies_to.map((k) => promoTypes[k]).join(", "), p.active ? "Active" : "Inactive", actions];
    }),
    6,
  );
}
async function bootFeePromotions() {
  $("fee-promotions-view").hidden = false;
  $("promo-kind").addEventListener("change", promoKindFields);
  $("promo-reset").addEventListener("click", promoReset);
  $("promo-quick-on").addEventListener("click", async () => {
    try {
      $("promo-state").textContent = "Activation…";
      await promoPost({ kind: "manual", name: "Promotion immédiate", rate_percent: 1, applies_to: ["transfer", "withdrawal"], active: true });
      $("promo-state").textContent = "Promotion activée : transferts et retraits à 1 % maximum.";
      await promoLoad();
    } catch (e) { $("promo-state").textContent = e.message; }
  });
  $("promo-quick-off").addEventListener("click", async () => {
    try {
      const data = await api("/api/fee-promotions");
      for (const p of data.promotions.filter((x) => x.active)) await promoPost({ id: p.id, action: "toggle" });
      $("promo-state").textContent = "Toutes les promotions sont désactivées.";
      await promoLoad();
    } catch (e) { $("promo-state").textContent = e.message; }
  });
  $("promo-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    try {
      const kind = $("promo-kind").value;
      const body = {
        id: $("promo-id").value || undefined,
        kind,
        name: $("promo-name").value,
        rate_percent: Number($("promo-rate").value),
        applies_to: [...document.querySelectorAll(".promo-applies:checked")].map((c) => c.value),
        weekdays: [...document.querySelectorAll(".promo-day:checked")].map((c) => Number(c.value)),
        start_time: $("promo-start-time").value,
        end_time: $("promo-end-time").value,
        starts_at: $("promo-starts").value ? new Date($("promo-starts").value).toISOString() : "",
        ends_at: $("promo-ends").value ? new Date($("promo-ends").value).toISOString() : "",
        active: $("promo-active").checked,
      };
      await promoPost(body);
      $("promo-state").textContent = "Promotion enregistrée.";
      promoReset();
      await promoLoad();
    } catch (e) { $("promo-state").textContent = e.message; }
  });
  promoKindFields();
  try { await promoLoad(); } catch (e) { $("promo-state").textContent = e.message; }
}
