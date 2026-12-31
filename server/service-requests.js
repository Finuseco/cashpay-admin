import jwt from "jsonwebtoken";
import { deny } from "./staff-access.js";
/** Only fixed, existing service endpoints are relayed. No browser-supplied URL or identity. */
export async function serviceRequest(
  config,
  actor,
  kind,
  query = {},
  body,
  fetchImpl = fetch,
) {
  if (actor.role !== "Admin") throw deny();
  if (!["tv", "claims", "loans", "intl", "events"].includes(kind)) throw deny("Service invalide.", 400);
  if (!config.services?.secret)
    throw deny(
      "Configurer JWT_SECRET du backend CashPay Web pour le traitement des services.",
      503,
    );
  const base = new URL(config.services.origin);
  if (
    base.username ||
    base.password ||
    base.search ||
    base.hash ||
    base.pathname !== "/" ||
    !(
      base.protocol === "https:" ||
      (base.protocol === "http:" &&
        ["127.0.0.1", "localhost", "[::1]"].includes(base.hostname))
    )
  )
    throw deny(
      "CASH_PAY_APP_URL doit être une origine HTTPS ou loopback privée.",
      503,
    );
  const target = new URL(
    "/api/v1/admin/" +
      (kind === "tv"
        ? "tv-subscriptions"
        : kind === "loans"
          ? "loans"
          : kind === "intl"
            ? "intl-sends"
            : kind === "events"
              ? "event-organizers"
              : "international-claims"),
    base,
  );
  if (body === undefined) {
    const page = Number(query.page || 0);
    if (!Number.isInteger(page) || page < 0 || page > 10000)
      throw deny("Page invalide.", 400);
    target.searchParams.set("page", String(page));
    if (kind === "tv" || kind === "loans" || kind === "intl" || kind === "events")
      target.searchParams.set("status", String(query.status || "pending"));
  }
  const token = jwt.sign(
    { id: Number(actor.id), id_wallet: actor.id_wallet, role: "Admin" },
    config.services.secret,
    { algorithm: "HS256", expiresIn: 60 },
  );
  let response;
  try {
    response = await fetchImpl(target, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        Authorization: "Bearer " + token,
        Accept: "application/json",
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(kind === "events" ? { id: body.id, action: body.action, reason: body.providerReference } : body),
      redirect: "error",
      signal: AbortSignal.timeout(25000),
    });
  } catch {
    throw deny(
      "Backend CashPay indisponible. Avant de réessayer une validation, actualisez son statut.",
      503,
    );
  }
  let result;
  try {
    result = await response.json();
  } catch {
    throw deny(
      "Réponse CashPay invalide. Vérifiez le déploiement des routes de services.",
      503,
    );
  }
  if (!response.ok || result.success !== true)
    throw deny(
      result.error || "Traitement CashPay refusé.",
      response.status === 401
        ? 503
        : response.status >= 400
          ? response.status
          : 400,
    );
  return result;
}

/** Relais des bannières mobiles (liste / création / modification / activation / suppression). */
export async function bannerRequest(config, actor, body, fetchImpl = fetch) {
  if (actor.role !== "Admin") throw deny();
  if (!config.services?.secret)
    throw deny("Configurer JWT_SECRET du backend CashPay Web.", 503);
  const target = new URL("/api/v1/admin/banners", config.services.origin);
  const token = jwt.sign(
    { id: Number(actor.id), id_wallet: actor.id_wallet, role: "Admin" },
    config.services.secret,
    { algorithm: "HS256", expiresIn: 60 },
  );
  let response;
  try {
    response = await fetchImpl(target, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        Authorization: "Bearer " + token,
        Accept: "application/json",
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(kind === "events" ? { id: body.id, action: body.action, reason: body.providerReference } : body),
      redirect: "error",
      signal: AbortSignal.timeout(30000),
    });
  } catch {
    throw deny("Backend CashPay indisponible.", 503);
  }
  let result;
  try {
    result = await response.json();
  } catch {
    throw deny("Réponse CashPay invalide : déployer la route /api/v1/admin/banners et la migration app_banners.", 503);
  }
  if (!response.ok || result.success !== true)
    throw deny(result.error || "Opération refusée.", response.status >= 400 && response.status !== 401 ? response.status : 400);
  return result;
}

/** Téléversement d'une vidéo de bannière (binaire) vers le backend CashPay Web. */
export async function bannerVideoUpload(config, actor, buffer, mime, fetchImpl = fetch) {
  if (actor.role !== "Admin") throw deny();
  if (!config.services?.secret) throw deny("Configurer JWT_SECRET du backend CashPay Web.", 503);
  if (!["video/mp4", "video/webm"].includes(mime)) throw deny("Vidéo invalide (MP4 ou WebM).", 400);
  if (!buffer?.length) throw deny("Fichier vide.", 400);
  const token = jwt.sign(
    { id: Number(actor.id), id_wallet: actor.id_wallet, role: "Admin" },
    config.services.secret,
    { algorithm: "HS256", expiresIn: 60 },
  );
  let response;
  try {
    response = await fetchImpl(new URL("/api/v1/admin/banners/media", config.services.origin), {
      method: "POST",
      headers: { Authorization: "Bearer " + token, "Content-Type": mime },
      body: buffer,
      redirect: "error",
      signal: AbortSignal.timeout(120000),
    });
  } catch {
    throw deny("Backend CashPay indisponible.", 503);
  }
  let result;
  try { result = await response.json(); } catch { throw deny("Réponse CashPay invalide : déployer la route des bannières.", 503); }
  if (!response.ok || result.success !== true) throw deny(result.error || "Téléversement refusé.", 400);
  return result;
}

