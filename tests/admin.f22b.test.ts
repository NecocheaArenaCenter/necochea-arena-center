import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, type TestDatabase } from "./helpers/test-db";

type CreatedUser = {
  id: string;
  username: string;
  full_name: string;
  phone: string;
  phone_display: string;
  phone_verified_at: string | null;
  role: string;
  is_demo: number;
  created_at: string;
};

type PendingWelcome = {
  profile_id: string;
  username: string;
  full_name: string;
  phone: string;
  phone_display: string;
  email: string | null;
  created_at: string;
  last_sent_at: string | null;
};

type WelcomeSend = {
  profile_id: string;
  username: string;
  full_name: string;
  phone: string;
  phone_display: string;
  email: string | null;
  link: string;
  message: string;
  sent_at: string;
  whatsapp_digits: string;
};

type AdminModule = {
  createUserRecord: (body: Record<string, unknown>) => CreatedUser;
  listPendingWelcomes: () => PendingWelcome[];
  sendWelcomeRecord: (id: string) => WelcomeSend;
  closeAdminDb: () => void;
};

let context: TestDatabase;
let admin: AdminModule;

const SITE_URL = "https://nac.example";
const PENDING_ID = "p-welcome-pending";

function statusOf(error: unknown): number | undefined {
  if (typeof error !== "object" || error === null || !("status" in error)) return undefined;
  const status = (error as { status?: unknown }).status;
  return typeof status === "number" ? status : undefined;
}

function caught(fn: () => unknown): unknown {
  try {
    fn();
  } catch (error) {
    return error;
  }
  return undefined;
}

function readSource(relative: string) {
  return readFileSync(fileURLToPath(new URL(`../${relative}`, import.meta.url)), "utf8");
}

beforeAll(async () => {
  context = await createTestDatabase();
  process.env.ADMIN_DB_PATH = context.dbPath;
  process.env.NEXT_PUBLIC_SITE_URL = SITE_URL;
  const specifier = new URL("../admin/server.mjs", import.meta.url).href;
  admin = (await import(/* @vite-ignore */ specifier)) as AdminModule;

  // Real signup shape: profile with a phone and an auth account, but no
  // phone_verified_at yet (the migration leaves public signups pending).
  await context.db.execute(
    `INSERT INTO profiles (id, username, full_name, phone, role, is_demo, created_at)
     VALUES (?, ?, ?, ?, 'user', 0, ?)`,
    [
      PENDING_ID,
      "welcome_pending",
      "Pendiente Uno",
      "+5492211234567",
      "2030-01-02T00:00:00.000Z",
    ]
  );
  await context.db.execute(
    `INSERT INTO auth_accounts (profile_id, email, password_hash, email_verified_at, created_at)
     VALUES (?, ?, ?, NULL, ?)`,
    [
      PENDING_ID,
      "pendiente@example.com",
      "scrypt$placeholder",
      "2030-01-02T00:00:00.000Z",
    ]
  );
});

afterAll(() => {
  admin.closeAdminDb();
  context.cleanup();
});

describe("F22B admin structured phone create", () => {
  it("stores the canonical phone and marks it verified", async () => {
    const user = admin.createUserRecord({
      username: "telefono_user",
      full_name: "Telefono User",
      phone_area: "2262",
      phone_number: "217319",
      email: "telefono@example.com",
      password: "secret123",
    });

    expect(user.phone).toBe("+5492262217319");
    expect(user.phone_display).toBe("+54 9 2262 217319");

    const stored = await context.db.execute({
      sql: "SELECT phone, phone_verified_at FROM profiles WHERE id = ?",
      args: [user.id],
    });
    const row = stored.rows[0];
    expect(row.phone).toBe("+5492262217319");
    expect(typeof row.phone_verified_at).toBe("string");
    expect(row.phone_verified_at).not.toBeNull();
    expect(user.phone_verified_at).toBe(row.phone_verified_at);
  });

  it("rejects an incomplete structured phone with a per-field 400", () => {
    const error = caught(() =>
      admin.createUserRecord({
        username: "telefono_malo",
        full_name: "Telefono Malo",
        phone_area: "2262",
        phone_number: "123",
        email: "malo@example.com",
        password: "secret123",
      })
    );
    expect(statusOf(error)).toBe(400);
    const fields = (error as { fields?: Record<string, string> }).fields ?? {};
    expect(fields.phone).toBeTruthy();
  });
});

