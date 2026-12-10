import { smtpTransport, escape } from "./mailer.js";
import { emailEnvelope } from "./message-dispatch.js";

// Contenu officiel de chaque nomination : pouvoirs, avantages et obligations.
// Aucun taux chiffré n'est promis ici : les commissions suivent le barème en vigueur.
const COMMON_AGENT = [
  "Effectuer les dépôts, retraits et transferts pour les clients, depuis votre compte agent.",
  "Créer des comptes clients depuis votre compte (inscription assistée avec certificat d'inscription).",
  "Bénéficier du parrainage : prime sur les clients que vous amenez.",
  "Percevoir une commission sur chaque transaction effectuée (transfert, retrait, dépôt), selon le barème en vigueur dans votre devise.",
];
export const roleArticles = {
  Agent: {
    title: "Agent CashPay All",
    powers: [
      ...COMMON_AGENT,
      "Accès agent offert pour la durée indiquée dans votre notification, sans débit à la nomination.",
    ],
    duties: [
      "Vérifier l'identité de chaque client avant toute opération.",
      "Ne jamais demander ni conserver le code PIN d'un client.",
      "Renouveler l'abonnement agent à son échéance pour conserver l'accès.",
    ],
  },
  GlobalAgent: {
    title: "Agent global CashPay All",
    powers: [
      ...COMMON_AGENT,
      "Statut d'agent standard permanent : aucun abonnement à renouveler, aucun frais de renouvellement.",
      "Traitement exclusif des demandes de retrait Western Union, MoneyGram et RIA des clients de VOTRE province (ou de votre pays si celui-ci n'est pas découpé en provinces).",
      "Consultation des données d'un bénéficiaire uniquement pour les demandes déposées dans votre périmètre, au moment du traitement.",
      "Un seul agent global est nommé par province : vous êtes l'interlocuteur unique de CashPay All pour ce périmètre.",
    ],
    duties: [
      "Ne traiter que les demandes de votre province ; aucune autre province, même dans le même pays, ne vous est accessible.",
      "Garder strictement confidentielles les données des bénéficiaires et ne jamais les divulguer ni les copier.",
      "Payer le bénéficiaire uniquement après vérification de son identité et de la référence du transfert, puis confirmer l'opération dans l'application.",
      "Toute consultation et toute opération sont journalisées et peuvent être auditées.",
    ],
  },
  SuperAgent: {
    title: "Super agent CashPay All",
    powers: [
      ...COMMON_AGENT,
      "Superviser les agents de votre pays et valider les opérations qui relèvent de votre niveau.",
    ],
    duties: ["Respecter le périmètre du pays attribué.", "Signaler toute anomalie à l'administration."],
  },
  SubSuperAgent: {
    title: "Sous-super agent CashPay All",
    powers: [
      ...COMMON_AGENT,
      "Superviser les agents de votre province et valider les opérations qui relèvent de votre niveau.",
    ],
    duties: ["Respecter le périmètre de la province attribuée.", "Signaler toute anomalie à l'administration."],
  },
  Manager: {
    title: "Manager CashPay All",
    powers: [
      "Représenter CashPay All dans votre périmètre et suivre l'activité des agents rattachés.",
      "Accéder aux tableaux de suivi prévus pour votre rôle.",
    ],
    duties: ["Respecter la confidentialité des données consultées.", "Agir uniquement dans le périmètre attribué."],
  },
  AccountManager: {
    title: "Gestionnaire de compte CashPay All",
    powers: [
      "Créer et accompagner les comptes clients de votre périmètre depuis le back-office.",
      "Suivre les inscriptions et les cartes de votre périmètre.",
    ],
    duties: ["Ne jamais demander le PIN d'un client.", "Agir uniquement dans le périmètre attribué."],
  },
  Admin: {
    title: "Administrateur CashPay All",
    powers: ["Administration complète du back-office, selon les règles de sécurité en vigueur."],
    duties: ["Protéger vos accès et votre PIN d'administrateur.", "Toutes vos actions sont journalisées."],
  },
  PartnerB2B: {
    title: "Partenaire B2B CashPay All",
    powers: ["Utiliser les services partenaires et les clés d'API (test et production) liés à votre compte."],
    duties: ["Garder vos clés secrètes.", "Respecter les règles de liquidité et de conformité des services partenaires."],
  },
  Seller: {
    title: "Vendeur CashPay All",
    powers: ["Publier et vendre vos produits sur la boutique CashPay All.", "Suivre vos commandes et vos paiements."],
    duties: ["Livrer les produits commandés.", "Respecter les règles de la boutique."],
  },
  Publisher: {
    title: "Éditeur / publicitaire CashPay All",
    powers: ["Publier des contenus et des annonces sur la plateforme."],
    duties: ["Respecter les règles de publication.", "Ne diffuser que des contenus licites."],
  },
  Guarantor: {
    title: "Garant CashPay All",
    powers: ["Garantir les demandes de prêt des clients que vous acceptez de soutenir."],
    duties: ["Mesurer votre engagement avant chaque garantie.", "Respecter les conditions du prêt garanti."],
  },
  Client: {
    title: "Client CashPay All",
    powers: ["Utiliser les services CashPay All réservés aux clients."],
    duties: [],
  },
};
export function appointmentReference(interventionId, idWallet) {
  return `NOM-${String(interventionId).padStart(6, "0")}-${idWallet}`;
}
const t = (s) => String(s ?? "").replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/–|—/g, "-").replace(/[^\x09\x0a\x0d\x20-\xff]/g, "?");
const pdfEsc = (s) => t(s).replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
function wrap(text, max) {
  const out = [];
  for (const para of t(text).split("\n")) {
    let line = "";
    for (const word of para.split(/\s+/)) {
      if ((line + " " + word).trim().length > max) { out.push(line); line = word; }
      else line = (line + " " + word).trim();
    }
    out.push(line);
  }
  return out;
}
// Générateur PDF minimal (Helvetica, A4) sans dépendance externe.
export function buildAppointmentPdf(d) {
  const page = [];
  let y = 800, cur = [];
  const flush = () => { page.push(cur.join("\n")); cur = []; y = 800; };
  const text = (s, size = 10, bold = false, x = 50, gap = 1.45) => {
    for (const l of wrap(s, Math.floor(95 * (10 / size)))) {
      if (y < 60) flush();
      cur.push(`BT /${bold ? "F2" : "F1"} ${size} Tf ${x} ${y} Td (${pdfEsc(l)}) Tj ET`);
      y -= size * gap;
    }
  };
  const space = (n = 8) => { y -= n; };
  cur.push("0.36 0.18 0.62 rg 0 790 595 52 re f 1 1 1 rg");
  cur.push(`BT /F2 20 Tf 50 806 Td (${pdfEsc("CashPay All - Certificat de nomination")}) Tj ET`);
  cur.push("0 0 0 rg");
  y = 765;
  text(`Reference : ${d.reference}`, 10, true);
  text(`Date : ${d.date}`, 10);
  space();
  text("Il est certifie que :", 11);
  text(d.fullName, 15, true);
  text(`Compte : ${d.idWallet}`, 10);
  space();
  text(`a ete nomme(e) : ${d.article.title}`, 12, true);
  text(`Perimetre : ${d.country || "-"}${d.province ? " / " + d.province : ""}`, 11, true);
  if (d.previousRole) text(`Role precedent : ${d.previousRole}`, 10);
  if (d.agentUntil) text(`Acces agent offert jusqu'au : ${d.agentUntil}`, 10);
  space(10);
  text("Pouvoirs et avantages", 13, true);
  for (const p of d.article.powers) text("- " + p, 10, false, 56);
  space(10);
  if (d.article.duties.length) {
    text("Obligations", 13, true);
    for (const p of d.article.duties) text("- " + p, 10, false, 56);
    space(10);
  }
  text("Les commissions suivent le bareme en vigueur dans votre devise. Ce certificat ne contient aucun code PIN ni secret. Conservez-le ; il peut etre verifie aupres de CashPay All.", 9);
  space(14);
  text("Finuseco SARL - CashPay All", 10, true);
  flush();
  const objs = [];
  const add = (s) => { objs.push(s); return objs.length; };
  add("<< /Type /Catalog /Pages 2 0 R >>");
  add("PLACEHOLDER");
  add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
  const kids = [];
  for (const content of page) {
    const c = add(`<< /Length ${Buffer.byteLength(content, "latin1")} >>\nstream\n${content}\nendstream`);
    const p = add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${c} 0 R >>`);
    kids.push(`${p} 0 R`);
  }
  objs[1] = `<< /Type /Pages /Kids [${kids.join(" ")}] /Count ${kids.length} >>`;
  let out = "%PDF-1.4\n";
  const offsets = [];
  objs.forEach((o, i) => { offsets.push(Buffer.byteLength(out, "latin1")); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = Buffer.byteLength(out, "latin1");
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offsets.map((o) => String(o).padStart(10, "0") + " 00000 n \n").join("");
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(out, "latin1");
}
export function appointmentHtml(d) {
  const li = (a) => a.map((x) => `<li>${escape(x)}</li>`).join("");
  return `<p>Bonjour ${escape(d.firstName || d.fullName)},</p>
<p>L'administration de CashPay All vous a nomme(e) <strong>${escape(d.article.title)}</strong>${d.country ? " pour <strong>" + escape(d.country) + (d.province ? " / " + escape(d.province) : "") + "</strong>" : ""}.</p>
<p>Reference : <strong>${escape(d.reference)}</strong>. Votre certificat de nomination est joint a cet e-mail (PDF).</p>
<h3>Vos pouvoirs et avantages</h3><ul>${li(d.article.powers)}</ul>
${d.article.duties.length ? "<h3>Vos obligations</h3><ul>" + li(d.article.duties) + "</ul>" : ""}
<p>Les commissions suivent le bareme en vigueur dans votre devise. Ne communiquez jamais votre code PIN.</p>`;
}
export async function sendAppointmentEmail(config, to, data) {
  if (!config?.smtp?.host || !config.smtp.user || !config.smtp.password) return { sent: false, error: "smtp_not_configured" };
  try {
    const subject = `Votre nomination : ${data.article.title}`;
    const html = await emailEnvelope(subject, appointmentHtml(data));
    const pdf = buildAppointmentPdf(data);
    const info = await smtpTransport(config).sendMail({
      from: { name: "CashPay All", address: config.smtp.user },
      to, subject, html,
      text: `Vous avez ete nomme(e) ${data.article.title}. Reference ${data.reference}. Le certificat est joint.`,
      attachments: [{ filename: `Certificat-nomination-${data.reference}.pdf`, content: pdf, contentType: "application/pdf" }],
    });
    return { sent: info.accepted?.length > 0, error: null };
  } catch (e) {
    return { sent: false, error: String(e.code || e.message || e).slice(0, 80) };
  }
}
