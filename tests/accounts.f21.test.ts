import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, type TestDatabase } from "./helpers/test-db";
import type { DatabaseClient } from "../lib/db/driver";
import { createPasswordHash, verifyPassword } from "../lib/auth/password";
import {
  PASSWORD_RESET_GENERIC_SUCCESS,
  PASSWORD_RESET_MAX_REQUESTS,
  PASSWORD_RESET_TTL_MINUTES,
  buildPasswordResetEmail,
  buildPasswordResetRequestState,
  completePasswordReset,
  createPasswordResetRequest,
  validatePasswordResetToken,
} from "../lib/auth/password-reset";
import { sendMail } from "../lib/mail/provider";

const REPO_ROOT = fileURLToPath(new URL("../", import.meta.url));

function readSource(relative: string) {
  return readFileSync(join(REPO_ROOT, relative), "utf8");
}

let context: TestDatabase;
let accountCounter = 0;

type AccountOptions = {
  username?: string;
  email?: string;
  verified?: boolean;
  mustChange?: boolean;
  password?: string;
};

type CreatedAccount = {
  profileId: string;
  username: string;
  email: string;
};

async function createAccount(
  db: DatabaseClient,
  options: AccountOptions = {}
): Promise<CreatedAccount> {
  accountCounter += 1;
  const profileId = `p-f21-${accountCounter}`;
  const username = options.username ?? `f21_user_${accountCounter}`;
  const email = options.email ?? `f21_${accountCounter}@example.com`;
  const createdAt = "2030-01-01T00:00:00.000Z";
  const passwordHash = await createPasswordHash(options.password ?? "oldpass123");

  await db.execute(
    `INSERT INTO profiles (id, username, full_name, phone, role, is_demo, created_at)
     VALUES (?, ?, ?, ?, 'user', 0, ?)`,
    [profileId, username, `F21 ${accountCounter}`, "+54 9 000 000 0000", createdAt]
  );
  await db.execute(
    `INSERT INTO auth_accounts
       (profile_id, email, password_hash, email_verified_at, must_change_password, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [
      profileId,
      email,
      passwordHash,
      options.verified === false ? null : createdAt,
      options.mustChange ? 1 : 0,
      createdAt,
    ]
  );

  return { profileId, username, email };
}

async function tokenRows(db: DatabaseClient, profileId: string) {
  const result = await db.execute({
    sql: `SELECT id, account_id, token_hash, expires_at, used_at, created_at
          FROM password_reset_tokens WHERE account_id = ? ORDER BY created_at ASC`,
    args: [profileId],
  });
  return result.rows;
}

async function countSessions(db: DatabaseClient, profileId: string) {
  const result = await db.execute({
    sql: "SELECT COUNT(*) AS total FROM auth_sessions WHERE profile_id = ?",
    args: [profileId],
  });
  return Number(result.rows[0]?.total ?? 0);
}

function minutesAfter(date: Date, minutes: number) {
  return new Date(date.getTime() + minutes * 60 * 1000);
}

beforeAll(async () => {
  context = await createTestDatabase();
});

afterAll(() => {
  context.cleanup();
});

describe("F21 password reset core", () => {
  it("creates migration 0012 with lookup indexes", async () => {
    const table = await context.db.execute({
      sql: "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'password_reset_tokens'",
    });
    expect(table.rows).toHaveLength(1);

    const indexes = await context.db.execute({
      sql: "SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'password_reset_tokens'",
    });
    const names = indexes.rows.map((row) => String(row.name));
    expect(names).toContain("password_reset_tokens_account_idx");
    expect(names).toContain("password_reset_tokens_created_idx");
  });

  it("stores only the SHA-256 hash with a 60 minute TTL and no used_at", async () => {
    const account = await createAccount(context.db);
    const now = new Date("2031-05-05T10:00:00.000Z");

    const result = await createPasswordResetRequest(context.db, account.username, now);
    expect(result.created).toBe(true);
    expect(result.profileId).toBe(account.profileId);
    expect(result.username).toBe(account.username);
    expect(result.email).toBe(account.email);
    expect(typeof result.token).toBe("string");
    expect(result.token).not.toBe("");

    const rows = await tokenRows(context.db, account.profileId);
    expect(rows).toHaveLength(1);
    const row = rows[0];
    const tokenHash = String(row.token_hash);

    expect(tokenHash).toBe(createHash("sha256").update(result.token ?? "").digest("hex"));
    expect(tokenHash).not.toBe(result.token);
    expect(tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(row.used_at).toBeNull();

    const expiresAt = Date.parse(String(row.expires_at));
    expect(
      Math.abs(expiresAt - minutesAfter(now, PASSWORD_RESET_TTL_MINUTES).getTime())
    ).toBeLessThan(5000);
  });

  it("finds the account by username or email (case-insensitive)", async () => {
    const byUsername = await createAccount(context.db);
    const byEmail = await createAccount(context.db);

    const usernameResult = await createPasswordResetRequest(
      context.db,
      `  ${byUsername.username.toUpperCase()}  `
    );
    expect(usernameResult.created).toBe(true);
    expect(usernameResult.profileId).toBe(byUsername.profileId);

    const emailResult = await createPasswordResetRequest(
      context.db,
      byEmail.email.toUpperCase()
    );
    expect(emailResult.created).toBe(true);
    expect(emailResult.profileId).toBe(byEmail.profileId);

    expect(await tokenRows(context.db, byUsername.profileId)).toHaveLength(1);
    expect(await tokenRows(context.db, byEmail.profileId)).toHaveLength(1);
  });

  it("does not create rows for unknown accounts but allows unverified ones (email is contact only)", async () => {
    const before = await context.db.execute({
      sql: "SELECT COUNT(*) AS total FROM password_reset_tokens",
    });
    const beforeCount = Number(before.rows[0]?.total ?? 0);

    const unknown = await createPasswordResetRequest(context.db, "nadie_existe_aca");
    expect(unknown.created).toBe(false);

    const unverified = await createAccount(context.db, { verified: false });
    const unverifiedResult = await createPasswordResetRequest(context.db, unverified.username);
    expect(unverifiedResult.created).toBe(true);
    expect(await tokenRows(context.db, unverified.profileId)).toHaveLength(1);

    const after = await context.db.execute({
      sql: "SELECT COUNT(*) AS total FROM password_reset_tokens",
    });
    expect(Number(after.rows[0]?.total ?? 0)).toBe(beforeCount + 1);
  });

  it("invalidates the previous unused token when a new one is issued", async () => {
    const account = await createAccount(context.db);
    const now = new Date("2031-06-01T12:00:00.000Z");

    const first = await createPasswordResetRequest(context.db, account.username, now);
    const second = await createPasswordResetRequest(
      context.db,
      account.username,
      minutesAfter(now, 1)
    );
    expect(first.created).toBe(true);
    expect(second.created).toBe(true);

    expect(await validatePasswordResetToken(context.db, first.token ?? "", minutesAfter(now, 1))).toBeNull();
    expect(
      await validatePasswordResetToken(context.db, second.token ?? "", minutesAfter(now, 1))
    ).toEqual({ profileId: account.profileId });

    const rows = await tokenRows(context.db, account.profileId);
    expect(rows).toHaveLength(2);
    expect(rows[0].used_at).not.toBeNull();
    expect(rows[1].used_at).toBeNull();
  });

  it("limits requests to three inside the 15 minute window", async () => {
    const account = await createAccount(context.db);
    const now = new Date("2031-07-01T09:00:00.000Z");

    for (let attempt = 0; attempt < PASSWORD_RESET_MAX_REQUESTS; attempt += 1) {
      const result = await createPasswordResetRequest(
        context.db,
        account.email,
        minutesAfter(now, attempt)
      );
      expect(result.created).toBe(true);
    }

    const blocked = await createPasswordResetRequest(
      context.db,
      account.email,
      minutesAfter(now, 5)
    );
    expect(blocked.created).toBe(false);
    expect(blocked.token).toBeUndefined();
    expect(await tokenRows(context.db, account.profileId)).toHaveLength(
      PASSWORD_RESET_MAX_REQUESTS
    );

    // Once the oldest requests fall outside the window a new one is allowed.
    const afterWindow = await createPasswordResetRequest(
      context.db,
      account.email,
      minutesAfter(now, 16)
    );
    expect(afterWindow.created).toBe(true);
    expect(await tokenRows(context.db, account.profileId)).toHaveLength(
      PASSWORD_RESET_MAX_REQUESTS + 1
    );
  });

  it("rejects an expired token", async () => {
    const account = await createAccount(context.db);
    const now = new Date("2031-08-01T12:00:00.000Z");
    const request = await createPasswordResetRequest(context.db, account.username, now);

    const later = minutesAfter(now, PASSWORD_RESET_TTL_MINUTES + 1);
    expect(await validatePasswordResetToken(context.db, request.token ?? "", later)).toBeNull();

    const result = await completePasswordReset(
      context.db,
      request.token ?? "",
      { newPassword: "newpass456", repeatPassword: "newpass456" },
      later
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toContain("venció");
    }

    const rows = await tokenRows(context.db, account.profileId);
    expect(rows[0].used_at).toBeNull();
    const accountRow = await context.db.execute({
      sql: "SELECT password_hash FROM auth_accounts WHERE profile_id = ?",
      args: [account.profileId],
    });
    expect(await verifyPassword("oldpass123", String(accountRow.rows[0]?.password_hash))).toBe(
      true
    );
  });

  it("completes the reset once and revokes every open session", async () => {
    const account = await createAccount(context.db, { mustChange: true });
    const createdAt = "2031-09-01T12:00:00.000Z";
    for (const index of [1, 2]) {
      await context.db.execute(
        `INSERT INTO auth_sessions (token_hash, profile_id, expires_at, created_at)
         VALUES (?, ?, ?, ?)`,
        [`session-${account.profileId}-${index}`, account.profileId, "2031-10-01T12:00:00.000Z", createdAt]
      );
    }
    expect(await countSessions(context.db, account.profileId)).toBe(2);

    const now = new Date("2031-09-01T12:00:00.000Z");
    const request = await createPasswordResetRequest(context.db, account.username, now);
    expect(request.created).toBe(true);
    const token = request.token ?? "";

    const result = await completePasswordReset(context.db, token, {
      newPassword: "newpass456",
      repeatPassword: "newpass456",
      expectedProfileId: account.profileId,
    });
    expect(result).toEqual({ ok: true, profileId: account.profileId });

    const accountRow = await context.db.execute({
      sql: "SELECT password_hash, must_change_password FROM auth_accounts WHERE profile_id = ?",
      args: [account.profileId],
    });
    const storedHash = String(accountRow.rows[0]?.password_hash);
    expect(await verifyPassword("newpass456", storedHash)).toBe(true);
    expect(await verifyPassword("oldpass123", storedHash)).toBe(false);
    expect(Number(accountRow.rows[0]?.must_change_password)).toBe(0);

    const rows = await tokenRows(context.db, account.profileId);
    expect(rows).toHaveLength(1);
    expect(rows[0].used_at).not.toBeNull();
    expect(String(rows[0].token_hash)).not.toBe(token);
    expect(await countSessions(context.db, account.profileId)).toBe(0);

    const second = await completePasswordReset(context.db, token, {
      newPassword: "another789",
      repeatPassword: "another789",
    });
    expect(second.ok).toBe(false);
    if (!second.ok) {
      expect(second.error).toContain("no es válido");
    }
    expect(await verifyPassword("newpass456", storedHash)).toBe(true);
  });

  it("reports field errors without touching the password or the token", async () => {
    const account = await createAccount(context.db, { mustChange: false });
    const now = new Date("2031-10-01T12:00:00.000Z");
    const request = await createPasswordResetRequest(context.db, account.username, now);
    const token = request.token ?? "";

    const mismatch = await completePasswordReset(context.db, token, {
      newPassword: "newpass456",
      repeatPassword: "different456",
    });
    expect(mismatch.ok).toBe(false);
    if (!mismatch.ok) {
      expect(mismatch.fieldErrors.repeat_password).toBeTruthy();
      expect(mismatch.fieldErrors.new_password).toBeUndefined();
    }

    const tooShort = await completePasswordReset(context.db, token, {
      newPassword: "short",
      repeatPassword: "short",
    });
    expect(tooShort.ok).toBe(false);
    if (!tooShort.ok) {
      expect(tooShort.fieldErrors.new_password).toBeTruthy();
    }

    const rows = await tokenRows(context.db, account.profileId);
    expect(rows[0].used_at).toBeNull();
    const accountRow = await context.db.execute({
      sql: "SELECT password_hash FROM auth_accounts WHERE profile_id = ?",
      args: [account.profileId],
    });
    expect(await verifyPassword("oldpass123", String(accountRow.rows[0]?.password_hash))).toBe(
      true
    );
  });

  it("refuses a token that does not belong to the expected profile", async () => {
    const owner = await createAccount(context.db);
    const other = await createAccount(context.db);
    const now = new Date("2031-10-15T12:00:00.000Z");
    const request = await createPasswordResetRequest(context.db, owner.username, now);
    expect(request.created).toBe(true);

    const result = await completePasswordReset(
      context.db,
      request.token ?? "",
      {
        newPassword: "newpass456",
        repeatPassword: "newpass456",
        expectedProfileId: other.profileId,
      },
      now
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toBeTruthy();
      expect(result.fieldErrors).toEqual({});
    }

    const ownerAccount = await context.db.execute({
      sql: "SELECT password_hash FROM auth_accounts WHERE profile_id = ?",
      args: [owner.profileId],
    });
    expect(await verifyPassword("oldpass123", String(ownerAccount.rows[0]?.password_hash))).toBe(
      true
    );

    const rows = await tokenRows(context.db, owner.profileId);
    expect(rows).toHaveLength(1);
    expect(rows[0].used_at).toBeNull();
  });

  it("renders the olvido template without treating nick values as patterns", async () => {
    const message = await buildPasswordResetEmail(context.db, {
      nick: "ana$1$&",
      resetUrl: "https://nac.example/recuperar/abc123",
      siteUrl: "https://nac.example",
    });

    expect(message.subject).toBe("Recuperá tu contraseña de Necochea Arena Center");
    expect(message.body.includes("ana$1$&")).toBe(true);
    expect(message.body.includes("https://nac.example/recuperar/abc123")).toBe(true);
    expect(message.body.includes("https://nac.example")).toBe(true);
    expect(message.body.includes("{nick}")).toBe(false);
    expect(message.body.includes("{link}")).toBe(false);
    expect(message.body.includes("{nick_link}")).toBe(false);
    expect(message.body.includes("{sitio}")).toBe(false);
  });

  it("never sends mail during tests", async () => {
    const delivery = await sendMail({
      to: "destinatario@example.com",
      subject: "Prueba",
      text: "Texto que no debe salir",
    });
    expect(delivery).toEqual({ delivered: false, skipped: "test" });
  });
});

describe("F21 enumeration-safe request state", () => {
  it("returns the same success text for known and unknown identifiers", () => {
    const verified = buildPasswordResetRequestState(
      {
        created: true,
        token: "real-token",
        profileId: "p-verified",
        username: "ana",
        email: "ana@example.com",
      },
      { isDevelopment: false }
    );
    const unknown = buildPasswordResetRequestState({ created: false }, { isDevelopment: false });

    expect(verified.success).toBe(PASSWORD_RESET_GENERIC_SUCCESS);
    expect(unknown.success).toBe(verified.success);
    expect(verified.resetUrl).toBeUndefined();
    expect(unknown.resetUrl).toBeUndefined();
  });

  it("shows the real link in development and a decoy when no token was created", () => {
    const real = buildPasswordResetRequestState(
      { created: true, token: "real-token", email: "ana@example.com" },
      {
        isDevelopment: true,
        realResetUrl: "http://localhost:3000/recuperar/real-token",
        decoyResetUrl: "http://localhost:3000/recuperar/decoy-token",
      }
    );
    const decoy = buildPasswordResetRequestState(
      { created: false },
      {
        isDevelopment: true,
        realResetUrl: undefined,
        decoyResetUrl: "http://localhost:3000/recuperar/decoy-token",
      }
    );

    expect(real.resetUrl).toBe("http://localhost:3000/recuperar/real-token");
    expect(decoy.resetUrl).toBe("http://localhost:3000/recuperar/decoy-token");
    expect(real.success).toBe(decoy.success);
    expect(real.success).toBe(PASSWORD_RESET_GENERIC_SUCCESS);
  });

  it("omits the link in production even for a real token", () => {
    const state = buildPasswordResetRequestState(
      { created: true, token: "real-token", email: "ana@example.com" },
      {
        isDevelopment: false,
        realResetUrl: "http://localhost:3000/recuperar/real-token",
        decoyResetUrl: "http://localhost:3000/recuperar/decoy-token",
      }
    );
    expect(state).toEqual({ success: PASSWORD_RESET_GENERIC_SUCCESS });
  });
});

describe("F21 source wiring", () => {
  it("keeps the request action enumeration-safe", () => {
    const actions = readSource("app/recuperar/actions.ts");
    expect(actions.includes("buildPasswordResetRequestState")).toBe(true);
    expect(actions.includes("decoyResetUrl")).toBe(true);
    expect(actions.includes("createPasswordResetRequest")).toBe(true);
    expect(actions.includes("sendMail")).toBe(false);
    expect(actions.includes("buildResetUrl")).toBe(true);
    expect(actions.includes("WhatsApp-only")).toBe(true);
    expect(actions.includes("PASSWORD_RESET_COOKIE")).toBe(true);
    expect(actions.includes('redirect("/?cuenta=perfil")')).toBe(true);
    expect(actions.includes("expectedProfileId: profile.id")).toBe(true);
  });

  it("opens the reset mode on the home panel", () => {
    const page = readSource("app/page.tsx");
    expect(page.includes('reset === "1"')).toBe(true);
    expect(page.includes("initialResetMode={resetMode}")).toBe(true);
  });

  it("opens the email link through the dynamic route", () => {
    const route = readSource("app/recuperar/[token]/route.ts");
    expect(route.includes("validatePasswordResetToken")).toBe(true);
    expect(route.includes("PASSWORD_RESET_COOKIE")).toBe(true);
    expect(route.includes("/?cuenta=cambiar-password&reset=1")).toBe(true);
    expect(route.includes("httpOnly: true")).toBe(true);
    expect(route.includes("sameSite: \"lax\"")).toBe(true);
  });

  it("keeps the admin temporary password flow intact", () => {
    const changePassword = readSource("lib/auth/change-password.ts");
    expect(changePassword.includes("export async function completeForcedPasswordChange")).toBe(
      true
    );
  });

  it("documents the optional mail provider variables", () => {
    const example = readSource(".env.example");
    expect(example.includes("RESEND_API_KEY")).toBe(true);
    expect(example.includes("MAIL_FROM")).toBe(true);
  });

  it("wires the UI entry points", () => {
    const panel = readSource("app/cuenta/account-panel.tsx");
    expect(panel.includes("ResetPasswordForm")).toBe(true);

    const authForm = readSource("app/auth-form.tsx");
    expect(authForm.includes("/recuperar")).toBe(true);
  });
});
