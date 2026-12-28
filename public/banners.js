const bannerState = { list: [], busy: false };
const bannerLabels = { popup: "Pop-up", agent_below: "Sous statut agent", update: "Mise à jour" };
function bannerShowFields() {
  const placement = $("banner-placement").value;
  $("banner-update-fields").hidden = placement !== "update";
  $("banner-repeat-group").hidden = placement !== "popup";
  $("banner-image-group").hidden = false;
  $("banner-media-row").hidden = placement === "update";
  $("banner-video-group").hidden = placement === "update" || $("banner-media-type").value !== "video";
}
function bannerReset() {
  $("banner-form").reset();
  $("banner-id").value = "";
  $("banner-preview").hidden = true;
  $("banner-state").textContent = "";
  bannerShowFields();
}
function bannerLocal(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 16);
}
function bannerFill(b) {
  $("banner-id").value = b.id;
  $("banner-placement").value = b.placement;
  $("banner-platform").value = b.platform;
  $("banner-priority").value = b.priority;
  $("banner-title").value = b.title || "";
  $("banner-message").value = b.message || "";
  $("banner-title-en").value = b.title_en || "";
  $("banner-message-en").value = b.message_en || "";
  $("banner-link").value = b.link_url || "";
  $("banner-image-url").value = b.image_url || "";
  $("banner-media-type").value = b.media_type || "image";
  $("banner-video-url").value = b.video_url || "";
  $("banner-version-name").value = b.version_name || "";
  $("banner-version-code").value = b.version_code || "";
  $("banner-force").checked = !!b.force_update;
  $("banner-notify").checked = b.notify !== false;
  $("banner-starts").value = bannerLocal(b.starts_at);
  $("banner-ends").value = bannerLocal(b.ends_at);
  $("banner-repeat").value = b.repeat_hours;
  $("banner-active").checked = !!b.active;
  $("banner-preview").src = b.image_url || "";
  $("banner-preview").hidden = !b.image_url;
  bannerShowFields();
  window.scrollTo({ top: 0, behavior: "smooth" });
}
function bannerPost(body) {
  return api("/api/banners", {
    method: "POST",
    headers: { "content-type": "application/json", "x-csrf-token": state.session.csrf },
    body: JSON.stringify(body),
    timeoutMs: 40000,
  });
}
function bannerFile(file) {
  return new Promise((resolve, reject) => {
    if (!file) return resolve(undefined);
    if (file.size > 4 * 1024 * 1024) return reject(Error("Image trop lourde (4 Mo maximum)."));
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => reject(Error("Lecture de l’image impossible."));
    r.readAsDataURL(file);
  });
}
async function bannerLoad() {
  const data = await api("/api/banners");
  bannerState.list = data.banners;
  fillRows(
    "banner-rows",
    data.banners.map((b) => {
      const img = element("img");
      img.src = b.image_url || "";
      if (b.media_type === "video") img.alt = "vidéo";
      img.alt = "";
      img.style.cssText = "width:64px;height:64px;object-fit:cover;border-radius:8px";
      if (!b.image_url) img.hidden = true;
      const info = element("div");
      info.append(element("strong", b.title || "—"), element("br"), element("small", b.link_url || "", "text-muted"));
      const actions = element("div");
      for (const [label, fn] of [
        ["Modifier", () => bannerFill(b)],
        [b.active ? "Désactiver" : "Activer", async () => { await bannerPost({ id: b.id, action: "toggle" }); await bannerLoad(); }],
        ["Supprimer", async () => { if (confirm("Supprimer cette bannière ?")) { await bannerPost({ id: b.id, action: "delete" }); await bannerLoad(); } }],
      ]) {
        const btn = element("button", label, "btn btn-sm btn-outline-primary mr-2 mb-2");
        btn.type = "button";
        btn.addEventListener("click", () => fn().catch((e) => ($("banner-state").textContent = e.message)));
        actions.append(btn);
      }
      const period = (b.starts_at ? date(b.starts_at) : "dès maintenant") + " → " + (b.ends_at ? date(b.ends_at) : "sans fin");
      return [img, bannerLabels[b.placement] + " · " + (b.platform === "all" ? "Android+iOS" : b.platform) + (b.version_name ? " · v" + b.version_name : ""), info, period, b.clicks, b.active ? "Active" : "Inactive", actions];
    }),
    7,
  );
}
async function bootBanners() {
  $("banners-view").hidden = false;
  $("banner-placement").addEventListener("change", bannerShowFields);
  $("banner-media-type").addEventListener("change", bannerShowFields);
  $("banner-reset").addEventListener("click", bannerReset);
  $("banner-image").addEventListener("change", () => {
    const f = $("banner-image").files[0];
    if (f) { $("banner-preview").src = URL.createObjectURL(f); $("banner-preview").hidden = false; }
  });
  $("banner-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    if (bannerState.busy) return;
    bannerState.busy = true;
    $("banner-state").textContent = "Publication…";
    try {
      const placement = $("banner-placement").value;
      const image_data = await bannerFile($("banner-image").files[0]);
      let video_url = $("banner-video-url").value;
      const video = $("banner-video").files[0];
      if (placement !== "update" && $("banner-media-type").value === "video" && video) {
        if (video.size > 30 * 1024 * 1024) throw Error("Vidéo trop lourde (30 Mo maximum).");
        $("banner-state").textContent = "Envoi de la vidéo…";
        const up = await api("/api/banners/video", {
          method: "POST",
          headers: { "content-type": video.type, "x-csrf-token": state.session.csrf },
          body: video,
          timeoutMs: 180000,
        });
        video_url = up.url;
      }
      const body = {
        id: $("banner-id").value || undefined,
        placement,
        platform: $("banner-platform").value,
        priority: Number($("banner-priority").value) || 0,
        title: $("banner-title").value,
        message: $("banner-message").value,
        title_en: $("banner-title-en").value,
        message_en: $("banner-message-en").value,
        link_url: $("banner-link").value,
        image_url: $("banner-image-url").value,
        image_data,
        media_type: placement === "update" ? "image" : $("banner-media-type").value,
        video_url,
        version_name: $("banner-version-name").value,
        version_code: $("banner-version-code").value,
        force_update: $("banner-force").checked,
        notify: $("banner-notify").checked,
        repeat_hours: Number($("banner-repeat").value) || 0,
        duration_hours: Number($("banner-duration").value) || 0,
        active: $("banner-active").checked,
        starts_at: $("banner-starts").value ? new Date($("banner-starts").value).toISOString() : "",
        ends_at: $("banner-ends").value ? new Date($("banner-ends").value).toISOString() : "",
      };
      await bannerPost(body);
      $("banner-state").textContent = "Bannière publiée. Elle s’affiche dans les applications sous 1 minute.";
      bannerReset();
      await bannerLoad();
    } catch (e) {
      $("banner-state").textContent = e.message;
    } finally {
      bannerState.busy = false;
    }
  });
  bannerShowFields();
  try { await bannerLoad(); } catch (e) { $("banner-state").textContent = e.message; }
}
