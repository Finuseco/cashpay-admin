
const STATUS_LABELS = {
  pending: ["En attente", "warning", "clock-outline"],
  active: ["Activé", "success", "check-circle"],
  approved: ["Approuvé", "success", "check-circle"],
  completed: ["Terminé", "success", "check-circle"],
  cancelled: ["Annulé / remboursé", "danger", "close-circle"],
  rejected: ["Refusé", "danger", "close-circle"],
  failed: ["Échec", "danger", "alert-circle"],
};
function statusBadge(row, kind) {
  const wrap = document.createElement("div");
  const [label, tone, icon] = STATUS_LABELS[String(row.status || "").toLowerCase()] || [String(row.status || "—"), "info", "information"];
  const badge = document.createElement("span");
  badge.className = "badge badge-outline-" + tone + " cp-badge";
  const i = document.createElement("i");
  i.className = "mdi mdi-" + icon;
  badge.append(i, document.createTextNode(" " + label));
  wrap.append(badge);
  const extra = kind === "events"
    ? (row.description || "").slice(0, 160)
    : [row.processing_status, row.agent_name && row.agent_name + " · " + row.agent_wallet, row.payment_status && "Paiement " + row.payment_status].filter(Boolean).join(" · ");
  if (extra) {
    const small = document.createElement("div");
    small.className = "text-muted small mt-1";
    small.textContent = extra;
    wrap.append(small);
  }
  return wrap;
}
function serviceControls(busy) {
  for (const id of [
    "service-kind",
    "service-status",
    "service-refresh",
    "service-prev",
    "service-next",
  ])
    document.getElementById(id).disabled = busy;
  if (!busy)
    document.getElementById("service-status").disabled =
      document.getElementById("service-kind").value === "claims";
}
const serviceState = { page: 0, hasMore: false, busy: false, selection: null };
async function bootServiceRequests() {
  document.getElementById("service-requests-view").hidden = false;
  const wanted = new URLSearchParams(location.search).get("kind");
  if (["tv", "claims", "loans", "intl", "events"].includes(wanted)) {
    document.getElementById("service-kind").value = wanted;
    syncServiceStatusOptions();
  }
  await loadServiceRequests();
}
async function loadServiceRequests() {
  if (serviceState.busy) return;
  serviceState.busy = true;
  serviceControls(true);
  const kind = document.getElementById("service-kind").value;
  document.getElementById("service-state").textContent = "Chargement…";
  document.getElementById("service-status").disabled = kind === "claims";
  try {
    const data = await api(
      `/api/service-requests/${kind}?page=${serviceState.page}&status=${encodeURIComponent(document.getElementById("service-status").value)}`,
    );
    serviceState.hasMore = data.hasMore || data.historyHasMore;
    fillRows(
      "service-rows",
      (kind === "tv" ? data.requests : kind === "loans" ? data.loans : kind === "intl" ? data.sends : kind === "events" ? data.requests : data.claims).map((row) => {
        const actions = element("div", "", "d-flex flex-column align-items-stretch");
        for (const [label, action] of kind === "loans" && row.status === "pending"
          ? [
              ["Approuver", "approve"],
              ["Rejeter", "reject"],
            ]
          : kind === "tv" && row.status === "pending"
          ? [
              ["Activer", "activate"],
              ["Rejeter", "reject"],
            ]
          : kind === "events" && row.status === "pending"
          ? [
              ["Activer", "approve"],
              ["Refuser", "reject"],
            ]
          : kind === "intl" && row.status === "pending"
          ? [
              ["Valider", "approve"],
              ["Rejeter", "reject"],
            ]
          : kind === "claims" &&
              row.status === "pending" &&
              !row.processing_status
            ? [
                ["Approuver", "approve"],
                ["Rejeter", "reject"],
              ]
            : []) {
          const button = element(
            "button",
            label,
            "btn btn-sm btn-icon-text mr-2 mb-2 cp-action " + (action === "reject" ? "btn-danger" : "btn-success"),
          );
          button.type = "button";
          const icon = document.createElement("i");
          icon.className =
            "mdi btn-icon-prepend mdi-" +
            (action === "reject"
              ? "close-circle"
              : kind === "tv"
              ? "television-play"
              : kind === "intl"
              ? "send-check"
              : kind === "loans"
              ? "cash-check"
              : kind === "events"
              ? "ticket-confirmation"
              : "check-circle");
          icon.setAttribute("aria-hidden", "true");
          button.prepend(icon, document.createTextNode(" "));
          button.onclick = () => {
            serviceState.selection = { id: row.id, kind, action };
            document.getElementById("service-action-title").textContent =
              label + " — demande #" + row.id;
            document.getElementById("service-provider-reference").value = "";
            const refCfg = {
              "tv:activate": ["Confirmation de l’opérateur (facultatif — laissez vide si la recharge du décodeur est faite)", false],
              "tv:reject": ["Motif communiqué au client (facultatif) — ex. numéro de décodeur invalide", false],
              "intl:approve": ["Numéro de suivi (MTCN / référence) remis par le service d’envoi — obligatoire", true],
              "claims:reject": ["Motif du rejet communiqué au client — obligatoire", true],
              "events:reject": ["Motif communiqué au demandeur (facultatif)", false],
              "intl:reject": ["Motif du rejet communiqué au client — obligatoire", true],
            }[kind + ":" + action];
            document.getElementById("service-reference-label").textContent = refCfg ? refCfg[0] : "";
            document.getElementById("service-provider-reference").required = refCfg ? refCfg[1] : false;
            document.getElementById("service-provider-reference").closest(".form-group").hidden = !refCfg;
            document.getElementById("service-panel-error").textContent = "";
            document.getElementById("service-pin").value = "";
            document.getElementById("service-action-panel").hidden = false;
            document.getElementById("service-action-panel").scrollIntoView({
              block: "nearest",
              behavior: "smooth",
            });
          };
          actions.append(button);
        }
        return [
          `#${row.id} · ${row.full_name || ""} · ${row.id_wallet || ""} · ${row.country || row.origin_country || ""}`,
          kind === "events"
            ? `${row.organizationName || ""} · ${row.activity || ""} · ${row.phone || ""} · ${row.email || ""} · ${row.events} événement(s)`
            : kind === "loans"
            ? `Crédit ${row.amount} ${row.currency} · ${row.duration} mois · taux ${row.interest_rate} %${row.agent_name ? " · demandé par l’agent " + row.agent_name + " (" + row.agent_wallet + ")" : ""}`
            : kind === "intl"
            ? `${row.provider} · ${row.amount} ${row.currency} (frais ${row.fee || 0}) · ${row.origin_country || ""} → ${row.dest_country || ""} · Bénéficiaire ${row.receiver_name || ""} ${row.receiver_phone || ""}${row.tracking_number ? " · Suivi " + row.tracking_number : ""}`
            : kind === "tv"
            ? `${row.operator_name} · ${row.service_name} · ${row.amount} ${row.currency} · Décodeur ${row.smartcard_number}`
            : `${row.provider} · ${row.expected_amount} ${row.expected_currency} → ${row.receive_in_currency}`,
          statusBadge(row, kind),
          actions,
        ];
      }),
      4,
    );
    document.getElementById("service-history-panel").hidden = false;
    if (data.history)
      fillRows(
        "service-history-rows",
        data.history.map((row) => [
          `${date(row.created_at)} · #${row.claim_id || "—"}`,
          `${row.actor_name || ""} · ${row.actor_wallet || ""}`,
          row.action,
          typeof row.detail === "string"
            ? row.detail
            : JSON.stringify(row.detail),
        ]),
        4,
      );
    document.getElementById("service-state").textContent =
      "Données actualisées à " + new Date().toLocaleTimeString("fr-FR") + ".";
  } catch (e) {
    document.getElementById("service-state").textContent = e.message;
    serviceState.hasMore = false;
    fillRows("service-rows", [], 4);
    fillRows("service-history-rows", [], 4);
  } finally {
    serviceState.busy = false;
    serviceControls(false);
    document.getElementById("service-prev").disabled = serviceState.page === 0;
    document.getElementById("service-next").disabled = !serviceState.hasMore;
  }
}
function syncServiceStatusOptions() {
  const kind = document.getElementById("service-kind").value;
  const options =
    kind === "loans"
      ? [["pending", "En attente"], ["approved", "Approuvés"], ["rejected", "Rejetés"], ["all", "Tous"]]
      : kind === "events"
      ? [["pending", "En attente"], ["approved", "Activés"], ["rejected", "Refusés"]]
      : [["pending", "En attente"], ["active", "Activés"], ["cancelled", "Annulés / remboursés"], ["all", "Tous"]];
  document.getElementById("service-status").replaceChildren(...options.map(([v, l]) => new Option(l, v)));
}
document.getElementById("service-kind").addEventListener("change", syncServiceStatusOptions);
for (const id of ["service-kind", "service-status"])
  document.getElementById(id).addEventListener("change", () => {
    serviceState.page = 0;
    serviceState.selection = null;
    document.getElementById("service-action-panel").hidden = true;
    void loadServiceRequests();
  });