describe("F22B pending welcome counter", () => {
  it("lists unverified real accounts with the display phone", () => {
    const pending = admin.listPendingWelcomes();
    const row = pending.find((item) => item.profile_id === PENDING_ID);
    expect(row).toBeTruthy();
    expect(row?.phone_display).toBe("+54 9 221 1234567");
    expect(row?.last_sent_at).toBeNull();
  });

  it("does not list admin-created users (already verified)", () => {
    const pending = admin.listPendingWelcomes();
    expect(pending.some((item) => item.username === "telefono_user")).toBe(false);
  });
});

describe("F22B assisted WhatsApp welcome send", () => {
  it("creates a single-use link and records the send", async () => {
    const result = admin.sendWelcomeRecord(PENDING_ID);
    expect(result.link.startsWith(SITE_URL + "/auth/welcome?token=")).toBe(true);
    expect(result.message.includes(result.link)).toBe(true);
    expect(result.whatsapp_digits).toBe("5492211234567");
    expect(result.phone_display).toBe("+54 9 221 1234567");

    const tokens = await context.db.execute({
      sql: "SELECT id, sent_at, used_at FROM welcome_tokens WHERE profile_id = ? ORDER BY rowid",
      args: [PENDING_ID],
    });
    expect(tokens.rows).toHaveLength(1);
    expect(tokens.rows[0].sent_at).not.toBeNull();
    expect(tokens.rows[0].used_at).toBeNull();

    const pending = admin.listPendingWelcomes();
    const row = pending.find((item) => item.profile_id === PENDING_ID);
    expect(row?.last_sent_at).not.toBeNull();
  });

  it("rotates the token on resend, invalidating the previous one", async () => {
    admin.sendWelcomeRecord(PENDING_ID);

    const tokens = await context.db.execute({
      sql: "SELECT id, used_at FROM welcome_tokens WHERE profile_id = ? ORDER BY rowid",
      args: [PENDING_ID],
    });
    expect(tokens.rows).toHaveLength(2);
    expect(tokens.rows[0].used_at).not.toBeNull();
    expect(tokens.rows[1].used_at).toBeNull();
  });

  it("rejects an already-verified profile with 409", () => {
    const created = admin.createUserRecord({
      username: "verificado_user",
      full_name: "Verificado User",
      phone_area: "221",
      phone_number: "1234567",
      email: "verificado@example.com",
      password: "secret123",
    });
    const error = caught(() => admin.sendWelcomeRecord(created.id));
    expect(statusOf(error)).toBe(409);
  });

  it("rejects an unknown profile with 404", () => {
    const error = caught(() => admin.sendWelcomeRecord("no-existe"));
    expect(statusOf(error)).toBe(404);
  });

  it("rejects a real profile without credentials with 404", () => {
    // p-test-org is a seeded real profile but has no auth_accounts row.
    const error = caught(() => admin.sendWelcomeRecord("p-test-org"));
    expect(statusOf(error)).toBe(404);
  });
});

describe("F22B source wiring", () => {
  it("exposes the pending and send endpoints in the admin server", () => {
    const server = readSource("admin/server.mjs");
    expect(server.includes("/api/welcome/pending")).toBe(true);
    expect(server.includes("sendWelcomeRecord")).toBe(true);
  });

  it("wires the dashboard KPI and the welcome modal", () => {
    const dashboard = readSource("admin/src/screens/Dashboard.tsx");
    expect(dashboard.includes("fetchPendingWelcomes")).toBe(true);
    expect(dashboard.includes("WelcomePendingModal")).toBe(true);

    const modal = readSource("admin/src/components/WelcomePendingModal.tsx");
    expect(modal.includes("../whatsapp")).toBe(true);
    expect(modal.includes("openWhatsApp")).toBe(true);
    expect(modal.includes("Enviar bienvenida")).toBe(true);

    const whatsapp = readSource("admin/src/whatsapp.ts");
    expect(whatsapp.includes("web.whatsapp.com")).toBe(true);

    const createUser = readSource("admin/src/components/CreateUserModal.tsx");
    expect(createUser.includes("phone_area")).toBe(true);
  });
});
