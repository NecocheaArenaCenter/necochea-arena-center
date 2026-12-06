import { once } from "node:events";
import type { Server } from "node:http";
import { request as nodeHttpRequest } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hashAgentToken, verifyAgentToken } from "../lib/pc-agent/registry.mjs";
import {
  createTestDatabase,
  registerTestAgent,
  type TestDatabase,
} from "./helpers/test-db";

type AgentListRow = {
  id: string;
  display_name: string;
  hostname: string;
  ip: string;
  agent_mode: string;
  state: string;
  locked: boolean;
  version: string;
  uptime_seconds: number;
  last_seen: string | null;
  online: boolean;
  last_seen_age_seconds: number | null;
  pending_commands: number;
  created_at: string;
};

type CommandView = {
  id: string;
  pc_id: string;
  type: string;
  payload: Record<string, unknown>;
  status: string;
  issued_at: string;
  delivered_at: string | null;
  acked_at: string | null;
  error: string | null;
  attempts: number;
  idempotency_key: string;
};

type HeartbeatCommand = {
  command_id: string;
  type: string;
  payload: Record<string, unknown>;
  issued_at: string;
  idempotency_key: string;
  attempts: number;
};

type HeartbeatResult = {
  ok: boolean;
  server_time: string;
  online_timeout_seconds: number;
  commands: HeartbeatCommand[];
};

type PilotSnapshot = {
  agent_id: string;
  registered: boolean;
  online: boolean;
  display_name: string | null;
  last_seen_age_seconds: number | null;
  pending_commands: number;
  commands: CommandView[];
  controls: { enabled: boolean; note: string; actions: Array<{ id: string; label: string }> };
  note: string;
};

type PcsPayload = {
  source: string;
  agent: { mode: string };
  pilot: PilotSnapshot;
  boxes: unknown[];
};

type EnqueueResult = CommandView | { replayed: true; command: CommandView };

type RegisterResult = {
  agent: Record<string, unknown>;
  token: string;
};

type AgentErrorLike = {
  status?: number;
  code?: string;
  fields?: Record<string, string>;
};

type AdminModule = {
  listAgents: (now?: Date) => AgentListRow[];
  registerAgentRecord: (body: Record<string, unknown>) => RegisterResult;
  enqueueAgentCommand: (
    agentId: string,
    body: Record<string, unknown>,
    now?: Date
  ) => EnqueueResult;
  recordAgentHeartbeat: (
    token: string,
    body: Record<string, unknown>,
    meta?: { remoteAddress?: string },
    now?: Date
  ) => HeartbeatResult;
  ackAgentCommand: (
    commandId: string,
    token: string,
    body: Record<string, unknown>,
    now?: Date
  ) => { ok: boolean; command: CommandView };
  pilotSnapshot: (now?: Date) => PilotSnapshot;
  pcsOverview: (date: string, now?: Date) => PcsPayload;
  startAgentServer: (options?: { host?: string; port?: number }) => Server;
  stopAgentServer: () => Promise<void>;
  startAdminServer: (options?: { host?: string; port?: number }) => Server;
  stopAdminServer: () => Promise<void>;
  closeAdminDb: () => void;
};

let context: TestDatabase;
let admin: AdminModule;

const TOKEN = "a".repeat(64);
const NOW = new Date("2035-01-01T12:00:00.000Z");

function at(offsetSeconds: number): Date {
  return new Date(NOW.getTime() + offsetSeconds * 1000);
}

function heartbeatBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    agent_id: "DarioPC",
    hostname: "DarioPC",
    ip: "192.168.1.8",
    state: "idle",
    agent_mode: "tray",
    version: "0.1.0",
    uptime_seconds: 120,
    locked: false,
    ...overrides,
  };
}

function caught(fn: () => unknown): unknown {
  try {
    fn();
  } catch (error) {
    return error;
  }
  return undefined;
}

function expectAgentError(
  fn: () => unknown,
  status: number,
  code: string
): AgentErrorLike {
  const error = caught(fn);
  expect(error).toBeInstanceOf(Error);
  const typed = error as AgentErrorLike;
  expect(typed.status).toBe(status);
  expect(typed.code).toBe(code);
  return typed;
}

function findAgent(rows: AgentListRow[], id: string): AgentListRow {
  const row = rows.find((item) => item.id === id);
  if (!row) throw new Error(`Agent ${id} not found`);
  return row;
}

