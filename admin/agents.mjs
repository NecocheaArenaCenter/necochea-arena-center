// F19 - pilot agent service.
//
// The admin PC owns the SQLite registry and command queue, while the gaming PC
// only knows its bearer token and polls the LAN listener. This module is pure
// business logic over injected synchronous SQLite helpers so the HTTP layer and
// the tests share the exact same rules.
import { randomUUID } from "node:crypto";
import {
  hashAgentToken,
  registerAgentSync,
  verifyAgentToken,
} from "../lib/pc-agent/registry.mjs";

export const ONLINE_TIMEOUT_SECONDS = 15;
export const ACK_TIMEOUT_SECONDS = 15;
export const MAX_ATTEMPTS = 3;
export const COMMAND_TTL_SECONDS = 120;
export const COMMANDS_PER_HEARTBEAT = 10;
export const MAX_IN_FLIGHT = 20;

const TOKEN_PATTERN = /^[0-9a-f]{64}$/;
const VERSION_PATTERN = /^[0-9A-Za-z.+-]{1,32}$/;
const IDEMPOTENCY_PATTERN = /^[A-Za-z0-9:_.-]{8,200}$/;

const AGENT_STATES = new Set(["idle", "locked", "warning", "rebooting"]);
const AGENT_MODES = new Set(["tray", "service"]);
const COMMAND_TYPES = new Set(["status", "lock", "unlock", "warning", "reboot", "ping"]);

const HEARTBEAT_KEYS = new Set([
  "agent_id",
  "hostname",
  "ip",
  "state",
  "agent_mode",
  "version",
  "uptime_seconds",
  "locked",
]);
const ENQUEUE_KEYS = new Set(["type", "payload", "idempotency_key"]);
const WARNING_PAYLOAD_KEYS = new Set(["text", "seconds"]);
const ACK_KEYS = new Set(["agent_id", "status", "detail", "error"]);

const PILOT_ACTIONS = [
  { id: "status", label: "Estado" },
  { id: "lock", label: "Bloquear" },
  { id: "unlock", label: "Desbloquear" },
  { id: "warning", label: "Mostrar aviso" },
  { id: "ping", label: "Ping" },
  { id: "reboot", label: "Reiniciar" },
];

const ONLINE_NOTE = "Agente conectado por LAN (puerto 3100).";
const OFFLINE_NOTE = "Sin latido en los últimos 15 s.";
const MISSING_TABLE_NOTE =
  "Falta la tabla pc_agents. Ejecutá npm run db:setup en la raíz del repo.";

export class AgentError extends Error {
  constructor(status, code, message, fields) {
    super(message);
    this.name = "AgentError";
    this.status = status;
    this.code = code;
    if (fields && Object.keys(fields).length > 0) this.fields = fields;
  }
}

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function errorMessageOf(error) {
  return error instanceof Error ? error.message : String(error);
}

function invalid(fields, message = "Datos inválidos.") {
  return new AgentError(400, "invalid_field", message, fields);
}

function ageSeconds(lastSeen, nowMs) {
  if (typeof lastSeen !== "string" || lastSeen.length === 0) return null;
  const parsed = Date.parse(lastSeen);
  if (!Number.isFinite(parsed)) return null;
  return Math.max(0, Math.floor((nowMs - parsed) / 1000));
}

function isIpAddress(value) {
  if (typeof value !== "string" || value.length === 0) return false;
  if (/^(\d{1,3}\.){3}\d{1,3}$/.test(value)) {
    return value.split(".").every((part) => Number(part) <= 255);
  }
  return value.includes(":") && /^[0-9a-fA-F:]+$/.test(value);
}

function normalizeRemoteAddress(raw) {
  if (typeof raw !== "string") return "";
  let value = raw.trim();
  if (value.toLowerCase().startsWith("::ffff:")) value = value.slice(7);
  const scope = value.indexOf("%");
  if (scope !== -1) value = value.slice(0, scope);
  return value;
}

