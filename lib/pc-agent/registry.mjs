// F19 - pilot agent registry helpers.
//
// Plain ESM with no new dependencies so the admin server, the registration
// script and the tests hash and verify agent tokens the same way. Tokens are
// random 32-byte hex strings and only their SHA-256 hash is persisted.
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

const AGENT_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{2,31}$/;
const TOKEN_HASH_PATTERN = /^[0-9a-f]{64}$/;

function inputError(message, fields) {
  const error = new Error(message);
  error.status = 400;
  if (fields) error.fields = fields;
  return error;
}

export function generateAgentToken() {
  return randomBytes(32).toString("hex");
}

export function hashAgentToken(token) {
  return createHash("sha256").update(String(token), "utf8").digest("hex");
}

export function verifyAgentToken(token, hash) {
  if (typeof token !== "string" || !TOKEN_HASH_PATTERN.test(token)) return false;
  if (typeof hash !== "string" || !TOKEN_HASH_PATTERN.test(hash)) return false;
  const provided = Buffer.from(hashAgentToken(token), "hex");
  const expected = Buffer.from(hash, "hex");
  if (provided.length !== expected.length) return false;
  return timingSafeEqual(provided, expected);
}

function validateText(value, field, { min = 0, max, required = false, label }) {
  if (value === undefined || value === null) {
    if (required) throw inputError(`${label} es obligatorio.`, { [field]: "Campo obligatorio." });
    return "";
  }
  if (typeof value !== "string") {
    throw inputError(`${label} debe ser texto.`, { [field]: "Se esperaba texto." });
  }
  const trimmed = value.trim();
  if (trimmed.length < min || trimmed.length > max) {
    throw inputError(`${label} debe tener entre ${min} y ${max} caracteres.`, {
      [field]: `Longitud inválida (${min}..${max}).`,
    });
  }
  return trimmed;
}

export function registerAgentSync(db, { id, displayName, hostname = "", ip = "", force = false } = {}) {
  if (typeof id !== "string" || !AGENT_ID_PATTERN.test(id)) {
    throw inputError(
      "El id del agente es inválido: usá 3 a 32 caracteres alfanuméricos, guion o guion bajo.",
      { id: "Formato inválido." }
    );
  }
  const cleanDisplayName = validateText(displayName, "display_name", {
    min: 1,
    max: 80,
    required: true,
    label: "El nombre visible",
  });
  const cleanHostname = validateText(hostname, "hostname", {
    max: 64,
    label: "El hostname",
  });
  const cleanIp = validateText(ip, "ip", {
    max: 45,
    label: "La IP",
  });

  const existing = db.prepare("SELECT * FROM pc_agents WHERE id = ?").get(id) ?? null;
  if (existing && !force) {
    const error = new Error(
      `Ya existe un agente con el id ${id}. Usá --force para rotar su token.`
    );
    error.status = 409;
    error.fields = { id };
    throw error;
  }

  const token = generateAgentToken();
  const tokenHash = hashAgentToken(token);

  if (existing) {
    const nextHostname = cleanHostname.length > 0 ? cleanHostname : existing.hostname;
    const nextIp = cleanIp.length > 0 ? cleanIp : existing.ip;
    db.prepare(
      `UPDATE pc_agents
          SET token_hash = ?, display_name = ?, hostname = ?, ip = ?,
              state = 'idle', locked = 0, last_seen = NULL
        WHERE id = ?`
    ).run(tokenHash, cleanDisplayName, nextHostname, nextIp, id);
  } else {
    db.prepare(
      `INSERT INTO pc_agents
         (id, hostname, display_name, ip, token_hash, last_seen, state, agent_mode,
          version, uptime_seconds, locked, created_at)
       VALUES (?, ?, ?, ?, ?, NULL, 'idle', 'tray', '', 0, 0, ?)`
    ).run(id, cleanHostname, cleanDisplayName, cleanIp, tokenHash, new Date().toISOString());
  }

  const agent = db.prepare("SELECT * FROM pc_agents WHERE id = ?").get(id);
  return { token, agent };
}
