const apiKeysState = { list: [] };
function apiKeysEsc(v) {
  return String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}
function apiKeysRender() {
  const q = $("api-keys-search").value.trim().toLowerCase();
  const groups = new Map();
  for (const s of apiKeysState.list) {
    if (q && !(s.group + " " + s.label + " " + s.key).toLowerCase().includes(q)) continue;
    if (!groups.has(s.group)) groups.set(s.group, []);
    groups.get(s.group).push(s);
  }
  const src = { admin: "Enregistrée ici", env: "Fichier du serveur", none: "Non configurée" };
  $("api-keys-list").innerHTML = [...groups.entries()]
    .map(
      ([g, items]) => `<h4 class="mt-4">${apiKeysEsc(g)}</h4><div class="table-responsive"><table class="table table-sm">
      <thead><tr><th>Réglage</th><th>Valeur actuelle</th><th>Origine</th><th style="min-width:280px">Nouvelle valeur</th><th></th></tr></thead><tbody>${items
        .map(
          (s) => `<tr>
        <td>${apiKeysEsc(s.label)}<br><small class="text-muted">${apiKeysEsc(s.key)}${s.hint ? " · " + apiKeysEsc(s.hint) : ""}</small></td>
        <td><code>${apiKeysEsc(s.preview) || "—"}</code></td>
        <td>${src[s.source]}</td>
        <td><input class="form-control form-control-sm" data-key="${apiKeysEsc(s.key)}" type="${s.secret ? "password" : "text"}" autocomplete="new-password" placeholder="${s.secret ? "Coller la nouvelle clé" : "Nouvelle valeur"}" /></td>
        <td class="text-nowrap"><button class="btn btn-sm btn-primary" data-save="${apiKeysEsc(s.key)}" type="button">Enregistrer</button>
        ${s.source === "admin" ? `<button class="btn btn-sm btn-outline-secondary" data-clear="${apiKeysEsc(s.key)}" type="button">Retirer</button>` : ""}</td></tr>`,
        )
        .join("")}</tbody></table></div>`,
    )
    .join("");
}
async function apiKeysCall(method, body) {
  const out = $("api-keys-state");
  out.textContent = "Enregistrement…";
  try {
    const r = await api("/api/settings", {
      method,
      headers: { "content-type": "application/json", "x-csrf-token": state.session.csrf },
      body: JSON.stringify(body),
      timeoutMs: 30000,
    });
    apiKeysState.list = r.settings || apiKeysState.list;
    apiKeysRender();
    out.textContent = "Enregistré. Pris en compte dans la minute, sans redémarrage.";
  } catch (e) {
    out.textContent = e.message;
  }
}
async function bootApiKeys() {
  $("api-keys-view").hidden = false;
  try {
    const r = await api("/api/settings");
    apiKeysState.list = r.settings || [];
    apiKeysRender();
  } catch (e) {
    $("api-keys-state").textContent = e.message;
    return;
  }
  $("api-keys-search").addEventListener("input", apiKeysRender);
  $("api-keys-list").addEventListener("click", (ev) => {
    const save = ev.target.closest("[data-save]");
    const clear = ev.target.closest("[data-clear]");
    if (save) {
      const key = save.dataset.save;
      const input = document.querySelector(`input[data-key="${key}"]`);
      if (!input.value.trim()) { $("api-keys-state").textContent = "Saisissez une valeur."; return; }
      apiKeysCall("PUT", { key, value: input.value.trim() });
    } else if (clear && confirm("Retirer cette valeur ? Le serveur reprendra celle de son fichier de configuration.")) {
      apiKeysCall("DELETE", { key: clear.dataset.clear });
    }
  });
}