function parsePayload(raw) {
  if (typeof raw !== "string" || raw.length === 0) return {};
  try {
    const parsed = JSON.parse(raw);
    return isPlainObject(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function publicCommand(row) {
  return {
    id: row.id,
    pc_id: row.pc_id,
    type: row.type,
    payload: parsePayload(row.payload),
    status: row.status,
    issued_at: row.issued_at,
    delivered_at: row.delivered_at ?? null,
    acked_at: row.acked_at ?? null,
    error: row.error ?? null,
    attempts: Number(row.attempts),
    idempotency_key: row.idempotency_key,
  };
}

function publicAgent(row, nowMs) {
  const age = ageSeconds(row.last_seen, nowMs);
  return {
    id: row.id,
    display_name: row.display_name,
    hostname: row.hostname,
    ip: row.ip,
    agent_mode: row.agent_mode,
    state: row.state,
    locked: Boolean(row.locked),
    version: row.version,
    uptime_seconds: Number(row.uptime_seconds),
    last_seen: row.last_seen ?? null,
    online: age !== null && age <= ONLINE_TIMEOUT_SECONDS,
    last_seen_age_seconds: age,
    pending_commands: Number(row.pending_commands ?? 0),
    created_at: row.created_at,
  };
}

function uniqueFields(fields) {
  return Object.keys(fields).length > 0 ? fields : undefined;
}

function validateHeartbeatBody(body) {
  if (!isPlainObject(body)) {
    throw invalid({ body: "Se esperaba un objeto." }, "El cuerpo del latido debe ser un objeto.");
  }
  const unknown = Object.keys(body).filter((key) => !HEARTBEAT_KEYS.has(key));
  if (unknown.length > 0) {
    throw invalid(
      Object.fromEntries(unknown.map((key) => [key, "Campo desconocido."])),
      "El latido contiene campos desconocidos."
    );
  }

  const fields = {};
  if (typeof body.agent_id !== "string") fields.agent_id = "Se esperaba texto.";
  if (
    typeof body.hostname !== "string" ||
    body.hostname.trim().length < 1 ||
    body.hostname.length > 64
  ) {
    fields.hostname = "Longitud inválida (1..64).";
  }
  if (typeof body.ip !== "string" || body.ip.length > 45) {
    fields.ip = "Longitud inválida (0..45).";
  }
  if (!AGENT_STATES.has(body.state)) fields.state = "Estado inválido.";
  if (!AGENT_MODES.has(body.agent_mode)) fields.agent_mode = "Modo inválido.";
  if (typeof body.version !== "string" || !VERSION_PATTERN.test(body.version)) {
    fields.version = "Versión inválida.";
  }
  if (
    !Number.isInteger(body.uptime_seconds) ||
    body.uptime_seconds < 0 ||
    body.uptime_seconds > 1_000_000_000
  ) {
    fields.uptime_seconds = "Entero inválido (0..1000000000).";
  }
  if (typeof body.locked !== "boolean") fields.locked = "Se esperaba booleano.";

  const bad = uniqueFields(fields);
  if (bad) throw invalid(bad, "Datos del latido inválidos.");

  return {
    agentId: body.agent_id,
    hostname: body.hostname.trim(),
    ip: body.ip.trim(),
    state: body.state,
    agentMode: body.agent_mode,
    version: body.version,
    uptimeSeconds: body.uptime_seconds,
    locked: body.locked,
  };
}

function validateEnqueueBody(body) {
  if (!isPlainObject(body)) {
    throw invalid({ body: "Se esperaba un objeto." }, "El comando debe ser un objeto.");
  }
  const unknown = Object.keys(body).filter((key) => !ENQUEUE_KEYS.has(key));
  if (unknown.length > 0) {
    throw invalid(
      Object.fromEntries(unknown.map((key) => [key, "Campo desconocido."])),
      "El comando contiene campos desconocidos."
    );
  }

  const fields = {};
  const type = body.type;
  if (!COMMAND_TYPES.has(type)) fields.type = "Tipo de comando inválido.";

  let payload = {};
  if (type === "warning") {
    if (!isPlainObject(body.payload)) {
      fields.payload = "El aviso requiere payload.";
    } else {
      const warningKeys = Object.keys(body.payload).filter(
        (key) => !WARNING_PAYLOAD_KEYS.has(key)
      );
      if (warningKeys.length > 0) fields.payload = "El aviso solo acepta text y seconds.";
      const text = body.payload.text;
      const seconds = body.payload.seconds;
      if (typeof text !== "string" || text.trim().length < 1 || text.trim().length > 200) {
        fields["payload.text"] = "Longitud inválida (1..200).";
      }
      if (!Number.isInteger(seconds) || seconds < 1 || seconds > 120) {
        fields["payload.seconds"] = "Entero inválido (1..120).";
      }
      if (typeof text === "string" && Number.isInteger(seconds)) {
        payload = { text: text.trim(), seconds };
      }
    }
  } else if (body.payload !== undefined) {
    if (!isPlainObject(body.payload)) {
      fields.payload = "Se esperaba un objeto.";
    } else if (Object.keys(body.payload).length > 0) {
      fields.payload = "Solo el comando warning acepta payload.";
    }
  }

  let idempotencyKey;
  if (body.idempotency_key !== undefined) {
    if (
      typeof body.idempotency_key !== "string" ||
      !IDEMPOTENCY_PATTERN.test(body.idempotency_key)
    ) {
      fields.idempotency_key = "Formato inválido.";
    } else {
      idempotencyKey = body.idempotency_key;
    }
  }

  const bad = uniqueFields(fields);
  if (bad) throw invalid(bad, "Datos del comando inválidos.");

  return { type, payload, idempotencyKey };
}

function validateAckBody(body) {
  if (!isPlainObject(body)) {
    throw invalid({ body: "Se esperaba un objeto." }, "El acuse debe ser un objeto.");
  }
  const unknown = Object.keys(body).filter((key) => !ACK_KEYS.has(key));
  if (unknown.length > 0) {
    throw invalid(
      Object.fromEntries(unknown.map((key) => [key, "Campo desconocido."])),
      "El acuse contiene campos desconocidos."
    );
  }

  const fields = {};
  if (typeof body.agent_id !== "string") fields.agent_id = "Se esperaba texto.";
  if (body.status !== "acked" && body.status !== "failed") {
    fields.status = "Se esperaba acked o failed.";
  }
  if (body.detail !== undefined && (typeof body.detail !== "string" || body.detail.length > 200)) {
    fields.detail = "Longitud inválida (máx. 200).";
  }
  if (body.error !== undefined && (typeof body.error !== "string" || body.error.length > 200)) {
    fields.error = "Longitud inválida (máx. 200).";
  }

  const bad = uniqueFields(fields);
  if (bad) throw invalid(bad, "Datos del acuse inválidos.");

  return {
    agentId: body.agent_id,
    status: body.status,
    detail: typeof body.detail === "string" ? body.detail.trim() : null,
    error: typeof body.error === "string" ? body.error.trim() : null,
  };
}

function unregisteredSnapshot(agentId, note) {
  return {
    agent_id: agentId,
    registered: false,
    online: false,
    display_name: null,
    hostname: null,
    ip: null,
    state: null,
    locked: false,
    agent_mode: null,
    version: null,
    uptime_seconds: null,
    last_seen: null,
    last_seen_age_seconds: null,
    pending_commands: 0,
    commands: [],
    controls: {
      enabled: false,
      note,
      actions: PILOT_ACTIONS,
    },
    note,
  };
}

function isMissingTableError(error) {
  if (!(error instanceof Error)) return false;
  return /no such table: (pc_agents|pc_commands)/.test(error.message);
}

export function createAgentService({
  all,
  one,
  run,
  getDb,
  nowIso = () => new Date().toISOString(),
}) {
  function listAgents(now = new Date()) {
    const nowMs = now.getTime();
    const rows = all(
      `SELECT a.*,
              (SELECT COUNT(*) FROM pc_commands c
                WHERE c.pc_id = a.id AND c.status IN ('pending', 'sent')) AS pending_commands
         FROM pc_agents a
        ORDER BY a.created_at, a.id`
    );
    return rows.map((row) => publicAgent(row, nowMs));
  }

  function registerAgentRecord(body = {}) {
    let result;
    try {
      result = registerAgentSync(getDb(), {
        id: body.id,
        displayName: body.display_name ?? body.displayName,
        hostname: body.hostname,
        ip: body.ip,
        force: body.force === true,
      });
    } catch (error) {
      if (error && typeof error === "object" && error.status === 409) {
        throw new AgentError(409, "conflict", errorMessageOf(error), error.fields);
      }
      if (error && typeof error === "object" && error.status === 400) {
        throw new AgentError(400, "invalid_field", errorMessageOf(error), error.fields);
      }
      throw error;
    }
    const { token_hash: _tokenHash, ...agent } = result.agent;
    return {
      agent: { ...agent, locked: Boolean(agent.locked) },
      token: result.token,
    };
  }

  function sweepCommands(agentId, now) {
    const nowMs = now.getTime();
    const sentCutoff = new Date(
      nowMs - ACK_TIMEOUT_SECONDS * 1000
    ).toISOString();
    const pendingCutoff = new Date(
      nowMs - COMMAND_TTL_SECONDS * 1000
    ).toISOString();

    run(
      `UPDATE pc_commands
          SET status = 'failed', error = 'delivery_timeout'
        WHERE pc_id = ? AND status = 'sent' AND attempts >= ?
          AND delivered_at IS NOT NULL AND delivered_at <= ?`,
      agentId,
      MAX_ATTEMPTS,
      sentCutoff
    );
    run(
      `UPDATE pc_commands
          SET status = 'failed', error = 'expired'
        WHERE pc_id = ? AND status = 'pending' AND issued_at <= ?`,
      agentId,
      pendingCutoff
    );
  }

  function recordHeartbeat(token, body = {}, meta = {}, now = new Date()) {
    if (typeof token !== "string" || !TOKEN_PATTERN.test(token)) {
      throw new AgentError(401, "unauthorized", "Token de agente inválido.");
    }
    const tokenHash = hashAgentToken(token);
    const agent = one("SELECT * FROM pc_agents WHERE token_hash = ?", tokenHash);
    if (!agent || !verifyAgentToken(token, agent.token_hash)) {
      throw new AgentError(401, "unauthorized", "Token de agente inválido.");
    }

    const values = validateHeartbeatBody(body);
    if (values.agentId !== agent.id) {
      throw new AgentError(403, "agent_mismatch", "El agent_id no coincide con el token.");
    }

    let ip = values.ip;
    if (!isIpAddress(ip)) {
      ip = normalizeRemoteAddress(meta?.remoteAddress);
    }
    if (ip.length > 45) ip = ip.slice(0, 45);

    const iso = now.toISOString();
    run(
      `UPDATE pc_agents
          SET hostname = ?, ip = ?, state = ?, agent_mode = ?, version = ?,
              uptime_seconds = ?, locked = ?, last_seen = ?
        WHERE id = ?`,
      values.hostname,
      ip,
      values.state,
      values.agentMode,
      values.version,
      values.uptimeSeconds,
      values.locked ? 1 : 0,
      iso,
      agent.id
    );

    sweepCommands(agent.id, now);

    const redeliveryCutoff = new Date(
      now.getTime() - ACK_TIMEOUT_SECONDS * 1000
    ).toISOString();
    const rows = all(
      `SELECT * FROM pc_commands
        WHERE pc_id = ?
          AND (status = 'pending'
               OR (status = 'sent' AND attempts < ?
                   AND delivered_at IS NOT NULL AND delivered_at <= ?))
        ORDER BY issued_at, rowid
        LIMIT ?`,
      agent.id,
      MAX_ATTEMPTS,
      redeliveryCutoff,
      COMMANDS_PER_HEARTBEAT
    );

    const commands = rows.map((row) => {
      run(
        `UPDATE pc_commands
            SET status = 'sent', delivered_at = ?, attempts = attempts + 1
          WHERE id = ?`,
        iso,
        row.id
      );
      return {
        command_id: row.id,
        type: row.type,
        payload: parsePayload(row.payload),
        issued_at: row.issued_at,
        idempotency_key: row.idempotency_key,
        attempts: Number(row.attempts) + 1,
      };
    });

    return {
      ok: true,
      server_time: iso,
      online_timeout_seconds: ONLINE_TIMEOUT_SECONDS,
      commands,
    };
  }

  function enqueueCommand(agentId, body = {}, now = new Date()) {
    if (typeof agentId !== "string" || agentId.length === 0) {
      throw new AgentError(404, "not_found", "Agente no encontrado.");
    }
    const agent = one("SELECT id FROM pc_agents WHERE id = ?", agentId);
    if (!agent) throw new AgentError(404, "not_found", "Agente no encontrado.");

    sweepCommands(agentId, now);

    const values = validateEnqueueBody(body);
    const commandId = `cmd_${randomUUID().replace(/-/g, "")}`;
    const idempotencyKey =
      values.idempotencyKey ?? `${agentId}:${values.type}:${commandId}`;

    const existing = one(
      "SELECT * FROM pc_commands WHERE pc_id = ? AND idempotency_key = ?",
      agentId,
      idempotencyKey
    );
    if (existing) {
      return { replayed: true, command: publicCommand(existing) };
    }

    const inFlightRow = one(
      `SELECT COUNT(*) AS total FROM pc_commands
        WHERE pc_id = ? AND status IN ('pending', 'sent')`,
      agentId
    );
    if (Number(inFlightRow?.total ?? 0) >= MAX_IN_FLIGHT) {
      throw new AgentError(
        409,
        "too_many_pending",
        "Hay demasiados comandos pendientes para este agente."
      );
    }

    const iso = now.toISOString();
    run(
      `INSERT INTO pc_commands
         (id, pc_id, type, payload, status, issued_at, delivered_at, acked_at,
          error, attempts, idempotency_key)
       VALUES (?, ?, ?, ?, 'pending', ?, NULL, NULL, NULL, 0, ?)`,
      commandId,
      agentId,
      values.type,
      JSON.stringify(values.payload),
      iso,
      idempotencyKey
    );

    const row = one("SELECT * FROM pc_commands WHERE id = ?", commandId);
    return publicCommand(row);
  }

  function ackCommand(commandId, token, body = {}, now = new Date()) {
    if (typeof token !== "string" || !TOKEN_PATTERN.test(token)) {
      throw new AgentError(401, "unauthorized", "Token de agente inválido.");
    }
    const tokenHash = hashAgentToken(token);
    const agent = one("SELECT * FROM pc_agents WHERE token_hash = ?", tokenHash);
    if (!agent || !verifyAgentToken(token, agent.token_hash)) {
      throw new AgentError(401, "unauthorized", "Token de agente inválido.");
    }

    const command = one("SELECT * FROM pc_commands WHERE id = ?", commandId);
    if (!command || command.pc_id !== agent.id) {
      throw new AgentError(404, "not_found", "Comando no encontrado.");
    }

    const values = validateAckBody(body);
    if (values.agentId !== agent.id) {
      throw new AgentError(403, "agent_mismatch", "El agent_id no coincide con el token.");
    }

    if (command.status === "acked" || command.status === "failed") {
      if (command.status === values.status) {
        return { ok: true, command: publicCommand(command) };
      }
      throw new AgentError(409, "already_finished", "El comando ya tiene un estado final.");
    }

    const iso = now.toISOString();
    const errorText =
      values.status === "failed" ? values.error ?? values.detail ?? "failed" : null;
    run(
      `UPDATE pc_commands SET status = ?, acked_at = ?, error = ? WHERE id = ?`,
      values.status,
      iso,
      errorText,
      commandId
    );

    return {
      ok: true,
      command: publicCommand(one("SELECT * FROM pc_commands WHERE id = ?", commandId)),
    };
  }

  function pilotSnapshot(now = new Date()) {
    const agentId = process.env.NAC_PILOT_AGENT_ID ?? "DarioPC";
    const unregisteredNote = `Sin agente registrado. Registralo con npm run agent:register -- --id ${agentId} --display-name "${agentId}" --ip 192.168.1.8.`;

    let agent;
    try {
      agent = one("SELECT * FROM pc_agents WHERE id = ?", agentId);
    } catch (error) {
      if (isMissingTableError(error)) {
        return unregisteredSnapshot(agentId, MISSING_TABLE_NOTE);
      }
      throw error;
    }
    if (!agent) return unregisteredSnapshot(agentId, unregisteredNote);

    sweepCommands(agentId, now);

    const nowMs = now.getTime();
    const age = ageSeconds(agent.last_seen, nowMs);
    const online = age !== null && age <= ONLINE_TIMEOUT_SECONDS;
    const note = online ? ONLINE_NOTE : OFFLINE_NOTE;

    const commands = all(
      `SELECT * FROM pc_commands WHERE pc_id = ?
        ORDER BY issued_at DESC, rowid DESC LIMIT 5`,
      agentId
    ).map(publicCommand);
    const pendingRow = one(
      `SELECT COUNT(*) AS total FROM pc_commands
        WHERE pc_id = ? AND status IN ('pending', 'sent')`,
      agentId
    );

    return {
      agent_id: agent.id,
      registered: true,
      online,
      display_name: agent.display_name,
      hostname: agent.hostname,
      ip: agent.ip,
      state: agent.state,
      locked: Boolean(agent.locked),
      agent_mode: agent.agent_mode,
      version: agent.version,
      uptime_seconds: Number(agent.uptime_seconds),
      last_seen: agent.last_seen ?? null,
      last_seen_age_seconds: age,
      pending_commands: Number(pendingRow?.total ?? 0),
      commands,
      controls: {
        enabled: online,
        note,
        actions: PILOT_ACTIONS,
      },
      note,
    };
  }

  return {
    listAgents,
    registerAgentRecord,
    recordHeartbeat,
    enqueueCommand,
    ackCommand,
    pilotSnapshot,
    nowIso,
  };
}