/** Relais des promotions de frais (liste / création / modification / activation / suppression). */
export async function feePromotionRequest(config, actor, body, fetchImpl = fetch) {
  if (actor.role !== "Admin") throw deny();
  if (!config.services?.secret) throw deny("Configurer JWT_SECRET du backend CashPay Web.", 503);
  const token = jwt.sign(
    { id: Number(actor.id), id_wallet: actor.id_wallet, role: "Admin" },
    config.services.secret,
    { algorithm: "HS256", expiresIn: 60 },
  );
  let response;
  try {
    response = await fetchImpl(new URL("/api/v1/admin/fee-promotions", config.services.origin), {
      method: body === undefined ? "GET" : "POST",
      headers: {
        Authorization: "Bearer " + token,
        Accept: "application/json",
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(kind === "events" ? { id: body.id, action: body.action, reason: body.providerReference } : body),
      redirect: "error",
      signal: AbortSignal.timeout(20000),
    });
  } catch {
    throw deny("Backend CashPay indisponible.", 503);
  }
  let result;
  try {
    result = await response.json();
  } catch {
    throw deny("Réponse CashPay invalide : déployer la route des promotions et la migration fee_promotions.", 503);
  }
  if (!response.ok || result.success !== true)
    throw deny(result.error || "Opération refusée.", response.status >= 400 && response.status !== 401 ? response.status : 400);
  return result;
}

/** Relais : l'Admin attribue une carte à un utilisateur (frais débités du portefeuille de l'utilisateur côté CashPay). */
export async function cardIssueRequest(config, actor, body) {
  if (actor.role !== "Admin") throw deny();
  if (!config.services?.secret) throw deny("Configurer JWT_SECRET du backend CashPay Web.", 503);
  const token = jwt.sign(
    { id: Number(actor.id), id_wallet: actor.id_wallet, role: "Admin" },
    config.services.secret,
    { algorithm: "HS256", expiresIn: 60 },
  );
  let response;
  try {
    response = await fetch(new URL("/api/v1/admin/cards/issue", config.services.origin), {
      method: "POST",
      headers: { Authorization: "Bearer " + token, Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify({
        identifier: String(body?.identifier || ""),
        brand: String(body?.brand || ""),
        currency: String(body?.currency || ""),
      }),
      redirect: "error",
      signal: AbortSignal.timeout(60000),
    });
  } catch {
    throw deny("Backend CashPay indisponible.", 503);
  }
  let result;
  try { result = await response.json(); } catch { throw deny("Réponse CashPay invalide.", 503); }
  if (!response.ok || result.success !== true)
    throw deny(result.error || "Carte non attribuée.", response.status >= 400 && response.status !== 401 ? response.status : 400);
  return result;
}

function adminToken(config, actor) {
  if (!config.services?.secret) throw deny("Configurer JWT_SECRET du backend CashPay Web.", 503);
  return jwt.sign(
    { id: Number(actor.id), id_wallet: actor.id_wallet, role: "Admin" },
    config.services.secret,
    { algorithm: "HS256", expiresIn: 60 },
  );
}

/** Relais « Clés et API » : GET liste (secrets masqués), PUT enregistre, DELETE retire. Réservé à l'Admin. */
export async function settingsRequest(config, actor, method = "GET", body, apiPath = "/api/v1/admin/settings") {
  if (actor.role !== "Admin") throw deny();
  let response;
  try {
    response = await fetch(new URL(apiPath, config.services.origin), {
      method,
      headers: {
        Authorization: "Bearer " + adminToken(config, actor),
        Accept: "application/json",
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      redirect: "error",
      signal: AbortSignal.timeout(20000),
    });
  } catch (e) {
    if (e?.status) throw e;
    throw deny("Backend CashPay indisponible.", 503);
  }
  let result;
  try { result = await response.json(); } catch { throw deny("Réponse CashPay invalide.", 503); }
  if (!response.ok || result.success !== true)
    throw deny(result.error || "Opération impossible.", response.status >= 400 && response.status !== 401 ? response.status : 400);
  return result;
}

/** Récupère les clés de messagerie (e-mail, WhatsApp, SMS) enregistrées dans l'espace admin et les applique à l'application admin. */
export async function refreshMessagingSecrets(config, actor) {
  const r = await fetch(new URL("/api/v1/admin/settings/export", config.services.origin), {
    headers: { Authorization: "Bearer " + adminToken(config, actor), Accept: "application/json" },
    redirect: "error",
    signal: AbortSignal.timeout(15000),
  });
  const data = await r.json();
  if (!r.ok || !data.success) return false;
  const v = data.values || {};
  const pick = (k, fallback) => (v[k] !== undefined && v[k] !== "" ? v[k] : fallback);
  config.smtp.host = pick("SMTP_HOST", config.smtp.host);
  config.smtp.user = pick("SMTP_USER", config.smtp.user);
  config.smtp.password = pick("SMTP_PASSWORD", config.smtp.password);
  if (v.SMTP_PORT && Number.isInteger(Number(v.SMTP_PORT))) config.smtp.port = Number(v.SMTP_PORT);
  config.sms.url = pick("DREAM_DIGITAL_API_URL", config.sms.url);
  config.sms.id = pick("DREAM_DIGITAL_API_ID", config.sms.id);
  config.sms.password = pick("DREAM_DIGITAL_API_PASSWORD", config.sms.password);
  config.sms.sender = pick("DREAM_DIGITAL_SENDER_ID", config.sms.sender);
  config.whatsapp.phoneId = pick("WHATSAPP_PHONE_NUMBER_ID", config.whatsapp.phoneId);
  config.whatsapp.token = pick("WHATSAPP_ACCESS_TOKEN", config.whatsapp.token);
  return true;
}
