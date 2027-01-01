/* Page admin « CashPay TV : programmes ». Les identifiants utilisent document.getElementById (ce script charge avant app.js). */
const tvState = { list: [], busy: false };
const tvEl = (id) => document.getElementById(id);
function tvLocal(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 16);
}
function tvFileData(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new Error("Lecture de l’image impossible."));
    r.readAsDataURL(file);
  });
}
function tvReset() {
  tvEl("tvprog-form").reset();
  tvEl("tvprog-id").value = "";
  tvEl("tvprog-state").textContent = "";
  tvEl("tvprog-save").textContent = "Publier le programme";
}
function tvRender() {
  const body = tvEl("tvprog-rows");
  body.textContent = "";
  if (!tvState.list.length) {
    const tr = document.createElement("tr");
    const td = document.createElement("td");
    td.colSpan = 5;
    td.className = "text-muted";
    td.textContent = "Aucun programme publié pour le moment.";
    tr.append(td);
    body.append(tr);
    return;
  }
  for (const p of tvState.list) {
    const tr = document.createElement("tr");
    const cell = (text) => { const td = document.createElement("td"); td.textContent = text; tr.append(td); return td; };
    cell((p.featured ? "★ " : "") + p.title + (p.channel ? " · " + p.channel : ""));
    cell(p.providerName);
    cell(p.startsAt ? new Date(p.startsAt).toLocaleString("fr-FR") : "—");
    const st = document.createElement("td");
    const badge = document.createElement("span");
    badge.className = "badge badge-outline-" + (p.active ? "success" : "secondary") + " cp-badge";
    badge.textContent = p.active ? "Publié" : "Masqué";
    st.append(badge);
    tr.append(st);
    const act = document.createElement("td");
    const mk = (label, icon, cls, fn) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "btn btn-sm btn-icon-text mr-1 " + cls;
      b.innerHTML = '<i class="mdi mdi-' + icon + ' btn-icon-prepend"></i>';
      b.append(label);
      b.onclick = fn;
      act.append(b);
    };
    mk("Modifier", "pencil", "btn-primary", () => {
      tvEl("tvprog-id").value = p.id;
      tvEl("tvprog-provider").value = p.provider;
      tvEl("tvprog-category").value = p.category || "Film";
      tvEl("tvprog-channel").value = p.channel || "";
      tvEl("tvprog-title").value = p.title || "";
      tvEl("tvprog-subtitle").value = p.subtitle || "";
      tvEl("tvprog-description").value = p.description || "";
      tvEl("tvprog-start").value = tvLocal(p.startsAt);
      tvEl("tvprog-end").value = tvLocal(p.endsAt);
      tvEl("tvprog-link").value = p.subscribeUrl || "";
      tvEl("tvprog-featured").checked = !!p.featured;
      tvEl("tvprog-save").textContent = "Enregistrer les modifications";
      tvEl("tvprog-form").scrollIntoView({ behavior: "smooth" });
    });
    mk(p.active ? "Masquer" : "Publier", p.active ? "eye-off" : "eye", "btn-warning", () => tvPost({ action: "toggle", id: p.id, active: !p.active }));
    mk("Supprimer", "delete", "btn-danger", () => { if (confirm("Supprimer ce programme ?")) tvPost({ action: "delete", id: p.id }); });
    tr.append(act);
    body.append(tr);
  }
}
async function tvLoad() {
  const data = await api("/api/tv-programs");
  tvState.list = data.programs || [];
  tvRender();
}
async function tvPost(body) {
  try {
    await api("/api/tv-programs", { method: "POST", headers: { "content-type": "application/json", "x-csrf-token": state.session.csrf }, body: JSON.stringify(body) });
    await tvLoad();
  } catch (e) { tvEl("tvprog-state").textContent = e.message; }
}
async function bootTvPrograms() {
  tvEl("tvprog-view").hidden = false;
  tvEl("tvprog-reset").onclick = tvReset;
  tvEl("tvprog-form").onsubmit = async (event) => {
    event.preventDefault();
    if (tvState.busy) return;
    const state = tvEl("tvprog-state");
    const title = tvEl("tvprog-title").value.trim();
    if (title.length < 2) { state.textContent = "Le titre est requis."; return; }
    tvState.busy = true;
    state.textContent = "Publication en cours…";
    try {
      const file = tvEl("tvprog-image").files[0];
      if (file && file.size > 4 * 1024 * 1024) throw new Error("L’image dépasse 4 Mo.");
      const imageUrl = file ? await tvFileData(file) : undefined;
      const start = tvEl("tvprog-start").value, end = tvEl("tvprog-end").value;
      await api("/api/tv-programs", {
        method: "POST",
        headers: { "content-type": "application/json", "x-csrf-token": state.session.csrf },
        body: JSON.stringify({
          action: "save", id: tvEl("tvprog-id").value || undefined, provider: tvEl("tvprog-provider").value, category: tvEl("tvprog-category").value,
          channel: tvEl("tvprog-channel").value, title, subtitle: tvEl("tvprog-subtitle").value, description: tvEl("tvprog-description").value,
          startsAt: start ? new Date(start).toISOString() : null, endsAt: end ? new Date(end).toISOString() : null,
          subscribeUrl: tvEl("tvprog-link").value || null, featured: tvEl("tvprog-featured").checked, imageUrl, bannerUrl: imageUrl,
        }),
      });
      tvReset();
      state.textContent = "Programme enregistré.";
      await tvLoad();
    } catch (e) { state.textContent = e.message; }
    tvState.busy = false;
  };
  await tvLoad();
}