function findCommand(commands: CommandView[], id: string): CommandView {
  const command = commands.find((item) => item.id === id);
  if (!command) throw new Error(`Command ${id} not found`);
  return command;
}

type RawResponse = {
  status: number;
  json: Record<string, unknown>;
};

function rawRequest(options: {
  port: number;
  method: string;
  path: string;
  headers?: Record<string, string>;
  body?: string;
}): Promise<RawResponse> {
  return new Promise((resolve, reject) => {
    const request = nodeHttpRequest(
      {
        host: "127.0.0.1",
        port: options.port,
        method: options.method,
        path: options.path,
        headers: options.headers,
      },
      (response) => {
        const chunks: Buffer[] = [];
        response.on("data", (chunk: Buffer) => chunks.push(chunk));
        response.on("end", () => {
          const raw = Buffer.concat(chunks).toString("utf8");
          let json: Record<string, unknown> = {};
          try {
            json = raw.length > 0 ? (JSON.parse(raw) as Record<string, unknown>) : {};
          } catch {
            json = { raw };
          }
          resolve({ status: response.statusCode ?? 0, json });
        });
      }
    );
    request.on("error", reject);
    if (options.body !== undefined) request.write(options.body);
    request.end();
  });
}

function serverPort(server: Server): number {
  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("Server did not expose a TCP address");
  }
  return address.port;
}

async function agentBaseUrl(): Promise<string> {
  const server = admin.startAgentServer({ host: "127.0.0.1", port: 0 });
  if (!server.listening) await once(server, "listening");
  return `http://127.0.0.1:${serverPort(server)}`;
}

beforeAll(async () => {
  context = await createTestDatabase();
  process.env.ADMIN_DB_PATH = context.dbPath;
  const specifier = new URL("../admin/server.mjs", import.meta.url).href;
  admin = (await import(/* @vite-ignore */ specifier)) as AdminModule;
});

afterAll(async () => {
  await admin.stopAdminServer();
  await admin.stopAgentServer();
  admin.closeAdminDb();
  context.cleanup();
});

describe("F19 agent tokens", () => {
  it("hashes deterministically and verifies only matching tokens", () => {
    const hash = hashAgentToken(TOKEN);
    expect(hash).toBe(hashAgentToken(TOKEN));
    expect(hash).toHaveLength(64);
    expect(verifyAgentToken(TOKEN, hash)).toBe(true);
    expect(verifyAgentToken("b".repeat(64), hash)).toBe(false);
    expect(verifyAgentToken("a".repeat(61), hash)).toBe(false);
    expect(verifyAgentToken("z".repeat(64), hash)).toBe(false);
  });
});

describe("F19 agent registry", () => {
  it("registers and lists agents without exposing token_hash", () => {
    const result = admin.registerAgentRecord({
      id: "RegAgent",
      display_name: "Reg Agent",
      hostname: "REG-PC",
      ip: "192.168.1.9",
    });
    expect(result.token).toMatch(/^[0-9a-f]{64}$/);
    expect(result.agent).not.toHaveProperty("token_hash");

    const row = findAgent(admin.listAgents(NOW), "RegAgent");
    expect(row.display_name).toBe("Reg Agent");
    expect(row.online).toBe(false);
    expect(row.pending_commands).toBe(0);
    expect(JSON.stringify(row)).not.toContain("token_hash");

    const error = expectAgentError(
      () => admin.registerAgentRecord({ id: "RegAgent", display_name: "Again" }),
      409,
      "conflict"
    );
    expect(error.fields).toEqual({ id: "RegAgent" });
  });

  it("force rotation updates metadata and resets state while rotating the token", () => {
    const first = admin.registerAgentRecord({
      id: "ForcePC",
      display_name: "Viejo",
      hostname: "OLD",
      ip: "192.168.1.20",
    });
    admin.recordAgentHeartbeat(
      first.token,
      heartbeatBody({
        agent_id: "ForcePC",
        hostname: "OLD",
        ip: "192.168.1.20",
        state: "locked",
        locked: true,
      }),
      {},
      NOW
    );

    const forced = admin.registerAgentRecord({
      id: "ForcePC",
      display_name: "Nuevo",
      hostname: "NEW",
      ip: "192.168.1.21",
      force: true,
    });
    expect(forced.token).not.toBe(first.token);

    const row = findAgent(admin.listAgents(NOW), "ForcePC");
    expect(row.display_name).toBe("Nuevo");
    expect(row.hostname).toBe("NEW");
    expect(row.ip).toBe("192.168.1.21");
    expect(row.state).toBe("idle");
    expect(row.locked).toBe(false);
    expect(row.last_seen).toBeNull();

    expectAgentError(
      () =>
        admin.recordAgentHeartbeat(
          first.token,
          heartbeatBody({ agent_id: "ForcePC" }),
          {},
          NOW
        ),
      401,
      "unauthorized"
    );
    expect(
      admin.recordAgentHeartbeat(
        forced.token,
        heartbeatBody({ agent_id: "ForcePC" }),
        {},
        NOW
      ).ok
    ).toBe(true);
  });
});

