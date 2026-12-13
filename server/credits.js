import crypto from "node:crypto";
import registrationCountries from "./registration-countries.json" with { type: "json" };
import { adminPin } from "./client-management.js";
import { assertClientScope, deny } from "./staff-access.js";
import { addDelivery, requireMessageSchema } from "./message-outbox.js";

// Crédit administratif d'un compte (PIN professionnel obligatoire) et paie groupée.
const KINDS = {
  deposit: "Dépôt reçu à l'agence ou en caisse",
  salary: "Paiement de salaire",
  bonus: "Bonus ou récompense",
  refund: "Remboursement",
  adjustment: "Régularisation",
  other: "Autre motif",
};
const CHANNELS = ["sms", "whatsapp", "email"];
const MAX_AMOUNT = (cfg) => BigInt(Math.round(Number(cfg?.creditMax || 1000000) * 100));
const LOCAL = new Set(registrationCountries.map((c) => c.currency_code).filter(Boolean));
for (const c of ["USD", "EUR"]) LOCAL.add(c);

const cents = (value) => {
  const s = String(value ?? "").trim().replace(",", ".");
  if (!/^\d{1,12}(?:\.\d{1,2})?$/.test(s)) throw deny("Montant invalide (2 décimales au plus).", 400);
  const [w, f = ""] = s.split(".");
  const n = BigInt(w) * 100n + BigInt(f.padEnd(2, "0"));
  if (n <= 0n) throw deny("Le montant doit être positif.", 400);
  return n;
};
const fmt = (n) => `${n / 100n}.${String(n % 100n).padStart(2, "0")}`;
const cleanText = (v, min, max, label) => {
  const s = String(v ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").trim();
  if (s.length < min || s.length > max) throw deny(`${label} : ${min} à ${max} caractères.`, 400);
  return s;
};
const uuid = (v) => {
  if (typeof v !== "string" || !/^[0-9a-f-]{36}$/i.test(v)) throw deny("Identifiant de demande invalide. Actualisez la page.", 400);
  return v.toLowerCase();
};
function parseCommon(body, cfg) {
  const currency = String(body.currency || "").toUpperCase();
  if (!/^[A-Z]{3,5}$/.test(currency)) throw deny("Devise invalide.", 400);
  const kind = Object.hasOwn(KINDS, body.kind) ? body.kind : null;
  if (!kind) throw deny("Choisissez le type de crédit.", 400);
  const reason = cleanText(body.reason, 5, 300, "Motif");
  const reference = cleanText(body.reference || "", kind === "deposit" ? 3 : 0, 60, "Référence du dépôt");
  const agency = cleanText(body.agency || "", 0, 80, "Agence ou caisse");
  const channels = [...new Set(Array.isArray(body.channels) ? body.channels : [])].filter((c) => CHANNELS.includes(c));
  return { currency, kind, reason, reference, agency, channels };
}
export function availableChannels(config) {
  return {
    email: !!(config.smtp?.host && config.smtp?.user && config.smtp?.password),
    sms: !!(config.sms?.url && config.sms?.id && config.sms?.password),
    whatsapp: !!(config.whatsapp?.token && /^\d+$/.test(config.whatsapp?.phoneId || "")),
  };
}
export function creditConfig(config) {
  return {
    kinds: KINDS,
    channels: availableChannels(config),
    currencies: [...LOCAL].sort(),
    max: Number(config.creditMax || 1000000),
  };
}
async function currencyAllowed(db, userId, currency) {
  if (LOCAL.has(currency)) return true;
  const { rows } = await db.query(
    "SELECT (jsonb_typeof(balances::jsonb)='object' AND balances::jsonb ? $2) AS ok FROM wallets WHERE user_id=$1",
    [userId, currency],
  );
  return !!rows[0]?.ok;
}
const addBalance = (db, userId, currency, amount) =>
  db.query(
    "UPDATE wallets SET balances=jsonb_set(COALESCE(balances::jsonb,'{}'::jsonb),ARRAY[$2::text],to_jsonb(COALESCE((balances::jsonb->>$2)::numeric,0)+$3::numeric),true) WHERE user_id=$1",
    [userId, currency, amount],
  );
const newRef = () => "ADM-" + Date.now().toString(36).toUpperCase() + crypto.randomInt(0, 36 ** 4).toString(36).toUpperCase().padStart(4, "0");

function messageText(target, amount, currency, info, reference) {
  const label = KINDS[info.kind];
  return (
    `Bonjour${target.first_name ? " " + target.first_name : ""}, votre compte CashPay All vient d'être crédité de ${amount} ${currency}.\n` +
    `Type : ${label}\nMotif : ${info.reason}` +
    (info.reference ? `\nRéférence du dépôt : ${info.reference}` : "") +
    (info.agency ? `\nAgence / caisse : ${info.agency}` : "") +
    (info.company ? `\nEntreprise : ${info.company}` : "") +
    `\nRéférence opération : ${reference}\nL'équipe CashPay All`
  );
}
// Envoie seulement sur les canaux configurés ET pour lesquels le client a un contact.
async function queueChannels(pool, config, actor, targets, channels) {
  const avail = availableChannels(config);
  const result = {};
  for (const c of channels) result[c] = avail[c] ? "queued" : "unavailable";
  const usable = channels.filter((c) => avail[c]);
  if (!usable.length || !targets.length) return result;
  try {
    const db = await pool.connect();
    try {
      await requireMessageSchema(db);
      for (const ch of usable) {
        const id = crypto.randomUUID();
        await db.query(
          `INSERT INTO admin_communications(id,created_by,kind,channel,subject,message,format,filters,status,total)
           VALUES($1,$2,'action',$3,$4,$5,'text',$6,'queued',$7)`,
          [id, actor.id, ch, "Crédit de compte", "Notification de crédit de compte", JSON.stringify({ action: "admin_credit" }), targets.length],
        );
        for (const t of targets) await addDelivery(db, id, t.user, ch, "Crédit de compte CashPay All", t.text);
      }
    } finally {
      db.release();
    }
  } catch (error) {
    for (const c of usable) result[c] = "failed";
  }
  return result;
}

export async function creditUser(pool, actor, body, config) {
  const userId = Number(body.user_id);
  if (!Number.isInteger(userId) || userId <= 0) throw deny("Choisissez un client.", 400);
  const info = parseCommon(body, config);
  const amountCents = cents(body.amount);
  if (amountCents > MAX_AMOUNT(config)) throw deny(`Montant supérieur au plafond autorisé (${Number(config.creditMax || 1000000)}).`, 400);
  const requestId = uuid(body.request_id);
  const db = await pool.connect();
  let out;
  try {
    await db.query("BEGIN");
    const fresh = await adminPin(db, actor, body.pin);
    if (fresh.role !== "Admin") throw deny("Administrateur requis pour créditer un compte.");
    await db.query("SELECT pg_advisory_xact_lock(437022,hashtext($1))", [requestId]);
    const dup = await db.query("SELECT reference_code,amount::text,currency FROM transactions WHERE metadata->>'admin_credit_id'=$1 LIMIT 1", [requestId]);
    if (dup.rows.length) {
      await db.query("ROLLBACK");
      return { success: true, replayed: true, reference: dup.rows[0].reference_code, amount: dup.rows[0].amount, currency: dup.rows[0].currency, channels: {} };
    }
    await assertClientScope(db, fresh, userId);
    const { rows } = await db.query(
      "SELECT id,id_wallet,full_name,first_name,email,phone,country,role::text AS role,status::text AS status FROM users WHERE id=$1 FOR UPDATE",
      [userId],
    );
    const target = rows[0];
    if (!target || String(target.status).toLowerCase() !== "active") throw deny("Compte non actif : crédit impossible.", 409);
    if (["Admin", "AccountManager"].includes(target.role)) throw deny("Un compte du personnel ne peut pas être crédité.", 409);
    const w = await db.query("SELECT id FROM wallets WHERE user_id=$1 FOR UPDATE", [userId]);
    if (!w.rows.length) throw deny("Portefeuille introuvable pour ce client.", 409);
    if (!(await currencyAllowed(db, userId, info.currency))) throw deny("Devise non disponible pour ce portefeuille.", 409);
    const amount = fmt(amountCents);
    await addBalance(db, userId, info.currency, amount);
    const reference = newRef();
    const adminWallet = (await db.query("SELECT id_wallet FROM users WHERE id=$1", [actor.id])).rows[0]?.id_wallet || null;
    await db.query(
      `INSERT INTO transactions (reference_code,type_code,status,amount,currency,fee,description,sender_id,receiver_id,sender_wallet_id,receiver_wallet_id,metadata)
       VALUES ($1,'ADMIN_CREDIT','Completed',$2::numeric,$3,0,$4,$5,$6,$7,$8,$9::jsonb)`,
      [
        reference, amount, info.currency,
        `Crédit CashPay All — ${KINDS[info.kind]} : ${info.reason}`.slice(0, 250),
        actor.id, userId, adminWallet, target.id_wallet,
        JSON.stringify({ admin_credit: true, admin_credit_id: requestId, admin_id: actor.id, kind: info.kind, reason: info.reason, deposit_reference: info.reference || null, agency: info.agency || null }),
      ],
    );
    const text = messageText(target, amount, info.currency, info, reference);
    await db.query(
      "INSERT INTO notifications(user_id,title,description,type,link,is_read) VALUES($1,$2,$3,'general',NULL,FALSE)",
      [userId, `Compte crédité : ${amount} ${info.currency}`, text],
    );
    await db.query(
      "INSERT INTO super_agent_interventions(admin_user_id,target_user_id,action_type,detail) VALUES($1,$2,'ADMIN_CREDIT',$3)",
      [actor.id, userId, JSON.stringify({ reference, amount, currency: info.currency, kind: info.kind, reason: info.reason, deposit_reference: info.reference || null, agency: info.agency || null })],
    );
    await db.query("COMMIT");
    out = { success: true, replayed: false, reference, amount, currency: info.currency, target: { id: userId, id_wallet: target.id_wallet, full_name: target.full_name }, text, user: target };
  } catch (error) {
    await db.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    db.release();
  }
  const channels = await queueChannels(pool, config, actor, [{ user: out.user, text: out.text }], info.channels);
  delete out.user; delete out.text;
  return { ...out, channels };
}

async function resolveLines(db, items) {
  if (!Array.isArray(items) || !items.length) throw deny("Ajoutez au moins un bénéficiaire.", 400);
  if (items.length > 200) throw deny("200 bénéficiaires au maximum par lot.", 400);
  const seen = new Set();
  const wanted = items.map((it, i) => {
    const wallet = String(it.wallet || "").toUpperCase().replace(/\s+/g, "");
    if (!/^[A-Z]{2}\d{6,14}$/.test(wallet)) throw deny(`Ligne ${i + 1} : ID wallet invalide.`, 400);
    if (seen.has(wallet)) throw deny(`Ligne ${i + 1} : ID wallet en double (${wallet}).`, 400);
    seen.add(wallet);
    return { wallet, cents: cents(it.amount) };
  });
  const { rows } = await db.query(
    "SELECT id,id_wallet,full_name,first_name,email,phone,country,role::text AS role,status::text AS status FROM users WHERE UPPER(REPLACE(id_wallet,' ',''))=ANY($1::text[]) FOR UPDATE",
    [wanted.map((w) => w.wallet)],
  );
  const by = new Map(rows.map((r) => [String(r.id_wallet).toUpperCase().replace(/\s+/g, ""), r]));
  return wanted.map((w, i) => {
    const u = by.get(w.wallet);
    if (!u) throw deny(`Ligne ${i + 1} : ${w.wallet} introuvable.`, 404);
    if (String(u.status).toLowerCase() !== "active") throw deny(`Ligne ${i + 1} : ${w.wallet} n'est pas actif.`, 409);
    if (["Admin", "AccountManager"].includes(u.role)) throw deny(`Ligne ${i + 1} : compte du personnel non payable.`, 409);
    return { user: u, cents: w.cents };
  });
}

export async function bulkCredit(pool, actor, body, config, preview = false) {
  const info = parseCommon({ ...body, kind: body.kind || "salary" }, config);
  const company = cleanText(body.company || "", 0, 120, "Entreprise");
  const source = body.source === "partner_wallet" ? "partner_wallet" : "deposit";
  const requestId = preview ? null : uuid(body.request_id);
  const db = await pool.connect();
  let out;
  try {
    await db.query("BEGIN");
    let fresh = actor;
    if (!preview) {
      fresh = await adminPin(db, actor, body.pin);
      if (fresh.role !== "Admin") throw deny("Administrateur requis.");
      await db.query("SELECT pg_advisory_xact_lock(437023,hashtext($1))", [requestId]);
      const dup = await db.query("SELECT count(*)::int AS n,COALESCE(sum(amount),0)::text AS total FROM transactions WHERE metadata->>'admin_credit_batch'=$1", [requestId]);
      if (dup.rows[0].n > 0) {
        await db.query("ROLLBACK");
        return { success: true, replayed: true, count: dup.rows[0].n, total: dup.rows[0].total, currency: info.currency, channels: {} };
      }
    }
    const lines = await resolveLines(db, body.items);
    const max = MAX_AMOUNT(config);
    let total = 0n;
    for (const l of lines) {
      if (l.cents > max) throw deny(`Montant trop élevé pour ${l.user.id_wallet}.`, 400);
      total += l.cents;
      if (!(await currencyAllowed(db, l.user.id, info.currency))) throw deny(`${l.user.id_wallet} : devise indisponible.`, 409);
    }
    for (const l of lines) await assertClientScope(db, fresh, l.user.id);
    let partner = null;
    let partnerBalance = null;
    if (source === "partner_wallet") {
      const pw = String(body.partner_wallet || "").toUpperCase().replace(/\s+/g, "");
      if (!/^[A-Z]{2}\d{6,14}$/.test(pw)) throw deny("ID wallet du partenaire requis.", 400);
      partner = (await db.query("SELECT id,id_wallet,full_name,role::text AS role,status::text AS status FROM users WHERE UPPER(REPLACE(id_wallet,' ',''))=$1 FOR UPDATE", [pw])).rows[0];
      if (!partner || String(partner.status).toLowerCase() !== "active") throw deny("Partenaire introuvable ou inactif.", 404);
      if (lines.some((l) => l.user.id === partner.id)) throw deny("Le partenaire ne peut pas être aussi bénéficiaire.", 400);
      const b = await db.query("SELECT COALESCE((balances::jsonb->>$2)::numeric,0)::text AS bal FROM wallets WHERE user_id=$1 FOR UPDATE", [partner.id, info.currency]);
      if (!b.rows.length) throw deny("Portefeuille du partenaire introuvable.", 409);
      partnerBalance = b.rows[0].bal;
      const ok = await db.query("SELECT $1::numeric>=$2::numeric AS ok", [partnerBalance, fmt(total)]);
      if (!ok.rows[0].ok) throw deny(`Solde du partenaire insuffisant : ${fmt(total)} ${info.currency} requis, ${partnerBalance} disponibles.`, 409);
    }
    const summary = lines.map((l) => ({ id_wallet: l.user.id_wallet, full_name: l.user.full_name, amount: fmt(l.cents) }));
    if (preview) {
      await db.query("ROLLBACK");
      return { success: true, preview: true, count: lines.length, total: fmt(total), currency: info.currency, source, partner: partner && { id_wallet: partner.id_wallet, full_name: partner.full_name, balance: partnerBalance }, lines: summary };
    }
    const batchRef = newRef();
    const targets = [];
    if (partner) await addBalance(db, partner.id, info.currency, "-" + fmt(total));
    let n = 0;
    for (const l of lines) {
      n++;
      const amount = fmt(l.cents);
      await addBalance(db, l.user.id, info.currency, amount);
      const reference = `${batchRef}-${n}`;
      const senderId = partner ? partner.id : actor.id;
      const senderWallet = partner ? partner.id_wallet : (await db.query("SELECT id_wallet FROM users WHERE id=$1", [actor.id])).rows[0]?.id_wallet || null;
      await db.query(
        `INSERT INTO transactions (reference_code,type_code,status,amount,currency,fee,description,sender_id,receiver_id,sender_wallet_id,receiver_wallet_id,metadata)
         VALUES ($1,'ADMIN_CREDIT','Completed',$2::numeric,$3,0,$4,$5,$6,$7,$8,$9::jsonb)`,
        [
          reference, amount, info.currency,
          `${KINDS[info.kind]}${company ? " — " + company : ""} : ${info.reason}`.slice(0, 250),
          senderId, l.user.id, senderWallet, l.user.id_wallet,
          JSON.stringify({ admin_credit: true, admin_credit_batch: requestId, admin_id: actor.id, kind: info.kind, reason: info.reason, company: company || null, source, partner_wallet: partner?.id_wallet || null, deposit_reference: info.reference || null, agency: info.agency || null }),
        ],
      );
      const text = messageText(l.user, amount, info.currency, { ...info, company }, reference);
      await db.query("INSERT INTO notifications(user_id,title,description,type,link,is_read) VALUES($1,$2,$3,'general',NULL,FALSE)", [l.user.id, `${info.kind === "salary" ? "Salaire reçu" : "Compte crédité"} : ${amount} ${info.currency}`, text]);
      targets.push({ user: l.user, text });
    }
    if (partner)
      await db.query("INSERT INTO notifications(user_id,title,description,type,link,is_read) VALUES($1,$2,$3,'general',NULL,FALSE)", [partner.id, "Paie groupée effectuée", `${lines.length} bénéficiaires, ${fmt(total)} ${info.currency} débités. Motif : ${info.reason}. Référence ${batchRef}.`]);
    await db.query(
      "INSERT INTO super_agent_interventions(admin_user_id,target_user_id,action_type,detail) VALUES($1,$2,'ADMIN_CREDIT_BATCH',$3)",
      [actor.id, partner ? partner.id : lines[0].user.id, JSON.stringify({ batch: batchRef, request: requestId, count: lines.length, total: fmt(total), currency: info.currency, source, company, reason: info.reason })],
    );
    await db.query("COMMIT");
    out = { success: true, replayed: false, reference: batchRef, count: lines.length, total: fmt(total), currency: info.currency, source, targets };
  } catch (error) {
    await db.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    db.release();
  }
  const channels = await queueChannels(pool, config, actor, out.targets, info.channels);
  delete out.targets;
  return { ...out, channels };
}

export async function creditHistory(pool, page = 0) {
  const { rows } = await pool.query(
    `SELECT t.reference_code,t.amount::text,t.currency,t.description,t.created_at,
            r.id_wallet AS wallet,r.full_name AS name,t.metadata->>'kind' AS kind,t.metadata->>'company' AS company,
            t.metadata->>'deposit_reference' AS deposit_reference,t.metadata->>'agency' AS agency,
            a.full_name AS admin
       FROM transactions t
       LEFT JOIN users r ON r.id=t.receiver_id
       LEFT JOIN users a ON a.id=(t.metadata->>'admin_id')::int
      WHERE t.type_code='ADMIN_CREDIT'
      ORDER BY t.created_at DESC,t.id DESC LIMIT 26 OFFSET $1`,
    [Math.max(0, Number(page) || 0) * 25],
  );
  return { items: rows.slice(0, 25), hasMore: rows.length > 25, page: Number(page) || 0 };
}