document.getElementById("service-refresh").onclick = () =>
  void loadServiceRequests();
document.getElementById("service-prev").onclick = () => {
  if (serviceState.page > 0) {
    serviceState.page--;
    void loadServiceRequests();
  }
};
document.getElementById("service-next").onclick = () => {
  serviceState.page++;
  void loadServiceRequests();
};
document.getElementById("service-action-cancel").onclick = () => {
  serviceState.selection = null;
  document.getElementById("service-action-panel").hidden = true;
  document.getElementById("service-pin").value = "";
};
document
  .getElementById("service-action-form")
  .addEventListener("submit", async (event) => {
    event.preventDefault();
    if (serviceState.busy || !serviceState.selection) return;
    const selected = serviceState.selection;
    serviceState.busy = true;
    serviceControls(true);
    const button = event.currentTarget.querySelector("button[type=submit]");
    button.disabled = true;
    try {
      await api("/api/service-requests/" + selected.kind, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-csrf-token": state.session.csrf,
        },
        body: JSON.stringify({
          ...selected,
          pin: document.getElementById("service-pin").value,
          providerReference: document.getElementById("service-provider-reference").value,
        }),
      });
      document.getElementById("service-action-panel").hidden = true;
      serviceState.selection = null;
      serviceState.busy = false;
      await loadServiceRequests();
      document.getElementById("service-state").textContent =
        "Action exécutée avec succès. Le client a été notifié (application, e-mail et SMS). " + document.getElementById("service-state").textContent;
    } catch (e) {
      document.getElementById("service-state").textContent = e.message;
      document.getElementById("service-panel-error").textContent = e.message;
    } finally {
      document.getElementById("service-pin").value = "";
      serviceState.busy = false;
      serviceControls(false);
      document.getElementById("service-prev").disabled = serviceState.page === 0;
      document.getElementById("service-next").disabled = !serviceState.hasMore;
      button.disabled = false;
    }
  });

// Recherche instantanée dans la liste affichée (nom, ID wallet, décodeur, pays, opérateur…).
document.addEventListener("input", (e) => {
  if (e.target?.id !== "service-search") return;
  const q = e.target.value.trim().toLowerCase();
  document.querySelectorAll("#service-rows tr").forEach((tr) => {
    tr.hidden = q !== "" && !tr.textContent.toLowerCase().includes(q);
  });
});