describe("F19 heartbeats", () => {
  it("updates fields and respects the 15 s online boundary", async () => {
    await registerTestAgent(context.db, { token: TOKEN });
    const result = admin.recordAgentHeartbeat(
      TOKEN,
      heartbeatBody({ state: "locked", locked: true, version: "1.2.3", uptime_seconds: 99 }),
      { remoteAddress: "192.168.1.8" },
      NOW
    );
    expect(result.ok).toBe(true);
    expect(result.online_timeout_seconds).toBe(15);

    const fresh = findAgent(admin.listAgents(NOW), "DarioPC");
    expect(fresh.state).toBe("locked");
    expect(fresh.locked).toBe(true);
    expect(fresh.version).toBe("1.2.3");
    expect(fresh.uptime_seconds).toBe(99);
    expect(fresh.online).toBe(true);

    expect(findAgent(admin.listAgents(at(14)), "DarioPC").online).toBe(true);
    expect(findAgent(admin.listAgents(at(16)), "DarioPC").online).toBe(false);
  });

  it("rejects unknown tokens and mismatched agent ids", () => {
    expectAgentError(
      () => admin.recordAgentHeartbeat("f".repeat(64), heartbeatBody(), {}, NOW),
      401,
      "unauthorized"
    );
    expectAgentError(
      () => admin.recordAgentHeartbeat("a".repeat(61), heartbeatBody(), {}, NOW),
      401,
      "unauthorized"
    );
    expectAgentError(
      () => admin.recordAgentHeartbeat(TOKEN, heartbeatBody({ agent_id: "Otro" }), {}, NOW),
      403,
      "agent_mismatch"
    );
  });
});

