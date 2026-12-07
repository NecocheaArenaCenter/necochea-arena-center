import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { DatabaseClient } from "../lib/db/driver";
import { createPasswordHash } from "../lib/auth/password";
import {
  DEFAULT_SITE_URL,
  WELCOME_FALLBACK_BODY,
  WELCOME_TTL_HOURS,
  buildWelcomeLink,
  createWelcomeToken,
  hashWelcomeToken,
  renderWelcomeBody,
  resolveSiteUrl,
} from "../lib/auth/welcome-token.mjs";
import { consumeWelcomeToken } from "../lib/auth/welcome";
import {
  formatPhoneDisplay,
  normalizePhoneParts,
  splitStoredPhone,
} from "../lib/messages/phone.mjs";
import { createTestDatabase, type TestDatabase } from "./helpers/test-db";
import { GET } from "../app/auth/callback/route";

const dbRef = vi.hoisted(() => ({ db: null as DatabaseClient | null }));
const createSessionMock = vi.hoisted(() => vi.fn());
const consumeEmailVerificationTokenMock = vi.hoisted(() => vi.fn());

vi.mock("@/lib/db/client", () => ({
  getDatabase: () => dbRef.db,
}));

vi.mock("@/lib/auth/session", () => ({
  createSession: createSessionMock,
  consumeEmailVerificationToken: consumeEmailVerificationTokenMock,
}));

const CREATED_AT = "2030-01-01T00:00:00.000Z";

let context: TestDatabase;

async function insertPendingAccount(
  suffix: string
): Promise<{ profileId: string; username: string; email: string }> {
  const profileId = `p-f22b-${suffix}`;
  const username = `f22b_${suffix}`;
  const email = `f22b_${suffix}@example.com`;

  await context.db.execute(
    `INSERT INTO profiles (id, username, full_name, phone, role, is_demo, created_at)
     VALUES (?, ?, ?, ?, 'user', 0, ?)`,
    [profileId, username, `F22B ${suffix}`, "+5492262217319", CREATED_AT]
  );
  await context.db.execute(
    `INSERT INTO auth_accounts
       (profile_id, email, password_hash, email_verified_at, must_change_password, created_at)
     VALUES (?, ?, ?, NULL, 0, ?)`,
    [profileId, email, await createPasswordHash("oldpass123"), CREATED_AT]
  );

  return { profileId, username, email };
}

async function insertWelcomeToken(profileId: string, token = createWelcomeToken()) {
  await context.db.execute(
    `INSERT INTO welcome_tokens
       (id, profile_id, token_hash, expires_at, used_at, sent_at, created_at)
     VALUES (?, ?, ?, ?, NULL, NULL, ?)`,
    [token.id, profileId, token.tokenHash, token.expiresAt, token.createdAt]
  );
  return token;
}

async function profileRow(profileId: string) {
  const result = await context.db.execute({
    sql: "SELECT phone_verified_at FROM profiles WHERE id = ?",
    args: [profileId],
  });
  return result.rows[0];
}

async function accountRow(profileId: string) {
  const result = await context.db.execute({
    sql: "SELECT email_verified_at FROM auth_accounts WHERE profile_id = ?",
    args: [profileId],
  });
  return result.rows[0];
}

beforeAll(async () => {
  context = await createTestDatabase();
  dbRef.db = context.db;
});

afterAll(() => {
  context.cleanup();
});

beforeEach(() => {
  createSessionMock.mockClear();
  consumeEmailVerificationTokenMock.mockReset();
  consumeEmailVerificationTokenMock.mockResolvedValue(null);
});

describe("F22B phone helpers", () => {
  it("normalizes area plus number and splits the stored value back", () => {
    const stored = normalizePhoneParts("2262", "217319");
    expect(stored).toBe("+5492262217319");

    const parts = splitStoredPhone(stored);
    expect(parts).toMatchObject({ area: "2262", number: "217319" });

    expect(normalizePhoneParts("", "")).toBeNull();
    expect(splitStoredPhone("no es un telefono")).toBeNull();
  });

  it("formats the stored value for display", () => {
    expect(formatPhoneDisplay("+5492262217319")).toBe("+54 9 2262 217319");
  });
});

