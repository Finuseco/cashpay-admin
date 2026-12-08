// Diagnostic en lecture seule : vérifie que le sous-domaine admin atteint bien Cashpay Admin.
// Usage (sur le VPS) : node deploy/diagnose-admin-domain.js [https://admin.cashpay-all.com] [http://127.0.0.1:8010]
// N'écrit aucun fichier et ne modifie aucune configuration.
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

const publicOrigin = process.argv[2] || "https://admin.cashpay-all.com";
const localOrigin = process.argv[3] || "http://127.0.0.1:8010";

export function identify(response, body) {
  const header = response.headers.get("x-cashpay-service");
  if (header === "admin" && body?.service === "cashpay-admin") return "admin";
  return header ? "autre application (" + header + ")" : "inconnu";
}

async function probe(label, url) {
  try {
    const response = await fetch(url + "/healthz", {
      redirect: "manual",
      signal: AbortSignal.timeout(10000),
    });
    let body = null;
    try {
      body = await response.json();
    } catch {}
    console.log(`${label} ${url}/healthz → HTTP ${response.status} · ${identify(response, body)}`);
    return identify(response, body) === "admin";
  } catch (error) {
    console.log(`${label} ${url}/healthz → ÉCHEC (${error.cause?.code || error.message})`);
    return false;
  }
}

function run(command, args) {
  try {
    return execFileSync(command, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  } catch (error) {
    return "";
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const local = await probe("Processus local ", localOrigin);
  const remote = await probe("Domaine public  ", publicOrigin);
  const host = new URL(publicOrigin).hostname;
  const port = new URL(localOrigin).port || "8010";
  const listener = run("ss", ["-ltnpH", "sport = :" + port]).trim();
  console.log("\nÉcoute du port " + port + " :\n" + (listener || "  (aucun processus)"));
  const config = run("nginx", ["-T"]);
  const blocks = config.split(/\n(?=\s*server\s*\{)/).filter((block) =>
    new RegExp("server_name[^;]*(" + host.replace(/\./g, "\\.") + "|\\*\\.|_)").test(block) ||
    /default_server/.test(block),
  );
  console.log("\nBlocs Nginx pouvant répondre pour " + host + " : " + blocks.length);
  for (const block of blocks)
    console.log(
      block.split("\n").filter((line) => /server_name|listen|proxy_pass|root|return/.test(line)).join("\n") + "\n---",
    );
  if (!local) console.log("\n→ Le service Cashpay Admin ne répond pas en local : pm2 logs cashpay-admin.");
  else if (!remote)
    console.log("\n→ Le domaine n'atteint pas Cashpay Admin : un autre bloc Nginx (joker, default_server) ou un autre processus sur le port répond à sa place.");
  else console.log("\n→ Le domaine atteint bien Cashpay Admin.");
  process.exitCode = local && remote ? 0 : 1;
}
