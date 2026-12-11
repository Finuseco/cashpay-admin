import { adminPin, provisionPartner } from "./client-management.js";
import { deny, countryCode } from "./staff-access.js";
import countries from "./countries.json" with { type: "json" };
import provincesByCountry from "./provinces.json" with { type: "json" };
import { requireMessageSchema, queueActionNotice } from "./message-outbox.js";
import { roleArticles, appointmentReference, sendAppointmentEmail } from "./appointment.js";

export const assignableRoles = {
  Client: "Client",
  Agent: "Agent",
  GlobalAgent: "Agent global",
  Manager: "Manager",
  SuperAgent: "Super agent",
  SubSuperAgent: "Sous-super agent",
  Admin: "Administrateur",
  PartnerB2B: "Partenaire B2B",
  AccountManager: "Gestionnaire de compte",
  Seller: "Vendeur",
  Publisher: "Éditeur / publicitaire",
  Guarantor: "Garant (prêts)",
};
const scopedRoles = ["Agent", "GlobalAgent", "Manager", "SuperAgent", "SubSuperAgent", "AccountManager"];
const provincial = ["SubSuperAgent", "GlobalAgent"];
export async function roleCatalog(pool) {
  const result = await pool.query(
    `SELECT t.typtype,e.enumlabel FROM pg_attribute a JOIN pg_type t ON t.oid=a.atttypid LEFT JOIN pg_enum e ON e.enumtypid=t.oid WHERE a.attrelid='users'::regclass AND a.attname='role' AND NOT a.attisdropped ORDER BY e.enumsortorder`,
  );
  const isEnum = result.rows.some((r) => r.typtype === "e"),
    available = new Set(result.rows.map((r) => r.enumlabel));
  return {
    roles: Object.entries(assignableRoles)
      .filter(([code]) => !isEnum || available.has(code))
      .map(([code, label]) => ({ code, label })),
    countries,
    provinces: provincesByCountry,
    scoped_roles: scopedRoles,
    provincial_roles: provincial,
  };
}
export async function assignAccountManager(pool, actor, id, body) {
  if (!["Client", "AccountManager"].includes(body?.role))
    throw deny("Rôle non autorisé.", 400);
  return assignRole(
    pool,
    actor,
    id,
    { ...body, reason: body.reason || "Habilitation depuis CashPay Admin" },
    true,
  );
}
export async function assignRole(pool, actor, id, body, legacy = false, config = null) {
  if (actor.role !== "Admin" || Number(actor.id) === Number(id))
    throw deny("Vous ne pouvez pas modifier votre propre habilitation.");
  if (
    typeof body?.role !== "string" ||
    !Object.hasOwn(assignableRoles, body.role)
  )
    throw deny("Rôle non autorisé.", 400);
  const reason = typeof body.reason === "string" ? body.reason.trim() : "";
  if (reason.length < 10 || reason.length > 500)
    throw deny("Motif de 10 à 500 caractères requis.", 400);
  if (body.province !== undefined && typeof body.province !== "string")
    throw deny("Province invalide.", 400);
  let province =
    typeof body.province === "string" ? body.province.trim() : "";
  if (province.length > 150 || /[\x00-\x1f]/.test(province))
    throw deny("Province invalide.", 400);
  const catalog = await roleCatalog(pool);
  if (!catalog.roles.some((r) => r.code === body.role))
    throw deny(
      "Ce rôle n’existe pas dans l’énumération PostgreSQL installée.",
      409,
    );
  const db = await pool.connect();
  try {
    await db.query("BEGIN READ WRITE");
    await db.query("SET LOCAL lock_timeout='3s'");
    await requireMessageSchema(db);
    const fresh = await adminPin(db, actor, body.admin_pin);
    if (fresh.role !== "Admin") throw deny();
    const target = (
      await db.query(
        "SELECT id,role::text AS role,country,province,status::text AS status,email,id_wallet,first_name,full_name FROM users WHERE id=$1 FOR UPDATE",
        [id],
      )
    ).rows[0];
    if (!target || String(target.status).toLowerCase() !== "active")
      throw deny("Utilisateur actif requis.", 409);
    if (legacy && !["Client", "AccountManager"].includes(target.role))
      throw deny("Utilisez la nomination générale pour ce compte.", 409);
    if (body.expected_role && body.expected_role !== target.role)
      throw deny("Le rôle a changé. Rechargez la fiche.", 409);
    if (
      ["Admin", "AccountManager"].includes(body.role) &&
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(target.email || "")
    )
      throw deny(
        "Renseignez une adresse e-mail valide avant de nommer ce rôle du back-office.",
        400,
      );
    const code = body.countryCode ? countryCode(body.countryCode) : null;
    if (body.countryCode && !code) throw deny("Pays invalide.", 400);
    if (scopedRoles.includes(body.role) && !code)
      throw deny("Pays attribué requis.", 400);
    if (provincial.includes(body.role) && !province)
      throw deny("Province attribuée requise.", 400);
    const country = code
      ? countries.find((c) => c.code === code).name
      : target.country;
    // Pays choisi => province obligatoire et valide pour les rôles à périmètre.
    if (scopedRoles.includes(body.role)) {
      const effective =
        code ||
        countries.find(
          (c) =>
            c.code.toLowerCase() === String(target.country || "").trim().toLowerCase() ||
            c.name.toLowerCase() === String(target.country || "").trim().toLowerCase(),
        )?.code;
      const list = provincesByCountry[effective] || [];
      if (list.length) {
        if (!province)
          throw deny("Choisissez la province : elle est obligatoire quand un pays est attribué.", 400);
        const exact = list.find((p) => p.toLowerCase() === province.toLowerCase());
        if (!exact)
          throw deny("Cette province n’appartient pas au pays choisi. Sélectionnez-la dans la liste.", 400);
        province = exact;
      }
    }
    let end = null;
    if (body.role === "Agent") {
      const days = Number(body.agent_days);
      if (!Number.isInteger(days) || days < 1 || days > 365)
        throw deny(
          "Accès Agent offert : choisissez de 1 à 365 jours. Aucun débit n’est effectué.",
          400,
        );
      end = (
        await db.query(
          `INSERT INTO agent_subscriptions(user_id,status,current_period_end,is_promo_period,auto_renew) VALUES($1,'active',NOW()+($2::integer*INTERVAL '1 day'),FALSE,FALSE)
     ON CONFLICT(user_id) DO UPDATE SET status='active',current_period_end=GREATEST(agent_subscriptions.current_period_end,EXCLUDED.current_period_end),updated_at=NOW() RETURNING current_period_end`,
          [id, days],
        )
      ).rows[0].current_period_end;
    } else if (target.role === "Agent")
      await db.query(
        "UPDATE agent_subscriptions SET status='cancelled',auto_renew=FALSE,updated_at=NOW() WHERE user_id=$1",
        [id],
      );
    if (body.role === "PartnerB2B" && target.role !== "PartnerB2B") {
      const name =
        typeof body.company_name === "string" ? body.company_name.trim() : "";
      if (name.length < 2 || name.length > 150 || /[\x00-\x1f]/.test(name))
        throw deny("Nom de société de 2 à 150 caractères requis.", 400);
      await provisionPartner(db, id, name);
    } else if (target.role === "PartnerB2B" && body.role !== "PartnerB2B") {
      await db.query(
        "UPDATE users SET api_key=NULL,api_secret=NULL,test_api_key=NULL,test_api_secret=NULL WHERE id=$1",
        [id],
      );
      await db.query(
        "UPDATE b2b_partners SET api_key=NULL WHERE owner_user_id=$1",
        [id],
      );
    }
    if (body.role === "GlobalAgent") {
      const taken = await db.query(
        "SELECT id_wallet,full_name FROM users WHERE role::text='GlobalAgent' AND id<>$1 AND LOWER(TRIM(country))=LOWER(TRIM($2)) AND LOWER(TRIM(COALESCE(province,'')))=LOWER(TRIM($3)) AND LOWER(TRIM(status::text))='active' LIMIT 1",
        [id, country || "", province],
      );
      if (taken.rows[0])
        throw deny(
          `Cette province a déjà un agent global actif (${taken.rows[0].id_wallet}). Retirez-lui d’abord ce rôle : un seul agent global par province.`,
          409,
        );
    }
    await db.query("SAVEPOINT role_update");
    try {
      await db.query("UPDATE users SET role=$2 WHERE id=$1", [id, body.role]);
      await db.query("ROLLBACK TO SAVEPOINT role_update");
    } catch (error) {
      if (error.code === "23514" || error.code === "22P02")
        throw deny(
          "La base de données n’accepte pas encore ce rôle (contrainte users_role_check). Ajoutez « " +
            body.role +
            " » à la contrainte puis réessayez.",
          409,
        );
      throw error;
    }
    await db.query(
      "UPDATE users SET role=$2,country=$3,province=$4 WHERE id=$1",
      [
        id,
        body.role,
        country,
        scopedRoles.includes(body.role) ? province || null : target.province,
      ],
    );
    // Agent global : habilitation automatique au traitement des demandes Western Union /
    // MoneyGram / Ria de SA province (table inter_agent_memberships de Cashpay Web).
    let membershipWarning = null;
    if (body.role === "GlobalAgent" || target.role === "GlobalAgent") {
      await db.query("SAVEPOINT inter_membership");
      try {
        if (body.role === "GlobalAgent")
          await db.query(
            `INSERT INTO inter_agent_memberships(user_id,agency_name,country,kind,appointed_by,active,province)
             VALUES($1,$2,$3,'agent',$4,TRUE,$5)
             ON CONFLICT(user_id) DO UPDATE SET agency_name=EXCLUDED.agency_name,country=EXCLUDED.country,kind='agent',province=EXCLUDED.province,active=TRUE,updated_at=NOW()`,
            [id, `Agent global ${country}${province ? " / " + province : ""}`.slice(0, 160), country, actor.id, province],
          );
        else
          await db.query(
            "UPDATE inter_agent_memberships SET active=FALSE,updated_at=NOW() WHERE user_id=$1",
            [id],
          );
        await db.query("RELEASE SAVEPOINT inter_membership");
      } catch (error) {
        await db.query("ROLLBACK TO SAVEPOINT inter_membership");
        membershipWarning = "Habilitation Western Union/MoneyGram non enregistrée : " + String(error.message || error).slice(0, 120);
      }
    }
    const after = {
      role: body.role,
      country,
      province: scopedRoles.includes(body.role)
        ? province || null
        : target.province,
      agent_period_end: end,
    };
    const intervention = await db.query(
      "INSERT INTO super_agent_interventions(admin_user_id,target_user_id,action_type,detail) VALUES($1,$2,$3,$4) RETURNING id",
      [
        actor.id,
        id,
        "ROLE_ASSIGNMENT",
        JSON.stringify({
          before: {
            role: target.role,
            country: target.country,
            province: target.province,
          },
          after,
          reason,
        }),
      ],
    );
    const notificationId = await queueActionNotice(db, {
      actorId: actor.id,
      targetId: id,
      subject: "Votre habilitation CashPay a été mise à jour",
      message: `Votre compte ${target.id_wallet} a été nommé « ${assignableRoles[body.role]} »${country ? " — " + country : ""}${province ? " / " + province : ""}.${end ? " Accès Agent valable jusqu’au " + new Date(end).toISOString() + ", sans débit pour cette nomination." : ""}`,
      action: "ROLE_ASSIGNMENT",
    });
    await db.query("COMMIT");
    // Certificat + article de nomination par e-mail (après validation, sans bloquer la nomination).
    let appointmentEmail = { sent: false, error: "no_email" };
    if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(target.email || "") && body.role !== "Client") {
      appointmentEmail = await sendAppointmentEmail(config, target.email.trim(), {
        reference: appointmentReference(intervention.rows[0]?.id ?? 0, target.id_wallet),
        date: new Date().toISOString().slice(0, 10),
        fullName: target.full_name || target.id_wallet,
        firstName: target.first_name,
        idWallet: target.id_wallet,
        country: after.country,
        province: after.province,
        previousRole: assignableRoles[target.role] || target.role,
        agentUntil: end ? new Date(end).toISOString().slice(0, 10) : null,
        article: roleArticles[body.role] || roleArticles.Client,
      });
    }
    return {
      success: true,
      role: body.role,
      notification_id: notificationId,
      agent_period_end: end,
      appointment_email_sent: appointmentEmail.sent,
      appointment_email_error: appointmentEmail.error,
      membership_warning: membershipWarning,
    };
  } catch (error) {
    await db.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    db.release();
  }
}