describe("F22B welcome token helpers", () => {
  it("creates distinct single-use tokens with a seven day TTL", () => {
    const now = new Date("2032-01-01T10:00:00.000Z");
    const first = createWelcomeToken(now);
    const second = createWelcomeToken(now);

    expect(first.token).not.toBe(second.token);
    expect(first.id).not.toBe(second.id);
    expect(first.tokenHash).not.toBe(second.tokenHash);
    expect(first.tokenHash).toBe(hashWelcomeToken(first.token));
    expect(first.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(first.tokenHash).not.toBe(first.token);
    expect(first.createdAt).toBe(now.toISOString());
    expect(Date.parse(first.expiresAt)).toBe(
      now.getTime() + WELCOME_TTL_HOURS * 60 * 60 * 1000
    );
  });

  it("builds an absolute callback link and renders the template body", () => {
    const link = buildWelcomeLink("https://nac.example", "tok en/with+chars");
    expect(link.startsWith("https://nac.example/auth/callback?token=")).toBe(true);
    expect(new URL(link).searchParams.get("token")).toBe("tok en/with+chars");

    expect(renderWelcomeBody("Hola {link}", "https://nac.example/x")).toBe(
      "Hola https://nac.example/x"
    );
    expect(renderWelcomeBody("", "https://nac.example/x")).toBe(
      WELCOME_FALLBACK_BODY.split("{link}").join("https://nac.example/x")
    );
    // "$" sequences in the link must not be treated as replacement patterns.
    expect(renderWelcomeBody("{link}", "https://nac.example/$1")).toBe(
      "https://nac.example/$1"
    );
  });

  it("resolves a usable site URL and falls back to the local default", () => {
    expect(resolveSiteUrl("  https://nac.example  ")).toBe("https://nac.example");
    expect(resolveSiteUrl("not a url")).toBe(DEFAULT_SITE_URL);
    expect(resolveSiteUrl("ftp://nac.example")).toBe(DEFAULT_SITE_URL);
    expect(resolveSiteUrl("")).toBe(DEFAULT_SITE_URL);
    expect(resolveSiteUrl(undefined)).toBe(DEFAULT_SITE_URL);
  });

  it("adds the pending phone column, the welcome table and the catalog template", async () => {
    const columns = await context.db.execute({
      sql: "SELECT name FROM pragma_table_info('profiles')",
    });
    expect(columns.rows.map((row) => String(row.name))).toContain("phone_verified_at");

    const indexes = await context.db.execute({
      sql: "SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'welcome_tokens'",
    });
    const names = indexes.rows.map((row) => String(row.name));
    expect(names).toContain("welcome_tokens_profile_idx");
    expect(names).toContain("welcome_tokens_hash_idx");

    const template = await context.db.execute({
      sql: "SELECT key, channel, body FROM message_templates WHERE key = 'bienvenida'",
    });
    expect(template.rows).toHaveLength(1);
    expect(template.rows[0].channel).toBe("copy");
    expect(String(template.rows[0].body)).toContain("{link}");
  });
});

describe("F22B consumeWelcomeToken", () => {
  it("activates the pending phone and email once", async () => {
    const account = await insertPendingAccount("consume");
    const now = new Date("2032-02-01T12:00:00.000Z");
    const token = await insertWelcomeToken(
      account.profileId,
      createWelcomeToken(new Date(now.getTime() - 60 * 60 * 1000))
    );

    const result = await consumeWelcomeToken(context.db, token.token, now);
    expect(result).toEqual({ profileId: account.profileId, mustChangePassword: false });

    expect((await profileRow(account.profileId)).phone_verified_at).toBe(now.toISOString());
    expect((await accountRow(account.profileId)).email_verified_at).toBe(now.toISOString());

    const stored = await context.db.execute({
      sql: "SELECT used_at FROM welcome_tokens WHERE id = ?",
      args: [token.id],
    });
    expect(stored.rows[0]?.used_at).toBe(now.toISOString());

    expect(await consumeWelcomeToken(context.db, token.token, now)).toBeNull();
  });

  it("rejects and deletes an expired token", async () => {
    const account = await insertPendingAccount("expired");
    const longAgo = new Date("2032-03-01T12:00:00.000Z");
    const token = createWelcomeToken(longAgo);
    await insertWelcomeToken(account.profileId, token);

    const later = new Date(
      longAgo.getTime() + (WELCOME_TTL_HOURS + 1) * 60 * 60 * 1000
    );
    expect(await consumeWelcomeToken(context.db, token.token, later)).toBeNull();

    const stored = await context.db.execute({
      sql: "SELECT id FROM welcome_tokens WHERE id = ?",
      args: [token.id],
    });
    expect(stored.rows).toHaveLength(0);
    expect((await profileRow(account.profileId)).phone_verified_at).toBeNull();
    expect((await accountRow(account.profileId)).email_verified_at).toBeNull();
  });
});

describe("F22B callback route with a welcome token", () => {
  it("activates the account, opens a session and redirects home", async () => {
    const account = await insertPendingAccount("route");
    const token = await insertWelcomeToken(account.profileId);

    const first = await GET(
      new NextRequest(`http://localhost:3000/auth/callback?token=${token.token}`)
    );
    expect(first.status).toBe(307);
    expect(first.headers.get("location")).toBe("http://localhost:3000/");
    expect(createSessionMock).toHaveBeenCalledTimes(1);
    expect(createSessionMock).toHaveBeenCalledWith(account.profileId);
    expect((await profileRow(account.profileId)).phone_verified_at).not.toBeNull();
    expect((await accountRow(account.profileId)).email_verified_at).not.toBeNull();

    const second = await GET(
      new NextRequest(`http://localhost:3000/auth/callback?token=${token.token}`)
    );
    expect(second.status).toBe(307);
    expect(second.headers.get("location")).toBe(
      "http://localhost:3000/login?error=confirmation"
    );
    expect(createSessionMock).toHaveBeenCalledTimes(1);
  });
});
