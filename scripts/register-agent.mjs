/* global process, console */
// F19 - register a gaming PC as a pilot agent.
//
// Prints the plain token exactly once so it can be copied into
// agent/config.json on the gaming PC. The database only stores its SHA-256
// hash, and this script never writes the token to disk.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { registerAgentSync } from "../lib/pc-agent/registry.mjs";

const REPO_ROOT = fileURLToPath(new URL("../", import.meta.url));
const DEFAULT_ADMIN_URL = "http://192.168.1.6:3100";
const DEFAULT_IP = "192.168.1.8";
const LOG_FILE = "C:\\NAC\\agent\\agent.log";

const argv = process.argv.slice(2);

function valueOf(name) {
  const index = argv.indexOf(`--${name}`);
  if (index === -1) return undefined;
  const value = argv[index + 1];
  if (value === undefined || value.startsWith("--")) return true;
  return value;
}

function stringArg(name, fallback) {
  const value = valueOf(name);
  if (value === undefined) return fallback;
  if (value === true) return true;
  return value;
}

function fail(message, code) {
  console.error(message);
  process.exitCode = code;
}

function main() {
  const id = stringArg("id");
  const displayName = stringArg("display-name");
  if (typeof id !== "string" || id.length === 0) {
    fail("Falta --id. Ejemplo: npm run agent:register -- --id DarioPC --display-name \"DarioPC\"", 2);
    return;
  }
  if (typeof displayName !== "string" || displayName.length === 0) {
    fail("Falta --display-name. Ejemplo: --display-name \"DarioPC\"", 2);
    return;
  }

  const hostnameValue = stringArg("hostname", "");
  const ipValue = stringArg("ip", DEFAULT_IP);
  const hostname = typeof hostnameValue === "string" ? hostnameValue : "";
  const ip = typeof ipValue === "string" ? ipValue : DEFAULT_IP;
  const force = argv.includes("--force");

  const dbArg = stringArg("db");
  const dbPath =
    typeof dbArg === "string" && dbArg.length > 0
      ? dbArg
      : process.env.ADMIN_DB_PATH && process.env.ADMIN_DB_PATH.length > 0
        ? process.env.ADMIN_DB_PATH
        : join(REPO_ROOT, "data", "nac.db");

  const adminUrlArg = stringArg("admin-url");
  const adminUrl =
    typeof adminUrlArg === "string" && adminUrlArg.length > 0
      ? adminUrlArg
      : DEFAULT_ADMIN_URL;

  if (!existsSync(dbPath)) {
    fail(
      `No se encontró la base SQLite en ${dbPath}. Ejecutá "npm run db:setup" en la raíz del repo.`,
      1
    );
    return;
  }

  let db;
  try {
    db = new DatabaseSync(dbPath);
    db.exec("PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
    const { token, agent } = registerAgentSync(db, {
      id,
      displayName,
      hostname,
      ip,
      force,
    });

    console.log(
      force
        ? `Token del agente ${agent.id} rotado correctamente.`
        : `Agente ${agent.id} registrado correctamente.`
    );
    console.log("Token (se muestra una sola vez, guardalo en agent/config.json):");
    console.log(token);
    console.log("");
    console.log("Config sugerida (agent/config.json):");
    console.log(
      JSON.stringify(
        {
          agent_id: agent.id,
          display_name: agent.display_name,
          admin_url: adminUrl,
          token,
          heartbeat_seconds: 5,
          log_file: LOG_FILE,
        },
        null,
        2
      )
    );
    console.log("");
    console.log(
      "No compartas este token. Si se filtra, volvé a correr este script con --force para rotarlo."
    );
  } catch (error) {
    const status = error && typeof error === "object" ? error.status : undefined;
    const message = error instanceof Error ? error.message : String(error);
    if (status === 409) {
      fail(message, 1);
    } else if (status === 400) {
      fail(message, 2);
    } else {
      fail(`No se pudo registrar el agente: ${message}`, 1);
    }
  } finally {
    db?.close();
  }
}

main();
