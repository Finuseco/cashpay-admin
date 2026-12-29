import path from "node:path";
import { SessionStore } from "./session-store.js";
import { loadConfig } from "./config.js";
import { createDatabase } from "./db.js";
import { createApp } from "./app.js";
import { refreshMessagingSecrets } from "./service-requests.js";
try {
  const config = loadConfig(),
    pool = createDatabase(config.database);
  const sessions = await new SessionStore({
    file: path.resolve(config.stateDir, "sessions.json"),
    secret: config.secret,
  }).load();
  const app = createApp({ pool, config, sessions });
  app.locals.communications.startWorker();
  // Clés de messagerie (e-mail, SMS, WhatsApp) saisies dans l'espace « Clés et API » : rechargées toutes les 60 s.
  const syncKeys = async () => {
    try {
      const { rows } = await pool.query("SELECT id, id_wallet FROM users WHERE role = 'Admin' ORDER BY id LIMIT 1");
      if (rows[0]) await refreshMessagingSecrets(config, { ...rows[0], role: "Admin" });
    } catch {}
  };
  syncKeys();
  setInterval(syncKeys, 60000).unref();
  const server = app.listen(config.port, config.host, () =>
    console.log(`Cashpay Admin écoute sur ${config.host}:${config.port}`),
  );
  server.on("error", (error) => {
    console.error(
      error.code === "EADDRINUSE"
        ? `[startup] Le port ${config.port} est déjà utilisé par une autre application : le sous-domaine admin répondrait avec elle. Libérez ce port ou changez PORT et le proxy Nginx.`
        : `[startup] ${error.message}`,
    );
    process.exit(1);
  });
  function close() {
    server.close(() =>
      app.locals.communications
        .stop()
        .then(() => pool.end())
        .then(() => process.exit(0)),
    );
    setTimeout(() => process.exit(1), 30000).unref();
  }
  process.once("SIGTERM", close);
  process.once("SIGINT", close);
} catch (error) {
  console.error("[startup]", error.message);
  process.exitCode = 1;
}