describe("F19 command queue", () => {
  it("queues, delivers and acknowledges a command", () => {
    const created = admin.enqueueAgentCommand("DarioPC", { type: "lock" }, NOW);
    expect("replayed" in created).toBe(false);
    const command = created as CommandView;
    expect(command.status).toBe("pending");

    const heartbeat = admin.recordAgentHeartbeat(TOKEN, heartbeatBody(), {}, at(1));
    const delivered = heartbeat.commands.find((item) => item.command_id === command.id);
    expect(delivered).toBeDefined();
    expect(delivered?.attempts).toBe(1);
    expect(delivered?.payload).toEqual({});

    const ack = admin.ackAgentCommand(
      command.id,
      TOKEN,
      { agent_id: "DarioPC", status: "acked" },
      at(2)
    );
    expect(ack.command.status).toBe("acked");
    expect(ack.command.error).toBeNull();

    const repeat = admin.ackAgentCommand(
      command.id,
      TOKEN,
      { agent_id: "DarioPC", status: "acked" },
      at(3)
    );
    expect(repeat.command.status).toBe("acked");

    expectAgentError(
      () =>
        admin.ackAgentCommand(
          command.id,
          TOKEN,
          { agent_id: "DarioPC", status: "failed" },
          at(4)
        ),
      409,
      "already_finished"
    );
  });

  it("redelivers twice then fails with delivery_timeout, and expires old pending commands", () => {
    const created = admin.enqueueAgentCommand("DarioPC", { type: "ping" }, NOW);
    if ("replayed" in created) throw new Error("unexpected replay");
    const command = created;

    admin.recordAgentHeartbeat(TOKEN, heartbeatBody(), {}, at(1));
    const second = admin.recordAgentHeartbeat(TOKEN, heartbeatBody(), {}, at(16));
    expect(second.commands.find((item) => item.command_id === command.id)?.attempts).toBe(2);
    const third = admin.recordAgentHeartbeat(TOKEN, heartbeatBody(), {}, at(32));
    expect(third.commands.find((item) => item.command_id === command.id)?.attempts).toBe(3);

    admin.recordAgentHeartbeat(TOKEN, heartbeatBody(), {}, at(48));
    const timedOut = findCommand(admin.pilotSnapshot(at(48)).commands, command.id);
    expect(timedOut.status).toBe("failed");
    expect(timedOut.error).toBe("delivery_timeout");

    const expired = admin.enqueueAgentCommand("DarioPC", { type: "status" }, at(0));
    if ("replayed" in expired) throw new Error("unexpected replay");
    admin.recordAgentHeartbeat(TOKEN, heartbeatBody(), {}, at(121));
    const expiredCommand = findCommand(admin.pilotSnapshot(at(121)).commands, expired.id);
    expect(expiredCommand.status).toBe("failed");
    expect(expiredCommand.error).toBe("expired");
  });

  it("validates command bodies with field details", () => {
    const tooLong = expectAgentError(
      () =>
        admin.enqueueAgentCommand(
          "DarioPC",
          { type: "warning", payload: { text: "x".repeat(201), seconds: 5 } }
        ),
      400,
      "invalid_field"
    );
    expect(tooLong.fields?.["payload.text"]).toBeDefined();

    const zeroSeconds = expectAgentError(
      () =>
        admin.enqueueAgentCommand(
          "DarioPC",
          { type: "warning", payload: { text: "Hola", seconds: 0 } }
        ),
      400,
      "invalid_field"
    );
    expect(zeroSeconds.fields?.["payload.seconds"]).toBeDefined();

    const tooManySeconds = expectAgentError(
      () =>
        admin.enqueueAgentCommand(
          "DarioPC",
          { type: "warning", payload: { text: "Hola", seconds: 121 } }
        ),
      400,
      "invalid_field"
    );
    expect(tooManySeconds.fields?.["payload.seconds"]).toBeDefined();

    const unknownType = expectAgentError(
      () => admin.enqueueAgentCommand("DarioPC", { type: "nope" }),
      400,
      "invalid_field"
    );
    expect(unknownType.fields?.type).toBeDefined();

    const payloadOnLock = expectAgentError(
      () => admin.enqueueAgentCommand("DarioPC", { type: "lock", payload: { foo: 1 } }),
      400,
      "invalid_field"
    );
    expect(payloadOnLock.fields?.payload).toBeDefined();
  });

  it("rejects acking another agent's command", async () => {
    await registerTestAgent(context.db, {
      id: "OtherPC",
      displayName: "OtherPC",
      hostname: "OTHER",
      ip: "192.168.1.31",
      token: "d".repeat(64),
    });
    const queued = admin.enqueueAgentCommand("OtherPC", { type: "ping" }, NOW);
    if ("replayed" in queued) throw new Error("unexpected replay");

    expectAgentError(
      () =>
        admin.ackAgentCommand(
          queued.id,
          TOKEN,
          { agent_id: "DarioPC", status: "acked" },
          NOW
        ),
      404,
      "not_found"
    );
  });

  it("caps in-flight commands and expires old pending rows on enqueue", async () => {
    await registerTestAgent(context.db, {
      id: "FloodPC",
      displayName: "FloodPC",
      hostname: "FLOOD",
      ip: "192.168.1.30",
      token: "e".repeat(64),
    });

    for (let index = 0; index < 20; index += 1) {
      const queued = admin.enqueueAgentCommand("FloodPC", { type: "ping" }, NOW);
      if ("replayed" in queued) throw new Error("unexpected replay");
    }

    expectAgentError(
      () => admin.enqueueAgentCommand("FloodPC", { type: "ping" }, at(1)),
      409,
      "too_many_pending"
    );

    const accepted = admin.enqueueAgentCommand("FloodPC", { type: "ping" }, at(130));
    expect("replayed" in accepted).toBe(false);
    expect(findAgent(admin.listAgents(at(130)), "FloodPC").pending_commands).toBe(1);
  });
});

