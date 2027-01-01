/* Ajoute une icône Material Design à chaque bouton qui n'en a pas, selon son rôle. */
(() => {
  const RULES = [
    [/^précédent/i, "chevron-left", "before"],
    [/^suivant/i, "chevron-right", "after"],
    [/actualiser|rafraîchir/i, "refresh"],
    [/enregistrer|sauvegarder|mettre à jour/i, "content-save"],
    [/tout désactiver|désactiver|suspendre/i, "power"],
    [/activer/i, "flash"],
    [/supprimer|retirer/i, "delete"],
    [/annuler|fermer/i, "close"],
    [/confirmer|valider/i, "check-circle"],
    [/rechercher/i, "magnify"],
    [/envoyer|diffuser/i, "send"],
    [/vérifier|aperçu|préparer/i, "eye-check"],
    [/télécharger|exporter/i, "download"],
    [/calculer/i, "calculator"],
    [/nouvelle|nouveau|créer|ajouter/i, "plus-circle"],
    [/^plus$/i, "dots-horizontal"],
    [/modifier/i, "pencil"],
    [/consulter|voir|ouvrir/i, "eye"],
  ];
  function decorate(root) {
    for (const el of root.querySelectorAll("button.btn, a.btn, label.btn")) {
      if (el.dataset.cpIcon || el.querySelector("i.mdi")) continue;
      const text = el.textContent.trim();
      if (!text) continue;
      const rule = RULES.find(([re]) => re.test(text));
      if (!rule) continue;
      el.dataset.cpIcon = "1";
      const i = document.createElement("i");
      i.className = "mdi mdi-" + rule[1];
      i.setAttribute("aria-hidden", "true");
      el.classList.add("cp-iconbtn");
      if (rule[2] === "after") el.append(" ", i);
      else el.prepend(i, " ");
    }
  }
  const run = () => decorate(document);
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", run);
  else run();
  new MutationObserver(() => {
    clearTimeout(run.t);
    run.t = setTimeout(run, 60);
  }).observe(document.documentElement, { childList: true, subtree: true });
})();
