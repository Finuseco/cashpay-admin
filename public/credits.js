// Crédits administratifs et paie groupée (PIN professionnel obligatoire).
let creditCfg = null;
let creditUserSel = null;
let creditRequestId = crypto.randomUUID();
let bulkRequestId = crypto.randomUUID();
let bulkChecked = null;
let creditHistPage = 0;
const cPost = (url, body) =>
  api(url, {
    method: "POST",
    headers: { "content-type": "application/json", "x-csrf-token": state.session.csrf },
    body: JSON.stringify(body),
  });
const cText = (tag, text, cls) => {
  const e = document.createElement(tag);
  e.textContent = text ?? "";
  if (cls) e.className = cls;
  return e;
};
function creditChannelBoxes(el, name) {
  el.replaceChildren();
  const labels = { sms: "SMS", whatsapp: "WhatsApp", email: "E-mail" };
  for (const ch of ["sms", "whatsapp", "email"]) {
    const ok = !!creditCfg.channels[ch];
    const l = document.createElement("label");
    l.style.opacity = ok ? "1" : ".5";
    const i = document.createElement("input");
    i.type = "checkbox";
    i.className = name;
    i.value = ch;
    i.disabled = !ok;
    i.checked = ok;
    l.append(i, " " + labels[ch] + (ok ? "" : " (non configuré)"));
    el.append(l);
  }
}
const channelValues = (cls) => [...document.querySelectorAll("." + cls + ":checked")].map((c) => c.value);
function channelReport(res) {
  const names = { sms: "SMS", whatsapp: "WhatsApp", email: "E-mail" };
  const t = { queued: "envoyé en file", unavailable: "canal non configuré", failed: "échec de mise en file" };
  const parts = Object.entries(res.channels || {}).map(([k, v]) => `${names[k]} : ${t[v] || v}`);
  return parts.length ? " Messages : " + parts.join(" · ") + "." : "";
}
function fillSelect(sel, map, first) {
  sel.replaceChildren();
  const entries = Array.isArray(map) ? map.map((c) => [c, c]) : Object.entries(map);
  for (const [v, label] of entries) sel.append(new Option(label, v));
  if (first) sel.value = first;
}
function creditTab(name) {
  for (const t of ["single", "bulk", "history"]) $("credit-tab-" + t).hidden = t !== name;
  document.querySelectorAll("#credit-tabs .nav-link").forEach((a) => a.classList.toggle("active", a.dataset.tab === name));
  if (name === "history") creditHistoryLoad(true);
}
async function creditSearch() {
  const box = $("credit-results");
  box.replaceChildren();
  const q = $("credit-search").value.trim();
  if (q.length < 2) return;
  try {
    const data = await api("/api/users?search=" + encodeURIComponent(q));
    for (const u of data.users) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "list-group-item list-group-item-action";
      b.textContent = `${u.full_name || "—"} · ${u.id_wallet} · ${u.phone || ""} · ${u.role} · ${u.country || ""}`;
      b.addEventListener("click", () => {
        creditUserSel = u;
        const s = $("credit-selected");
        s.hidden = false;
        s.textContent = `Client sélectionné : ${u.full_name} (${u.id_wallet}) — ${u.role}, ${u.country || "pays inconnu"}`;
        box.replaceChildren();
        creditRequestId = crypto.randomUUID();
      });
      box.append(b);
    }
    if (!data.users.length) box.append(cText("div", "Aucun client trouvé.", "text-muted"));
  } catch (e) {
    box.append(cText("div", e.message, "text-danger"));
  }
}
async function creditSubmit() {
  const st = $("credit-state");
  try {
    if (!creditUserSel) throw new Error("Choisissez d’abord un client.");
    const amount = $("credit-amount").value.trim();
    if (!confirm(`Créditer ${amount} ${$("credit-currency").value} sur le compte de ${creditUserSel.full_name} (${creditUserSel.id_wallet}) ?`)) return;
    st.className = "mt-3 text-muted";
    st.textContent = "Crédit en cours…";
    const res = await cPost("/api/credits", {
      request_id: creditRequestId,
      user_id: creditUserSel.id,
      currency: $("credit-currency").value,
      amount,
      kind: $("credit-kind").value,
      reason: $("credit-reason").value,
      reference: $("credit-reference").value,
      agency: $("credit-agency").value,
      channels: channelValues("credit-ch"),
      pin: $("credit-pin").value,
    });
    $("credit-pin").value = "";
    st.className = "mt-3 text-success";
    st.textContent = `Compte crédité : ${res.amount} ${res.currency}. Référence ${res.reference}.${res.replayed ? " (déjà enregistré)" : ""}${channelReport(res)}`;
    creditRequestId = crypto.randomUUID();
    $("credit-amount").value = "";
    $("credit-reason").value = "";
  } catch (e) {
    st.className = "mt-3 text-danger";
    st.textContent = e.message;
  }
}
function bulkItems() {
  return $("bulk-lines").value
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => {
      const m = l.split(/[;\t,]|\s{2,}|\s(?=[\d.,]+$)/).map((x) => x.trim()).filter(Boolean);
      return { wallet: m[0], amount: m[m.length - 1] };
    });
}
function bulkBody(extra) {
  return {
    company: $("bulk-company").value,
    currency: $("bulk-currency").value,
    kind: $("bulk-kind").value,
    source: $("bulk-source").value,
    partner_wallet: $("bulk-partner").value,
    reference: $("bulk-reference").value,
    agency: $("bulk-agency").value,
    reason: $("bulk-reason").value,
    channels: channelValues("bulk-ch"),
    items: bulkItems(),
    ...extra,
  };
}
async function bulkPreview() {
  const st = $("bulk-state");
  try {
    st.className = "mt-3 text-muted";
    st.textContent = "Vérification…";
    const res = await cPost("/api/credits/bulk", bulkBody({ preview: true }));
    const tb = $("bulk-preview-rows");
    tb.replaceChildren();
    for (const l of res.lines) {
      const tr = document.createElement("tr");
      tr.append(cText("td", l.id_wallet), cText("td", l.full_name), cText("td", `${l.amount} ${res.currency}`, "text-right"));
      tb.append(tr);
    }
    $("bulk-total").textContent = `${res.count} bénéficiaires — total ${res.total} ${res.currency}` +
      (res.partner ? ` — débité de ${res.partner.full_name} (solde ${res.partner.balance} ${res.currency})` : " — crédité depuis le dépôt reçu");
    $("bulk-preview-box").hidden = false;
    bulkChecked = JSON.stringify(bulkBody({}));
    st.textContent = "";
  } catch (e) {
    $("bulk-preview-box").hidden = true;
    st.className = "mt-3 text-danger";
    st.textContent = e.message;
  }
}
async function bulkSubmit() {
  const st = $("bulk-state");
  try {
    if (bulkChecked !== JSON.stringify(bulkBody({}))) throw new Error("La liste a changé : cliquez de nouveau sur « Vérifier la liste ».");
    if (!confirm($("bulk-total").textContent + "\n\nConfirmer le paiement ?")) return;
    st.className = "mt-3 text-muted";
    st.textContent = "Paiement en cours…";
    const res = await cPost("/api/credits/bulk", bulkBody({ request_id: bulkRequestId, pin: $("bulk-pin").value }));
    $("bulk-pin").value = "";
    st.className = "mt-3 text-success";
    st.textContent = `Paie effectuée : ${res.count} bénéficiaires, ${res.total} ${res.currency}.${res.reference ? " Référence " + res.reference + "." : ""}${res.replayed ? " (déjà enregistrée)" : ""}${channelReport(res)}`;
    $("bulk-preview-box").hidden = true;
    bulkRequestId = crypto.randomUUID();
    bulkChecked = null;
  } catch (e) {
    st.className = "mt-3 text-danger";
    st.textContent = e.message;
  }
}
async function creditHistoryLoad(reset) {
  if (reset) {
    creditHistPage = 0;
    $("credit-history-rows").replaceChildren();
  }
  const data = await api("/api/credits/history?page=" + creditHistPage);
  for (const r of data.items) {
    const tr = document.createElement("tr");
    tr.append(
      cText("td", new Date(r.created_at).toLocaleString("fr-FR")),
      cText("td", `${r.name || "—"} (${r.wallet || ""})`),
      cText("td", `${r.amount} ${r.currency}`),
      cText("td", (creditCfg.kinds[r.kind] || r.kind || "")),
      cText("td", r.description || ""),
      cText("td", [r.deposit_reference, r.agency].filter(Boolean).join(" · ")),
      cText("td", r.admin || ""),
      cText("td", r.reference_code),
    );
    $("credit-history-rows").append(tr);
  }
  $("credit-history-more").hidden = !data.hasMore;
}
async function bootCredits() {
  $("credits-view").hidden = false;
  creditCfg = await api("/api/credits/config");
  const cur = ["USD", "EUR", ...creditCfg.currencies.filter((c) => !["USD", "EUR"].includes(c))];
  fillSelect($("credit-currency"), cur, "USD");
  fillSelect($("bulk-currency"), cur, "USD");
  fillSelect($("credit-kind"), creditCfg.kinds, "deposit");
  fillSelect($("bulk-kind"), creditCfg.kinds, "salary");
  creditChannelBoxes($("credit-channels"), "credit-ch");
  creditChannelBoxes($("bulk-channels"), "bulk-ch");
  document.querySelectorAll("#credit-tabs .nav-link").forEach((a) =>
    a.addEventListener("click", (e) => {
      e.preventDefault();
      creditTab(a.dataset.tab);
    }),
  );
  $("credit-search-btn").addEventListener("click", creditSearch);
  $("credit-search").addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      creditSearch();
    }
  });
  $("credit-submit").addEventListener("click", creditSubmit);
  $("bulk-source").addEventListener("change", () => ($("bulk-partner-box").hidden = $("bulk-source").value !== "partner_wallet"));
  $("bulk-preview").addEventListener("click", bulkPreview);
  $("bulk-submit").addEventListener("click", bulkSubmit);
  $("credit-history-more").addEventListener("click", () => {
    creditHistPage++;
    creditHistoryLoad(false);
  });
}
