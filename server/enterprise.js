import countries from "./countries.json" with { type: "json" };
import registrationCountries from "./registration-countries.json" with { type: "json" };
import { adminPin } from "./client-management.js";
import { assertClientScope, deny } from "./staff-access.js";
import { smtpTransport, smtpKey, escape } from "./mailer.js";
import { queueActionNotice } from "./message-outbox.js";
const money = (value) => {
  const s = String(value);
  if (!/^\d+(?:\.\d{1,2})?$/.test(s)) throw deny("Montant fixe invalide.", 400);
  const [w, f = ""] = s.split(".");
  const total = BigInt(w) * 100n + BigInt(f.padEnd(2, "0"));
  if (total > 100000000000000n) throw deny("Montant hors limite.", 400);
  return total;
};
const parse = (row) =>
  typeof row.detail === "string" ? JSON.parse(row.detail) : row.detail;
async function tariff(db, user, currency) {
  const normalize = (v) =>
    String(v || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .trim()
      .toLowerCase();
  const country =
    [...countries, ...registrationCountries].find(
      (c) =>
        normalize(c.code) === normalize(user.country) ||
        normalize(c.name) === normalize(user.country),
    )?.code || "GBL";
  const { rows } = await db.query(
    "SELECT fee_tiers FROM fee_structures WHERE transaction_type='ENTERPRISE_MONTHLY' AND currency=$1 AND country_code=ANY($2::text[]) AND is_active=TRUE ORDER BY CASE WHEN country_code=$3 THEN 0 ELSE 1 END",
    [currency, [country, "GBL"], country],
  );
  if (!rows.length)
    throw deny(
      "Ajoutez le forfait ENTERPRISE_MONTHLY dans la gestion des frais pour ce pays et cette devise.",
      409,
    );
  const tiers =
    typeof rows[0].fee_tiers === "string"
      ? JSON.parse(rows[0].fee_tiers)
      : rows[0].fee_tiers;
  if (
    !Array.isArray(tiers) ||
    tiers.length !== 1 ||
    Number(tiers[0].min) !== 0 ||
    Number(tiers[0].max) !== 0
  )
    throw deny("Forfait fixe attendu, palier minimum 0 et maximum 0.", 409);
  const n = money(tiers[0].fee);
  if (n <= 0n) throw deny("Forfait mensuel positif requis.", 409);
  return `${n / 100n}.${String(n % 100n).padStart(2, "0")}`;
}
export async function enterpriseQuote(pool, actor, id, currency) {
  if (!/^[A-Z]{3}$/.test(currency)) throw deny("Devise invalide.", 400);
  const db = await pool.connect();
  try {
    await assertClientScope(db, actor, id);
    const user = (
      await db.query(
        "SELECT id,full_name,country,account_type FROM users WHERE id=$1",
        [id],
      )
    ).rows[0];
    const row = (
      await db.query(
        "SELECT detail FROM super_agent_interventions WHERE target_user_id=$1 AND action_type='ENTERPRISE_CONFIG' ORDER BY id DESC LIMIT 1",
        [id],
      )
    ).rows[0];
    return {
      success: true,
      companyId: id,
      companyName: user.full_name,
      monthlyCurrency: currency,
      monthlyAmount: await tariff(db, user, currency),
      active: row ? parse(row).active : false,
    };
  } finally {
    db.release();
  }
}
export async function activateEnterprise(
  pool,
  actor,
  id,
  body,
  sendNotice = async () => {},
) {
  if (
    (body.active !== undefined && typeof body.active !== "boolean") ||
    typeof body.companyName !== "string" ||
    body.companyName.trim().length < 2 ||
    body.companyName.length > 160 ||
    !/^[A-Z]{3}$/.test(body.monthlyCurrency)
  )
    throw deny("Nom et devise du forfait requis.", 400);
  const db = await pool.connect();
  try {
    await db.query("BEGIN");
    const fresh = await adminPin(db, actor, body.pin);
    if (fresh.role !== "Admin") throw deny("Administrateur requis.");
    await assertClientScope(db, fresh, id);
    await db.query("SELECT pg_advisory_xact_lock(437021,$1)", [id]);
    const user = (
      await db.query(
        "SELECT id,full_name,first_name,email,role,country,status FROM users WHERE id=$1 FOR UPDATE",
        [id],
      )
    ).rows[0];
    if (
      !user ||
      !["Client", "PartnerB2B"].includes(user.role) ||
      String(user.status).toLowerCase() !== "active"
    )
      throw deny("Compte client actif requis.", 409);
    const amount = await tariff(db, user, body.monthlyCurrency);
    if (money(amount) !== money(body.acceptedMonthlyAmount))
      throw deny(
        "Le forfait a changé. Consultez et confirmez de nouveau.",
        409,
      );
    const row = (
        await db.query(
          "SELECT detail FROM super_agent_interventions WHERE target_user_id=$1 AND action_type='ENTERPRISE_CONFIG' ORDER BY id DESC LIMIT 1",
          [id],
        )
      ).rows[0],
      old = row ? parse(row) : null;
    if (old && old.monthlyCurrency !== body.monthlyCurrency)
      throw deny("La devise du forfait est déjà définie.", 409);
    let managerId = id;
    if (body.managerWallet) {
      if (
        typeof body.managerWallet !== "string" ||
        body.managerWallet.length > 40
      )
        throw deny("Wallet du gérant invalide.", 400);
      const manager = (
        await db.query(
          "SELECT id FROM users WHERE id_wallet=$1 AND LOWER(status::text)='active'",
          [body.managerWallet],
        )
      ).rows[0];
      if (!manager) throw deny("Wallet du gérant introuvable.", 400);
      managerId = Number(manager.id);
    }
    const date = (
      await db.query("SELECT to_char(CURRENT_DATE,'YYYY-MM') AS month")
    ).rows[0].month;
    const config = {
      key: "config",
      active: body.active !== false,
      managerId,
      monthlyCurrency: body.monthlyCurrency,
      billingFrom: old?.billingFrom || date,
      companyName: body.companyName.trim(),
      activationMonthlyAmount: amount,
    };
    await db.query(
      "UPDATE users SET account_type='business',full_name=$2 WHERE id=$1",
      [id, config.companyName],
    );
    await db.query(
      "INSERT INTO super_agent_interventions(admin_user_id,target_user_id,action_type,detail) VALUES($1,$2,'ENTERPRISE_CONFIG',$3)",
      [actor.id, id, JSON.stringify(config)],
    );
    const message = `Le mode entreprise de ${config.companyName} a été ${config.active ? "activé" : "suspendu"}. Forfait mensuel : ${amount} ${config.monthlyCurrency}.`;
    const schema = (
      await db.query(
        "SELECT to_regclass('admin_communications') AS campaigns,to_regclass('admin_message_deliveries') AS deliveries",
      )
    ).rows[0];
    const queued = !!schema?.campaigns && !!schema?.deliveries;
    if (queued)
      await queueActionNotice(db, {
        actorId: actor.id,
        targetId: id,
        subject: "Compte entreprise CashPay",
        message,
        action: "ENTERPRISE_CONFIG",
      });
    else
      await db.query(
        "INSERT INTO notifications(user_id,title,description,type,link,is_read) VALUES($1,'Compte entreprise CashPay',$2,'general','/enterprise',FALSE)",
        [id, message],
      );
    await db.query("COMMIT");
    if (!queued)
      void sendNotice(user, "Compte entreprise CashPay", message).catch(() =>
        console.error("[enterprise] Envoi email non confirmé."),
      );
    return { success: true };
  } catch (error) {
    await db.query("ROLLBACK");
    throw error;
  } finally {
    db.release();
  }
}

export async function enterpriseFeeWaived(db, id) {
  const user = (
    await db.query(
      "SELECT id,account_type,status,country FROM users WHERE id=$1",
      [id],
    )
  ).rows[0];
  if (
    user?.account_type !== "business" ||
    String(user.status).toLowerCase() !== "active"
  )
    return false;
  const { rows } = await db.query(
    "SELECT action_type,detail FROM super_agent_interventions WHERE target_user_id=$1 AND action_type=ANY($2::text[]) ORDER BY id",
    [id, ["ENTERPRISE_CONFIG", "ENTERPRISE_BILL"]],
  );
  let config = null;
  const bills = {};
  for (const row of rows) {
    const data = parse(row);
    if (row.action_type === "ENTERPRISE_CONFIG") config = data;
    else bills[data.key] = data;
  }
  if (!config?.active) return false;
  if (
    !/^\d{4}-(0[1-9]|1[0-2])$/.test(config.billingFrom) ||
    !/^[A-Z]{3}$/.test(config.monthlyCurrency)
  )
    throw deny("Configuration entreprise invalide.", 409);
  await tariff(db, user, config.monthlyCurrency);
  const through = (
    await db.query(
      "SELECT to_char(CASE WHEN CURRENT_TIMESTAMP >= date_trunc('month',CURRENT_TIMESTAMP)+INTERVAL '1 month'-INTERVAL '1 minute' THEN CURRENT_DATE ELSE (date_trunc('month',CURRENT_DATE)-INTERVAL '1 day')::date END,'YYYY-MM') AS due_through",
    )
  ).rows[0].due_through;
  let [year, month] = config.billingFrom.split("-").map(Number),
    count = 0;
  while (`${year}-${String(month).padStart(2, "0")}` <= through) {
    if (++count > 600) throw deny("Historique du forfait à vérifier.", 409);
    const key = `${year}-${String(month).padStart(2, "0")}`;
    if (bills[key]?.status !== "paid")
      throw deny(
        "Forfait entreprise impayé : régularisez avant cette opération.",
        409,
      );
    if (++month > 12) {
      month = 1;
      year++;
    }
  }
  return true;
}

export function createEnterpriseMailer(config) {
  let transport, tkey;
  return async (user, subject, message) => {
    if (!user.email) return;
    if (!transport || tkey !== smtpKey(config)) { transport = smtpTransport(config); tkey = smtpKey(config); }
    await transport.sendMail({
      from: config.smtp.user,
      to: user.email,
      subject,
      text: `Bonjour ${user.first_name || user.full_name},\n\n${message}\n\nCashPay All`,
      html: `<h1>CashPay All</h1><p>Bonjour ${escape(user.first_name || user.full_name)},</p><p>${escape(message)}</p>`,
    });
  };
}
