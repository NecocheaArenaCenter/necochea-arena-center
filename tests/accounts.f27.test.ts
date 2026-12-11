import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { DatabaseClient } from "../lib/db/driver";
import { createWelcomeToken } from "../lib/auth/welcome-token.mjs";
import { createTestDatabase, type TestDatabase } from "./helpers/test-db";

const dbRef = vi.hoisted(() => ({ db: null as DatabaseClient | null }));
const createSessionMock = vi.hoisted(() => vi.fn());
const consumeEmailVerificationTokenMock = vi.hoisted(() => vi.fn());
const redirectMock = vi.hoisted(() =>
  vi.fn((url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  })
);

vi.mock("@/lib/db/client", () => ({
  getDatabase: () => dbRef.db,
}));

vi.mock("@/lib/auth/session", () => ({
  createPasswordHash: async (password: string) => `hashed:${password}`,
  verifyPassword: async (password: string, hash: string) => hash === `hashed:${password}`,
  createSession: createSessionMock,
  destroySession: vi.fn(),
  consumeEmailVerificationToken: consumeEmailVerificationTokenMock,
}));

vi.mock("next/navigation", () => ({
  redirect: redirectMock,
}));

import { signInAction, signUpAction } from "../app/auth/actions";
import { GET } from "../app/auth/callback/route";

const CREATED_AT = "2030-01-01T00:00:00.000Z";
const SITE_URL = "https://necocheaarenacenter.com.ar";

let context: TestDatabase;

function signupForm(username: string, email?: string) {
  const form = new FormData();
  form.set("username", username);
  form.set("fullName", "F27 Signup");
  form.set("phoneArea", "2262");
  form.set("phoneNumber", "217319");
  form.set("email", email ?? `${username}@example.com`);
  form.set("password", "correct-horse-9");
  return form;
}

function loginForm(identifier: string, password = "correct-horse-9") {
  const form = new FormData();
  form.set("identifier", identifier);
  form.set("password", password);
  return form;
}

async function insertAccount(
  suffix: string,
  options: { phoneVerifiedAt?: string | null } = {}
) {
  const profileId = `p-f27-${suffix}`;
  const username = `f27_${suffix}`;
  const email = `f27_${suffix}@example.com`;

  await context.db.execute(
    `INSERT INTO profiles (id, username, full_name, phone, role, is_demo, phone_verified_at, created_at)
     VALUES (?, ?, ?, ?, 'user', 0, ?, ?)`,
    [profileId, username, `F27 ${suffix}`, "+5492262217319", options.phoneVerifiedAt ?? null, CREATED_AT]
  );
  await context.db.execute(
    `INSERT INTO auth_accounts
       (profile_id, email, password_hash, email_verified_at, must_change_password, created_at)
     VALUES (?, ?, ?, NULL, 0, ?)`,
    [profileId, email, "hashed:correct-horse-9", CREATED_AT]
  );

  return { profileId, username, email };
}

async function insertWelcomeToken(profileId: string) {
  const token = createWelcomeToken();
  await context.db.execute(
    `INSERT INTO welcome_tokens
       (id, profile_id, token_hash, expires_at, used_at, sent_at, created_at)
     VALUES (?, ?, ?, ?, NULL, NULL, ?)`,
    [token.id, profileId, token.tokenHash, token.expiresAt, token.createdAt]
  );
  return token;
}

async function profileRow(username: string) {
  const result = await context.db.execute({
    sql: "SELECT id, phone_verified_at, role, is_demo FROM profiles WHERE username = ?",
    args: [username],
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
  redirectMock.mockClear();
  consumeEmailVerificationTokenMock.mockReset();
  consumeEmailVerificationTokenMock.mockResolvedValue(null);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("F27 public signup in production", () => {
  it("creates a pending profile and a single-use welcome token without leaking the link", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", SITE_URL);

    const state = await signUpAction({}, signupForm("f27_prod"));

    expect(state.error).toBeUndefined();
    expect(state.success).toBeTruthy();
    expect(state.confirmationUrl).toBeUndefined();
    expect(state.success).not.toContain("http");

    const profile = await profileRow("f27_prod");
    expect(profile).toBeTruthy();
    expect(profile.phone_verified_at).toBeNull();
    expect(profile.role).toBe("user");
    expect(Number(profile.is_demo)).toBe(0);

    const accounts = await context.db.execute({
      sql: "SELECT email FROM auth_accounts WHERE profile_id = ?",
      args: [profile.id],
    });
    expect(accounts.rows).toHaveLength(1);
    expect(accounts.rows[0].email).toBe("f27_prod@example.com");

    const tokens = await context.db.execute({
      sql: "SELECT token_hash, expires_at, used_at, sent_at, created_at FROM welcome_tokens WHERE profile_id = ?",
      args: [profile.id],
    });
    expect(tokens.rows).toHaveLength(1);
    const stored = tokens.rows[0];
    expect(String(stored.token_hash)).toMatch(/^[0-9a-f]{64}$/);
    expect(stored.used_at).toBeNull();
    expect(stored.sent_at).toBeNull();
    const ttl =
      Date.parse(String(stored.expires_at)) - Date.parse(String(stored.created_at));
    expect(ttl).toBe(7 * 24 * 60 * 60 * 1000);
  });

  it("still shows the welcome link in development only", async () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", SITE_URL);

    const state = await signUpAction({}, signupForm("f27_dev"));

    expect(state.error).toBeUndefined();
    expect(state.confirmationUrl).toBeDefined();
    expect(state.confirmationUrl).toContain(`${SITE_URL}/auth/callback?token=`);
  });
});

describe("F27 pending activation flow", () => {
  it("blocks sign-in until the welcome link sets phone_verified_at", async () => {
    const account = await insertAccount("pending");

    const blocked = await signInAction({}, loginForm(account.username));

    expect(blocked.error).toContain("activá tu cuenta");
    expect(createSessionMock).not.toHaveBeenCalled();
    expect(redirectMock).not.toHaveBeenCalled();
    expect((await profileRow(account.username)).phone_verified_at).toBeNull();
  });

  it("validates the welcome callback and then allows sign-in", async () => {
    const account = await insertAccount("welcome");
    const token = await insertWelcomeToken(account.profileId);

    const response = await GET(
      new NextRequest(`http://localhost:3000/auth/callback?token=${token.token}`)
    );

    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("http://localhost:3000/");
    expect(createSessionMock).toHaveBeenCalledWith(account.profileId);
    expect((await profileRow(account.username)).phone_verified_at).not.toBeNull();

    createSessionMock.mockClear();
    await expect(signInAction({}, loginForm(account.username))).rejects.toThrow(
      "NEXT_REDIRECT:/"
    );
    expect(createSessionMock).toHaveBeenCalledTimes(1);
  });

  it("keeps admin-created users active and able to sign in directly", async () => {
    const account = await insertAccount("admin_created", {
      phoneVerifiedAt: CREATED_AT,
    });

    // An admin-created account is born active: no welcome token is required.
    const tokens = await context.db.execute({
      sql: "SELECT id FROM welcome_tokens WHERE profile_id = ?",
      args: [account.profileId],
    });
    expect(tokens.rows).toHaveLength(0);

    await expect(signInAction({}, loginForm(account.username))).rejects.toThrow(
      "NEXT_REDIRECT:/"
    );
    expect(createSessionMock).toHaveBeenCalledWith(account.profileId);
  });
});