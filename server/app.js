import {
  enterpriseQuote,
  activateEnterprise,
  createEnterpriseMailer,
} from "./enterprise.js";
import { cardIssueRequest, settingsRequest, refreshMessagingSecrets, serviceRequest, bannerRequest, bannerVideoUpload, feePromotionRequest } from "./service-requests.js";
import { updateStaffProfile } from "./staff-profile.js";
import {
  pricingCatalog,
  listFees,
  listRates,
  savePricing,
  previewFee,
  pricingHistory,
} from "./pricing.js";
import { assertClientScope, deny } from "./staff-access.js";
import {
  assignAccountManager,
  assignRole,
  roleCatalog,
} from "./staff-roles.js";
import { createCommunications } from "./communications.js";
import { quoteCard, orderAssistedCard } from "./assisted-cards.js";
import { creditConfig, creditUser, bulkCredit, creditHistory } from "./credits.js";
import {
  adminPin,
  managedClient,
  updateClient,
  upgradePartner,
} from "./client-management.js";
import { operations, orderDetails } from "./operations.js";
import { registrationCertificate } from "./certificate.js";
import { createMediaStore } from "./registration-media.js";
import { createWelcomeSender, createCardOrderSender } from "./welcome.js";
import { createUser, registrationCountries } from "./create-user.js";
import express from "express";
import helmet from "helmet";
import cookieParser from "cookie-parser";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  cookieName,
  sessionOptions,
  readSession,
  issueSession,
  findStaff,
  loginLimiter,
} from "./auth.js";
import {
  dashboard,
  findUsers,
  userProfile,
  activity,
  validateCountry,
  pageNumber,
  userId,
  avatarUrl,
} from "./data.js";
import { SessionStore } from "./session-store.js";
import { createLoginFlow, challengeCookie } from "./login-flow.js";
import { createOtpMailer } from "./mailer.js";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export function createApp({
  pool,
  config,
  sessions = new SessionStore({ secret: config.secret }),
  sendOtp = createOtpMailer(config),
  clock,
  sendWelcome = createWelcomeSender(config),
  sendCardReceipt = createCardOrderSender(config),
  sendCommunication,
}) {
  const media = createMediaStore(config);
  const flow = createLoginFlow({ pool, config, sendOtp, clock });
  const app = express();
  const communications = createCommunications({
    pool,
    config,
    dispatch: sendCommunication,
  });
  app.locals.communications = communications;
  app.disable("x-powered-by");
  app.set("trust proxy", "loopback");
  // Identifie sans ambiguïté ce service : permet de vérifier que le sous-domaine admin
  // atteint bien cette application et non une autre (site principal, candidatures…).
  app.use((_req, res, next) => {
    res.set("X-Cashpay-Service", "admin");
    next();
  });
  // En production, tout hôte différent de l'origine publique configurée est renvoyé vers
  // l'origine admin (GET/HEAD) ou refusé (autres méthodes). Les hôtes loopback restent
  // acceptés pour /healthz et pour un proxy qui ne transmet pas l'en-tête Host.
  const canonicalHost = new URL(config.origin).host.toLowerCase();
  const loopbackHost = /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i;
  app.use((req, res, next) => {
    const host = String(req.headers.host || "").toLowerCase();
    if (!config.production || host === canonicalHost || loopbackHost.test(host))
      return next();
    if (["GET", "HEAD"].includes(req.method))
      return res.redirect(308, config.origin + req.originalUrl);
    res.status(421).json({ error: "Hôte non autorisé pour l’administration." });
  });
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'"],
          imgSrc: ["'self'", "data:", "https:"],
          fontSrc: ["'self'", "data:"],
          connectSrc: ["'self'"],
          objectSrc: ["'none'"],
          baseUri: ["'self'"],
          formAction: ["'self'"],
          frameAncestors: ["'none'"],
        },
      },
      crossOriginEmbedderPolicy: false,
      hsts: config.production ? undefined : false,
    }),
  );
  app.use("/api/registration/media", express.json({ limit: "8mb" }));
  app.use("/api/communications", express.json({ limit: "128kb" }));
  app.use("/api/banners/video", express.raw({ type: ["video/mp4", "video/webm"], limit: "31mb" }));
  app.use("/api/banners", express.json({ limit: "6mb" }));
  app.use("/api/tv-programs", express.json({ limit: "6mb" }));
  app.use("/api/settings", express.json({ limit: "64kb" }));
  app.use("/api/staff-scopes", express.json({ limit: "16kb" }));
  app.use("/api/fee-promotions", express.json({ limit: "32kb" }));
  app.use("/api/credits", express.json({ limit: "96kb" }));
  app.use(
    "/api/communication-assets",
    express.raw({
      type: [
        "image/jpeg",
        "image/png",
        "image/webp",
        "application/octet-stream",
      ],
      limit: "6mb",
    }),
  );
  app.use(express.json({ limit: "16kb" }));
  app.use(cookieParser());
  // Serve only the template asset directory and the explicit application scripts.
  // The repository, dist sample pages, .env and the pre-existing .ssh directory are never public roots.
  app.use(
    "/assets",
    express.static(path.join(root, "src/assets"), {
      dotfiles: "deny",
      index: false,
      redirect: false,
      maxAge: "1d",
    }),
  );
  app.get("/app.js", (_req, res) =>
    res.sendFile(path.join(root, "public/app.js")),
  );
  app.get("/credits.js", (_req, res) =>
    res.sendFile(path.join(root, "public/credits.js")),
  );
  app.get("/fee-promotions.js", (_req, res) =>
    res.sendFile(path.join(root, "public/fee-promotions.js")),
  );
  app.get("/country-staff.js", (_req, res) =>
    res.sendFile(path.join(root, "public/country-staff.js")),
  );
  for (const method of ["get", "put", "delete"]) {
    app[method](
      "/api/staff-scopes",
      ...(method === "get" ? [] : [originGuard]),
      requireStaff,
      requireAdmin,
      ...(method === "get" ? [] : [csrfGuard]),
      async (req, res, next) => {
        try {
          res.json(await settingsRequest(config, req.admin, method.toUpperCase(), method === "get" ? undefined : req.body || {}, "/api/v1/admin/staff-scopes"));
        } catch (e) {
          next(e);
        }
      },
    );
  }
  app.get("/api-keys.js", (_req, res) =>
    res.sendFile(path.join(root, "public/api-keys.js")),
  );
  for (const method of ["get", "put", "delete"]) {
    app[method](
      "/api/settings",
      ...(method === "get" ? [] : [originGuard]),
      requireStaff,
      requireAdmin,
      ...(method === "get" ? [] : [csrfGuard]),
      async (req, res, next) => {
        try {
          const out = await settingsRequest(config, req.admin, method.toUpperCase(), method === "get" ? undefined : req.body || {});
          if (method !== "get") await refreshMessagingSecrets(config, req.admin).catch(() => {});
          res.json(out);
        } catch (e) {
          next(e);
        }
      },
    );
  }
  app.get("/card-assign.js", (_req, res) =>
    res.sendFile(path.join(root, "public/card-assign.js")),
  );
  app.get("/banners.js", (_req, res) =>
    res.sendFile(path.join(root, "public/banners.js")),
  );
  app.get("/button-icons.js", (_req, res) =>
    res.sendFile(path.join(root, "public/button-icons.js")),
  );
  app.get("/service-requests.js", (_req, res) =>
    res.sendFile(path.join(root, "public/service-requests.js")),
  );
  app.get("/profile.js", (_req, res) =>
    res.sendFile(path.join(root, "public/profile.js")),
  );
  app.get("/login.js", (_req, res) =>
    res.sendFile(path.join(root, "public/login.js")),
  );
  app.get("/admin.css", (_req, res) =>
    res.sendFile(path.join(root, "public/admin.css")),
  );
  app.get("/registration.js", (_req, res) =>
    res.sendFile(path.join(root, "public/registration.js")),
  );
  app.get("/communications.js", (_req, res) =>
    res.sendFile(path.join(root, "public/communications.js")),
  );
  app.get("/pricing.js", (_req, res) =>
    res.sendFile(path.join(root, "public/pricing.js")),
  );
  app.get("/staff.js", (_req, res) =>
    res.sendFile(path.join(root, "public/staff.js")),
  );
  app.get("/management.js", (_req, res) =>
    res.sendFile(path.join(root, "public/management.js")),
  );
  app.get("/certificate.css", (_req, res) =>
    res.sendFile(path.join(root, "public/certificate.css")),
  );
  app.get("/certificate.js", (_req, res) =>
    res.sendFile(path.join(root, "public/certificate.js")),
  );
  app.get("/healthz", (_req, res) =>
    res.json({ status: "ok", service: "cashpay-admin" }),
  );
  app.use("/api", (_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  function originGuard(req, res, next) {
    if (req.get("origin") !== config.origin)
      return res.status(403).json({ error: "Origine non autorisée." });
    next();
  }
  async function requireStaff(req, res, next) {
    try {
      const session = readSession(req, config, sessions);
      const user = session ? await findStaff(pool, session.sub) : null;
      if (!user) {
        if (session) await sessions.revoke(session.jti);
        return res
          .status(401)
          .json({ error: "Session professionnelle requise." });
      }
      if (
        !(await sessions.touch(
          session.jti,
          (config.sessionIdleMinutes || 60) * 60000,
        ))
      )
        return res.status(401).json({ error: "Session expirée." });
      req.admin = user;
      req.adminSession = session;
      next();
    } catch (error) {
      next(error);
    }
  }
  function requireAdmin(req, res, next) {
    if (req.admin.role !== "Admin")
      return res.status(403).json({ error: "Fonction réservée à l’Admin." });
    next();
  }
  async function protectMedia(req, file) {
    if (req.admin.role === "Admin") return;
    const suffix = "%" + file.id + "%";
    const { rows } = await pool.query(
      "SELECT DISTINCT u.id FROM users u LEFT JOIN user_documents d ON d.user_id=u.id WHERE u.profile_photo LIKE $1 OR u.signature_image LIKE $1 OR d.id_front_image LIKE $1 OR d.id_back_image LIKE $1",
      [suffix],
    );
    if (!rows.length && file.ownerId === Number(req.admin.id)) return;
    for (const target of rows) {
      try {
        await assertClientScope(pool, req.admin, target.id);
        return;
      } catch {}
    }
    throw deny("Document non accessible.");
  }
  function csrfGuard(req, res, next) {
    if (req.get("x-csrf-token") !== req.adminSession.csrf)
      return res
        .status(403)
        .json({ error: "Rechargez la session avant de continuer." });
    next();
  }
  // The legacy password endpoint cannot establish an admin session.
  app.post("/api/login", originGuard, (_req, res) =>
    res.status(410).json({
      error: "Actualisez la page : connexion par e-mail, OTP puis PIN.",
    }),
  );
  app.post(
    "/api/auth/email",
    originGuard,
    loginLimiter(),
    async (req, res, next) => {
      try {
        const result = await flow.start(req);
        res.cookie(challengeCookie, result.token, flow.cookieOptions());
        res.json(result.data);
      } catch (error) {
        if (error.retryAfter) res.set("Retry-After", String(error.retryAfter));
        next(error);
      }
    },
  );
  const verificationWindows = new Map();
  function verificationLimit(req, res, next) {
    const now = Date.now();
    for (const [key, value] of verificationWindows)
      if (value.until < now) verificationWindows.delete(key);
    if (verificationWindows.size > 50000)
      return res.status(429).json({ error: "Trop de connexions." });
    const key = req.admin ? "staff:" + req.admin.id : "ip:" + req.ip;
    const state = verificationWindows.get(key) || {
      count: 0,
      until: now + 15 * 60000,
    };
    state.count++;
    verificationWindows.set(key, state);
    if (state.count > (req.admin ? 240 : 60)) {
      res.set("Retry-After", String(Math.ceil((state.until - now) / 1000)));
      return res
        .status(429)
        .json({ error: "Trop de vérifications. Réessayez plus tard." });
    }
    next();
  }
  app.post(
    "/api/auth/otp",
    originGuard,
    verificationLimit,
    async (req, res, next) => {
      try {
        res.json(await flow.verifyOtp(req));
      } catch (error) {
        if (error.retryAfter) res.set("Retry-After", String(error.retryAfter));
        next(error);
      }
    },
  );
  app.post(
    "/api/auth/pin",
    originGuard,
    verificationLimit,
    async (req, res, next) => {
      try {
        const user = await flow.verifyPin(req);
        const token = await issueSession(user, config, sessions);
        res.cookie(cookieName, token, sessionOptions(config));
        res.clearCookie(challengeCookie, {
          ...flow.cookieOptions(),
          maxAge: undefined,
        });
        res.json({
          success: true,
          landing: user.role === "AccountManager" ? "/users" : "/dashboard",
        });
      } catch (error) {
        if (error.retryAfter) res.set("Retry-After", String(error.retryAfter));
        next(error);
      }
    },
  );
  app.post("/api/auth/reset", originGuard, (req, res) => {
    flow.reset(req);
    res.clearCookie(challengeCookie, {
      ...flow.cookieOptions(),
      maxAge: undefined,
    });
    res.json({ step: "email" });
  });
  app.get("/api/auth/status", async (req, res, next) => {
    try {
      const session = readSession(req, config, sessions);
      if (session) {
        const user = await findStaff(pool, session.sub);
        if (user) {
          await sessions.touch(
            session.jti,
            (config.sessionIdleMinutes || 60) * 60000,
          );
          return res.json({
            step: "authenticated",
            landing: user.role === "AccountManager" ? "/users" : "/dashboard",
          });
        }
        await sessions.revoke(session.jti);
      }
      res.json(flow.describe(req));
    } catch (error) {
      next(error);
    }
  });
  app.get("/api/session", requireStaff, (req, res) =>
    res.json({
      user: {
        ...req.admin,
        profile_photo: avatarUrl(req.admin.profile_photo, [
          config.mediaOrigin,
          config.origin,
        ]),
      },
      csrf: req.adminSession.csrf,
      capabilities: {
        finance: req.admin.role === "Admin",
        roles: req.admin.role === "Admin",
        clientManagement: true,
        assistedCards: true,
      },
    }),
  );
  app.get("/api/credits/config", requireStaff, requireAdmin, (_req, res) => {
    res.json(creditConfig(config));
  });
  app.get("/api/credits/history", requireStaff, requireAdmin, async (req, res, next) => {
    try {
      res.json(await creditHistory(pool, pageNumber(req.query.page)));
    } catch (e) {
      next(e);
    }
  });
  app.post(
    "/api/credits",
    originGuard,
    requireStaff,
    requireAdmin,
    csrfGuard,
    verificationLimit,
    async (req, res, next) => {
      try {
        res.status(201).json(await creditUser(pool, req.admin, req.body || {}, config));
      } catch (e) {
        next(e);
      }
    },
  );
  app.post(
    "/api/credits/bulk",
    originGuard,
    requireStaff,
    requireAdmin,
    csrfGuard,
    verificationLimit,
    async (req, res, next) => {
      try {
        const b = req.body || {};
        res.status(b.preview ? 200 : 201).json(await bulkCredit(pool, req.admin, b, config, !!b.preview));
      } catch (e) {
        next(e);
      }
    },
  );
  app.get("/api/fee-promotions", requireStaff, requireAdmin, async (req, res, next) => {
    try {
      res.json(await feePromotionRequest(config, req.admin));
    } catch (e) {
      next(e);
    }
  });
  app.post(
    "/api/fee-promotions",
    originGuard,
    requireStaff,
    requireAdmin,
    csrfGuard,
    async (req, res, next) => {
      try {
        const b = req.body || {};
        const allowed = ["id","action","name","kind","active","rate_percent","applies_to","weekdays","start_time","end_time","starts_at","ends_at","duration_hours"];
        const clean = {};
        for (const k of allowed) if (b[k] !== undefined) clean[k] = b[k];
        res.json(await feePromotionRequest(config, req.admin, clean));
      } catch (e) {
        next(e);
      }
    },
  );
  app.post(
    "/api/cards/issue",
    originGuard,
    requireStaff,
    requireAdmin,
    csrfGuard,
    async (req, res, next) => {
      try {
        res.json(await cardIssueRequest(config, req.admin, req.body || {}));
      } catch (e) {
        next(e);
      }
    },
  );
  app.get("/api/tv-programs", requireStaff, requireAdmin, async (req, res, next) => {
    try {
      res.json(await bannerRequest(config, req.admin, undefined, fetch, "tv-programs"));
    } catch (e) {
      next(e);
    }
  });
  app.post("/api/tv-programs", originGuard, requireStaff, requireAdmin, csrfGuard, async (req, res, next) => {
    try {
      res.json(await bannerRequest(config, req.admin, req.body || {}, fetch, "tv-programs"));
    } catch (e) {
      next(e);
    }
  });
  app.get("/api/monpays-review", requireStaff, requireAdmin, async (req, res, next) => {
    try {
      res.json(await bannerRequest(config, req.admin, undefined, fetch, "monpays-network"));
    } catch (e) {
      next(e);
    }
  });
  app.post("/api/monpays-review", originGuard, requireStaff, requireAdmin, csrfGuard, async (req, res, next) => {
    try {
      res.json(await bannerRequest(config, req.admin, req.body || {}, fetch, "monpays-network"));
    } catch (e) {
      next(e);
    }
  });
  app.get("/monpays-review.js", (_req, res) => res.sendFile(path.join(root, "public/monpays-review.js")));
  app.get("/tv-programs.js", (_req, res) => res.sendFile(path.join(root, "public/tv-programs.js")));
  app.get("/api/banners", requireStaff, requireAdmin, async (req, res, next) => {
    try {
      res.json(await bannerRequest(config, req.admin));
    } catch (e) {
      next(e);
    }
  });
  app.post(
    "/api/banners/video",
    originGuard,
    requireStaff,
    requireAdmin,
    csrfGuard,
    async (req, res, next) => {
      try {
        res.json(
          await bannerVideoUpload(config, req.admin, req.body, String(req.headers["content-type"] || "").split(";")[0]),
        );
      } catch (e) {
        next(e);
      }
    },
  );
  app.post(
    "/api/banners",
    originGuard,
    requireStaff,
    requireAdmin,
    csrfGuard,
    async (req, res, next) => {
      try {
        const b = req.body || {};
        const allowed = ["id","action","placement","title","message","media_type","video_url","image_url","image_data","link_url","platform","version_name","version_code","force_update","dismissible","repeat_hours","priority","active","starts_at","ends_at"];
        const clean = {};
        for (const k of allowed) if (b[k] !== undefined) clean[k] = b[k];
        res.json(await bannerRequest(config, req.admin, clean));
      } catch (e) {
        next(e);
      }
    },
  );
  app.get(
    "/api/service-requests/:kind",
    requireStaff,
    requireAdmin,
    async (req, res, next) => {
      try {
        res.json(
          await serviceRequest(config, req.admin, req.params.kind, req.query),
        );
      } catch (e) {
        next(e);
      }
    },
  );
  app.post(
    "/api/service-requests/:kind",
    originGuard,
    requireStaff,
    requireAdmin,
    csrfGuard,
    verificationLimit,
    async (req, res, next) => {
      try {
        const { id, action, pin, providerReference } = req.body || {};
        await adminPin(pool, req.admin, pin);
        res.json(
          await serviceRequest(
            config,
            req.admin,
            req.params.kind,
            {},
            { id, action, pin, providerReference },
          ),
        );
      } catch (e) {
        next(e);
      }
    },
  );
  app.post(
    "/api/profile",
    originGuard,
    requireStaff,
    csrfGuard,
    verificationLimit,
    async (req, res, next) => {
      try {
        const result = await updateStaffProfile(
          pool,
          req.admin,
          req.body,
          media,
        );
        if (result.reauthenticate) {
          await sessions.revokeUser(req.admin.id);
          res.clearCookie(cookieName, {
            ...sessionOptions(config),
            maxAge: undefined,
          });
        }
        res.json(result);
      } catch (error) {
        next(error);
      }
    },
  );
  app.post(
    "/api/logout",
    originGuard,
    requireStaff,
    csrfGuard,
    async (req, res) => {
      await sessions.revoke(req.adminSession.jti);
      res.clearCookie(cookieName, {
        ...sessionOptions(config),
        maxAge: undefined,
      });
      res.json({ success: true });
    },
  );
  app.post(
    "/api/registration/media",
    originGuard,
    requireStaff,
    csrfGuard,
    verificationLimit,
    async (req, res, next) => {
      try {
        res.status(201).json(await media.save(req.admin, req.body));
      } catch (error) {
        next(error);
      }
    },
  );
  app.get(
    "/api/registration/media/:id",
    requireStaff,
    async (req, res, next) => {
      try {
        const file = await media.get(req.params.id);
        await protectMedia(req, file);
        res.set({
          "Cache-Control": "no-store",
          "Content-Type": file.mime,
          "Content-Disposition":
            file.mime === "application/pdf"
              ? 'attachment; filename="document.pdf"'
              : "inline",
        });
        res.sendFile(path.join(media.root, file.file));
      } catch (error) {
        next(error);
      }
    },
  );
  app.get("/media/avatars/:id", async (req, res, next) => {
    try {
      const file = await media.get(req.params.id);
      if (file.purpose !== "avatar") return res.sendStatus(404);
      res
        .type("jpeg")
        .set("Cache-Control", "public,max-age=3600")
        .set("Cross-Origin-Resource-Policy", "cross-origin")
        .sendFile(path.join(media.root, file.file));
    } catch (error) {
      next(error);
    }
  });
  app.get("/api/registration/countries", requireStaff, (_req, res) =>
    res.json({ countries: registrationCountries() }),
  );
  app.post(
    "/api/users",
    originGuard,
    requireStaff,
    csrfGuard,
    verificationLimit,
    async (req, res, next) => {
      try {
        res.status(201).json({
          success: true,
          user: await createUser(pool, req.admin, req.body, {
            media,
            sendWelcome,
          }),
        });
      } catch (error) {
        next(error);
      }
    },
  );
  app.get(
    "/api/roles/catalog",
    requireStaff,
    requireAdmin,
    async (_req, res, next) => {
      try {
        res.json(await roleCatalog(pool));
      } catch (error) {
        next(error);
      }
    },
  );
  app.post(
    "/api/users/:id/role",
    originGuard,
    requireStaff,
    requireAdmin,
    csrfGuard,
    verificationLimit,
    async (req, res, next) => {
      try {
        res.json(
          await assignRole(pool, req.admin, userId(req.params.id), req.body, false, config),
        );
      } catch (error) {
        next(error);
      }
    },
  );
  app.get(
    "/api/communications/catalog",
    requireStaff,
    requireAdmin,
    async (_req, res, next) => {
      try {
        res.json(await communications.catalog());
      } catch (error) {
        next(error);
      }
    },
  );
  app.post(
    "/api/communication-assets",
    originGuard,
    requireStaff,
    requireAdmin,
    csrfGuard,
    verificationLimit,
    async (req, res, next) => {
      try {
        res
          .status(201)
          .json(await communications.assets.save(req.admin, req.body));
      } catch (error) {
        next(error);
      }
    },
  );
  app.post(
    "/api/communications/preview",
    originGuard,
    requireStaff,
    requireAdmin,
    csrfGuard,
    verificationLimit,
    async (req, res, next) => {
      try {
        res.status(201).json(await communications.preview(req.admin, req.body));
      } catch (error) {
        next(error);
      }
    },
  );
  app.get(
    "/api/communications",
    requireStaff,
    requireAdmin,
    async (req, res, next) => {
      try {
        res.json(await communications.list(pageNumber(req.query.page)));
      } catch (error) {
        next(error);
      }
    },
  );
  app.get(
    "/api/communications/:id",
    requireStaff,
    requireAdmin,
    async (req, res, next) => {
      try {
        res.json(
          await communications.detail(
            req.params.id,
            pageNumber(req.query.page),
          ),
        );
      } catch (error) {
        next(error);
      }
    },
  );
  app.post(
    "/api/communications/:id/start",
    originGuard,
    requireStaff,
    requireAdmin,
    csrfGuard,
    verificationLimit,
    async (req, res, next) => {
      try {
        res
          .status(202)
          .json(await communications.start(req.admin, req.params.id, req.body));
      } catch (error) {
        next(error);
      }
    },
  );
  app.post(
    "/api/communications/:id/control",
    originGuard,
    requireStaff,
    requireAdmin,
    csrfGuard,
    verificationLimit,
    async (req, res, next) => {
      try {
        res.json(
          await communications.control(req.admin, req.params.id, req.body),
        );
      } catch (error) {
        next(error);
      }
    },
  );
  app.post(
    "/api/users/:id/staff-role",
    originGuard,
    requireStaff,
    requireAdmin,
    csrfGuard,
    verificationLimit,
    async (req, res, next) => {
      try {
        res.json(
          await assignAccountManager(
            pool,
            req.admin,
            userId(req.params.id),
            req.body,
          ),
        );
      } catch (error) {
        next(error);
      }
    },
  );
  app.post(
    "/api/users/:id/card-quote",
    originGuard,
    requireStaff,
    csrfGuard,
    verificationLimit,
    async (req, res, next) => {
      try {
        res.json(
          await quoteCard(
            pool,
            req.admin,
            userId(req.params.id),
            req.body,
            config,
          ),
        );
      } catch (error) {
        next(error);
      }
    },
  );
  app.post(
    "/api/users/:id/card-orders",
    originGuard,
    requireStaff,
    csrfGuard,
    verificationLimit,
    async (req, res, next) => {
      try {
        res
          .status(201)
          .json(
            await orderAssistedCard(
              pool,
              req.admin,
              userId(req.params.id),
              req.body,
              config,
              sendCardReceipt,
            ),
          );
      } catch (error) {
        next(error);
      }
    },
  );
  app.get(
    "/api/dashboard",
    requireStaff,
    requireAdmin,
    async (req, res, next) => {
      try {
        res.json(await dashboard(pool, validateCountry(req.query.country)));
      } catch (error) {
        next(error);
      }
    },
  );
  app.get(
    "/api/pricing/catalog",
    requireStaff,
    requireAdmin,
    async (req, res, next) => {
      try {
        res.json(await pricingCatalog(pool));
      } catch (error) {
        next(error);
      }
    },
  );
  app.get(
    "/api/pricing/fees",
    requireStaff,
    requireAdmin,
    async (req, res, next) => {
      try {
        res.json(await listFees(pool, req.query, pageNumber(req.query.page)));
      } catch (error) {
        next(error);
      }
    },
  );
  app.get(
    "/api/pricing/rates",
    requireStaff,
    requireAdmin,
    async (req, res, next) => {
      try {
        res.json(await listRates(pool, req.query, pageNumber(req.query.page)));
      } catch (error) {
        next(error);
      }
    },
  );
  app.get(
    "/api/pricing/history",
    requireStaff,
    requireAdmin,
    async (req, res, next) => {
      try {
        res.json(await pricingHistory(pool, pageNumber(req.query.page)));
      } catch (error) {
        next(error);
      }
    },
  );
  app.post(
    "/api/pricing/fee-preview",
    originGuard,
    requireStaff,
    requireAdmin,
    csrfGuard,
    async (req, res, next) => {
      try {
        res.json(await previewFee(pool, req.body));
      } catch (error) {
        next(error);
      }
    },
  );
  for (const [method, mode] of [
    ["post", "create"],
    ["put", "update"],
  ])
    app[method](
      "/api/pricing/:kind",
      originGuard,
      requireStaff,
      requireAdmin,
      csrfGuard,
      verificationLimit,
      async (req, res, next) => {
        try {
          res
            .status(mode === "create" ? 201 : 200)
            .json(
              await savePricing(
                pool,
                req.admin,
                req.params.kind,
                mode,
                req.body,
              ),
            );
        } catch (error) {
          next(error);
        }
      },
    );
  app.get("/api/users", requireStaff, async (req, res, next) => {
    try {
      res.json(
        await findUsers(
          pool,
          {
            search: req.query.search || "",
            country: validateCountry(req.query.country),
            page: pageNumber(req.query.page),
          },
          [config.mediaOrigin, config.origin],
          req.admin,
        ),
      );
    } catch (error) {
      next(error);
    }
  });
  app.get("/api/users/:id/manage", requireStaff, async (req, res, next) => {
    try {
      res.json(await managedClient(pool, userId(req.params.id), req.admin));
    } catch (error) {
      next(error);
    }
  });
  app.patch(
    "/api/users/:id",
    originGuard,
    requireStaff,
    csrfGuard,
    verificationLimit,
    async (req, res, next) => {
      try {
        res.json(
          await updateClient(pool, req.admin, userId(req.params.id), req.body),
        );
      } catch (error) {
        next(error);
      }
    },
  );
  app.get(
    "/api/users/:id/enterprise",
    requireStaff,
    requireAdmin,
    async (req, res, next) => {
      try {
        res.json(
          await enterpriseQuote(
            pool,
            req.admin,
            userId(req.params.id),
            String(req.query.currency || "USD"),
          ),
        );
      } catch (error) {
        next(error);
      }
    },
  );
  app.post(
    "/api/users/:id/enterprise",
    originGuard,
    requireStaff,
    requireAdmin,
    csrfGuard,
    verificationLimit,
    async (req, res, next) => {
      try {
        res.json(
          await activateEnterprise(
            pool,
            req.admin,
            userId(req.params.id),
            req.body,
            createEnterpriseMailer(config),
          ),
        );
      } catch (error) {
        next(error);
      }
    },
  );
  app.post(
    "/api/users/:id/partner",
    originGuard,
    requireStaff,
    requireAdmin,
    csrfGuard,
    verificationLimit,
    async (req, res, next) => {
      try {
        res.json(
          await upgradePartner(
            pool,
            req.admin,
            userId(req.params.id),
            req.body,
          ),
        );
      } catch (error) {
        next(error);
      }
    },
  );
  app.get("/api/operations/:kind", requireStaff, async (req, res, next) => {
    try {
      res.json(
        await operations(
          pool,
          req.params.kind,
          {
            page: pageNumber(req.query.page),
            search: req.query.search || "",
            status: req.query.status || "",
          },
          req.admin,
        ),
      );
    } catch (error) {
      next(error);
    }
  });
  app.get(
    "/api/orders/:id",
    requireStaff,
    requireAdmin,
    async (req, res, next) => {
      try {
        res.json(await orderDetails(pool, userId(req.params.id)));
      } catch (error) {
        next(error);
      }
    },
  );
  app.get("/users/:id/certificate", requireStaff, async (req, res, next) => {
    try {
      await assertClientScope(pool, req.admin, userId(req.params.id));
      res
        .set("Cache-Control", "no-store")
        .type("html")
        .send(await registrationCertificate(pool, userId(req.params.id)));
    } catch (error) {
      next(error);
    }
  });
  app.get("/api/users/:id", requireStaff, async (req, res, next) => {
    try {
      res.json(
        await userProfile(
          pool,
          userId(req.params.id),
          [config.mediaOrigin, config.origin],
          req.admin,
        ),
      );
    } catch (error) {
      next(error);
    }
  });
  app.get("/api/users/:id/activity", requireStaff, async (req, res, next) => {
    try {
      res.json(
        await activity(
          pool,
          userId(req.params.id),
          req.query.kind || "transactions",
          pageNumber(req.query.page),
          req.admin,
        ),
      );
    } catch (error) {
      next(error);
    }
  });
  app.get("/login", (_req, res) => {
    res.set("Cache-Control", "no-store");
    res.sendFile(path.join(root, "src/backoffice/login.html"));
  });
  app.get(
    [
      "/",
      "/dashboard",
      "/profile",
      "/users",
      "/users/new",
      "/users/:id",
      "/transactions",
      "/cards",
      "/orders",
      "/registrations",
      "/fees",
      "/exchange-rates",
      "/communications",
      "/service-requests",
      "/banners",
      "/tv-programs",
      "/monpays-review",
      "/card-assign",
      "/api-keys",
      "/country-staff",
      "/fee-promotions",
      "/credits",
      "/roles",
    ],
    async (req, res, next) => {
      try {
        const session = readSession(req, config, sessions);
        const actor = session ? await findStaff(pool, session.sub) : null;
        if (!actor) return res.redirect("/login");
        if (actor.role === "AccountManager") {
          if (["/", "/dashboard"].includes(req.path))
            return res.redirect("/users");
          if (
            [
              "/transactions",
              "/orders",
              "/fees",
              "/exchange-rates",
              "/communications",
              "/service-requests",
              "/banners",
              "/tv-programs",
              "/monpays-review",
      "/tv-programs",
              "/card-assign",
              "/api-keys",
              "/country-staff",
              "/fee-promotions",
              "/credits",
              "/roles",
            ].includes(req.path)
          )
            return res.status(403).send("Fonction réservée à l’Admin.");
        }
        res.set("Cache-Control", "no-store");
        res.sendFile(path.join(root, "src/backoffice/index.html"));
      } catch (error) {
        next(error);
      }
    },
  );
  app.use((req, res) => {
    // Une page inconnue ouverte dans un navigateur ramène à la connexion au lieu d'un JSON brut.
    if (
      ["GET", "HEAD"].includes(req.method) &&
      !req.path.startsWith("/api/") &&
      !req.path.startsWith("/assets/") &&
      !req.path.startsWith("/media/") &&
      req.accepts(["html", "json"]) === "html"
    )
      return res.redirect(302, "/login");
    res.status(404).json({ error: "Page ou service introuvable." });
  });
  app.use((error, _req, res, _next) => {
    const status =
      error.status ||
      ([
        "42P01",
        "42703",
        "42501",
        "28P01",
        "ECONNREFUSED",
        "ETIMEDOUT",
        "57014",
        "22P02",
      ].includes(error.code)
        ? 503
        : 500);
    if (error.retryAfter) res.set("Retry-After", String(error.retryAfter));
    console.error("[request]", error.code || "failed", error.message);
    res.status(status).json({
      error: ["EACCES", "ENOSPC", "EROFS"].includes(error.code)
        ? "Stockage privé indisponible : vérifier les droits et l’espace disque du dossier ADMIN_STATE_DIR."
        : error.expose
          ? error.message
          : status < 500
            ? error.type === "entity.parse.failed"
              ? "Requête JSON invalide."
              : error.message
            : "Service momentanément indisponible. Réessayez dans un instant ; si le problème continue, contactez le support technique.",
    });
  });
  return app;
}