describe("F19 agent HTTP listener", () => {
  it("serves health, heartbeats and acks with bearer auth", async () => {
    const server = admin.startAgentServer({ host: "127.0.0.1", port: 0 });
    if (!server.listening) await once(server, "listening");
    const address = server.address();
    if (address === null || typeof address === "string") {
      throw new Error("Agent server did not expose a TCP address");
    }
    const base = `http://127.0.0.1:${address.port}`;

    const health = await fetch(`${base}/agent/health`);
    expect(health.status).toBe(200);
    const healthBody = (await health.json()) as Record<string, unknown>;
    expect(healthBody.service).toBe("nac-agent-api");
    expect(healthBody.version).toBe("f19");

    const anonymous = await fetch(`${base}/agent/heartbeat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(heartbeatBody()),
    });
    expect(anonymous.status).toBe(401);

    const wrong = await fetch(`${base}/agent/heartbeat`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${"f".repeat(64)}`,
      },
      body: JSON.stringify(heartbeatBody()),
    });
    expect(wrong.status).toBe(401);

    const queued = admin.enqueueAgentCommand("DarioPC", { type: "ping" });
    if ("replayed" in queued) throw new Error("unexpected replay");

    const heartbeat = await fetch(`${base}/agent/heartbeat`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${TOKEN}`,
      },
      body: JSON.stringify(heartbeatBody()),
    });
    expect(heartbeat.status).toBe(200);
    const heartbeatResult = (await heartbeat.json()) as HeartbeatResult;
    const delivered = heartbeatResult.commands.find(
      (item) => item.command_id === queued.id
    );
    expect(delivered).toBeDefined();

    const ack = await fetch(`${base}/agent/commands/${queued.id}/ack`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${TOKEN}`,
      },
      body: JSON.stringify({ agent_id: "DarioPC", status: "acked" }),
    });
    expect(ack.status).toBe(200);
    const ackBody = (await ack.json()) as { ok: boolean; command: CommandView };
    expect(ackBody.ok).toBe(true);
    expect(ackBody.command.status).toBe("acked");
  });

  it("rejects heartbeats larger than 16 KB with payload_too_large", async () => {
    const base = await agentBaseUrl();
    const oversized = JSON.stringify({
      ...heartbeatBody(),
      hostname: "x".repeat(17_000),
    });
    const response = await fetch(`${base}/agent/heartbeat`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${TOKEN}`,
      },
      body: oversized,
    });
    expect(response.status).toBe(413);
    const payload = (await response.json()) as Record<string, unknown>;
    expect(payload.code).toBe("payload_too_large");
  });
});

describe("F19 loopback admin CSRF guard", () => {
  it("requires a loopback Host and JSON Content-Type on POSTs", async () => {
    const server = admin.startAdminServer({ host: "127.0.0.1", port: 0 });
    if (!server.listening) await once(server, "listening");
    const port = serverPort(server);

    const created = await rawRequest({
      port,
      method: "POST",
      path: "/api/agents",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: "CsrfAgent", display_name: "CSRF Agent" }),
    });
    expect(created.status).toBe(201);
    expect(typeof created.json.token).toBe("string");

    const textPlain = await rawRequest({
      port,
      method: "POST",
      path: "/api/agents",
      headers: { "Content-Type": "text/plain" },
      body: JSON.stringify({ id: "CsrfText", display_name: "CSRF Text" }),
    });
    expect(textPlain.status).toBe(415);
    expect(textPlain.json.code).toBe("unsupported_media_type");

    const foreign = await rawRequest({
      port,
      method: "GET",
      path: "/api/health",
      headers: { Host: "evil.example" },
    });
    expect(foreign.status).toBe(403);
    expect(foreign.json.code).toBe("forbidden_host");

    const loopbackHost = await rawRequest({
      port,
      method: "POST",
      path: "/api/agents",
      headers: {
        Host: `127.0.0.1:${port}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ id: "CsrfLoop", display_name: "CSRF Loop" }),
    });
    expect(loopbackHost.status).toBe(201);
  });
});

describe("F19 pilot snapshot inside /api/pcs", () => {
  it("reports unregistered first and then the online pilot with its command", async () => {
    await context.db.execute("DELETE FROM pc_commands");
    await context.db.execute("DELETE FROM pc_agents");

    const before = admin.pcsOverview("2035-01-02", NOW);
    expect(before.source).toBe("demo");
    expect(before.agent.mode).toBe("not_configured");
    expect(before.boxes).toHaveLength(12);
    expect(before.pilot.registered).toBe(false);
    expect(before.pilot.online).toBe(false);
    expect(before.pilot.controls.enabled).toBe(false);

    await registerTestAgent(context.db, { token: TOKEN });
    const queued = admin.enqueueAgentCommand("DarioPC", { type: "ping" }, NOW);
    if ("replayed" in queued) throw new Error("unexpected replay");
    admin.recordAgentHeartbeat(TOKEN, heartbeatBody(), {}, NOW);

    const after = admin.pcsOverview("2035-01-02", NOW);
    expect(after.pilot.registered).toBe(true);
    expect(after.pilot.online).toBe(true);
    expect(after.pilot.controls.enabled).toBe(true);
    expect(findCommand(after.pilot.commands, queued.id).status).toBe("sent");
  });
});
