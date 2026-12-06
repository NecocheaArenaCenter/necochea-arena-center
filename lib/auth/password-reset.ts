import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { DatabaseClient } from "../db/driver";
import { createPasswordHash } from "./password";

// Self-service password reset core. It deliberately takes the DatabaseClient as
// an argument (and is free of `server-only`) so tests and the admin tooling can
// exercise it against a throwaway database without importing next/headers.
export const PASSWORD_RESET_COOKIE = "nac_reset";
export const PASSWORD_RESET_TTL_MINUTES = 60;
export const PASSWORD_RESET_WINDOW_MINUTES = 15;
export const PASSWORD_RESET_MAX_REQUESTS = 3;
export const PASSWORD_RESET_TEMPLATE_KEY = "olvido";

// Deliberately independent of `result`: existing, unknown, unverified and
// rate-limited identifiers all get the exact same text so the response cannot
// be used for account enumeration.
export const PASSWORD_RESET_GENERIC_SUCCESS =
  "Si la cuenta existe, te enviamos un enlace para restablecer la contraseña.";

const PASSWORD_MIN = 8;
const PASSWORD_MAX = 128;

const INVALID_TOKEN_ERROR = "El enlace no es válido o venció. Pedí uno nuevo.";

const FALLBACK_SUBJECT = "Recuperá tu contraseña de Necochea Arena Center";
const FALLBACK_BODY =
  "Hola {nick}, recibimos un pedido para recuperar tu contraseña. Usá este enlace: {nick_link}. Si no fuiste vos, ignorá este mensaje. Necochea Arena Center · {sitio}";

export type PasswordResetRequestResult = {
  created: boolean;
  token?: string;
  profileId?: string;
  username?: string;
  email?: string;
};

export type CompletePasswordResetResult =
  | { ok: true; profileId: string }
  | { ok: false; error?: string; fieldErrors: { new_password?: string; repeat_password?: string } };

export type PasswordResetRequestState = { success: string; resetUrl?: string };

export function buildPasswordResetRequestState(
  result: PasswordResetRequestResult,
  options: { isDevelopment: boolean; realResetUrl?: string; decoyResetUrl?: string }
): PasswordResetRequestState {
  // `result` is intentionally not branched on: the success text must not reveal
  // whether the account exists. Only the development-only link differs, and the
  // caller supplies a decoy whenever no real token was created.
  if (!options.isDevelopment) {
    return { success: PASSWORD_RESET_GENERIC_SUCCESS };
  }
  const resetUrl = options.realResetUrl ?? options.decoyResetUrl;
  if (!resetUrl) {
    return { success: PASSWORD_RESET_GENERIC_SUCCESS };
  }
  return { success: PASSWORD_RESET_GENERIC_SUCCESS, resetUrl };
}

function hashToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

export async function createPasswordResetRequest(
  db: DatabaseClient,
  identifier: string,
  now: Date = new Date()
): Promise<PasswordResetRequestResult> {
  const normalized = identifier.trim().toLowerCase();
  if (!normalized) return { created: false };

  const account = await db.execute({
    sql: `SELECT p.id AS profile_id, p.username, a.email
          FROM profiles p
          JOIN auth_accounts a ON a.profile_id = p.id
          WHERE p.is_demo = 0
            AND a.email_verified_at IS NOT NULL
            AND (p.username = ? COLLATE NOCASE OR a.email = ? COLLATE NOCASE)
          LIMIT 1`,
    args: [normalized, normalized],
  });
  const row = account.rows[0];
  if (
    !row ||
    typeof row.profile_id !== "string" ||
    typeof row.username !== "string" ||
    typeof row.email !== "string"
  ) {
    return { created: false };
  }

  // The window counts every request, used or not, so a client cannot bypass the
  // limit by consuming tokens faster.
  const windowStart = new Date(now.getTime() - PASSWORD_RESET_WINDOW_MINUTES * 60 * 1000);
  const recent = await db.execute({
    sql: `SELECT COUNT(*) AS total FROM password_reset_tokens
          WHERE account_id = ? AND created_at > ?`,
    args: [row.profile_id, windowStart.toISOString()],
  });
  const recentCount = Number(recent.rows[0]?.total ?? 0);
  if (recentCount >= PASSWORD_RESET_MAX_REQUESTS) {
    return { created: false };
  }

  const token = randomBytes(32).toString("base64url");
  const tokenHash = hashToken(token);
  const createdAt = now.toISOString();
  const expiresAt = new Date(
    now.getTime() + PASSWORD_RESET_TTL_MINUTES * 60 * 1000
  ).toISOString();

  const transaction = await db.transaction("write");
  try {
    // Only ever one live token per account: issuing a new one closes any token
    // still waiting to be used.
    await transaction.execute({
      sql: "UPDATE password_reset_tokens SET used_at = ? WHERE account_id = ? AND used_at IS NULL",
      args: [createdAt, row.profile_id],
    });
    await transaction.execute({
      sql: `INSERT INTO password_reset_tokens
              (id, account_id, token_hash, expires_at, used_at, created_at)
            VALUES (?, ?, ?, ?, NULL, ?)`,
      args: [randomUUID(), row.profile_id, tokenHash, expiresAt, createdAt],
    });
    await transaction.commit();
  } catch (error) {
    if (!transaction.closed) await transaction.rollback();
    throw error;
  } finally {
    transaction.close();
  }

  return {
    created: true,
    token,
    profileId: row.profile_id,
    username: row.username,
    email: row.email,
  };
}

export async function validatePasswordResetToken(
  db: DatabaseClient,
  token: string,
  now: Date = new Date()
): Promise<{ profileId: string } | null> {
  if (!token) return null;

  const result = await db.execute({
    sql: `SELECT t.account_id
          FROM password_reset_tokens t
          JOIN auth_accounts a ON a.profile_id = t.account_id
          WHERE t.token_hash = ?
            AND t.used_at IS NULL
            AND t.expires_at > ?
            AND a.email_verified_at IS NOT NULL
          LIMIT 1`,
    args: [hashToken(token), now.toISOString()],
  });
  const row = result.rows[0];
  if (!row || typeof row.account_id !== "string") return null;
  return { profileId: row.account_id };
}

export async function completePasswordReset(
  db: DatabaseClient,
  token: string,
  input: { newPassword: string; repeatPassword: string; expectedProfileId?: string },
  now: Date = new Date()
): Promise<CompletePasswordResetResult> {
  const fieldErrors: { new_password?: string; repeat_password?: string } = {};

  if (input.newPassword.length < PASSWORD_MIN || input.newPassword.length > PASSWORD_MAX) {
    fieldErrors.new_password = "La contraseña nueva debe tener entre 8 y 128 caracteres.";
  }
  if (input.newPassword !== input.repeatPassword) {
    fieldErrors.repeat_password = "Las contraseñas nuevas no coinciden.";
  }
  if (Object.keys(fieldErrors).length > 0) {
    return { ok: false, fieldErrors };
  }
  if (!token) {
    return { ok: false, error: INVALID_TOKEN_ERROR, fieldErrors: {} };
  }

  // Hashing before the write transaction avoids holding the SQLite write lock
  // during the scrypt work.
  const newPasswordHash = await createPasswordHash(input.newPassword);
  const nowIso = now.toISOString();
  const transaction = await db.transaction("write");

  try {
    const found = await transaction.execute({
      sql: `SELECT t.id, t.account_id, t.expires_at, a.email_verified_at
            FROM password_reset_tokens t
            JOIN auth_accounts a ON a.profile_id = t.account_id
            WHERE t.token_hash = ? AND t.used_at IS NULL
            LIMIT 1`,
      args: [hashToken(token)],
    });
    const row = found.rows[0];
    const expiresAt =
      typeof row?.expires_at === "string" ? Date.parse(row.expires_at) : Number.NaN;
    if (
      !row ||
      typeof row.id !== "string" ||
      typeof row.account_id !== "string" ||
      typeof row.email_verified_at !== "string" ||
      Number.isNaN(expiresAt) ||
      expiresAt <= now.getTime()
    ) {
      await transaction.rollback();
      return { ok: false, error: INVALID_TOKEN_ERROR, fieldErrors: {} };
    }

    // Defense in depth: the token must belong to the profile that opened the
    // link. A token stolen into another session cannot reset that profile.
    if (input.expectedProfileId && row.account_id !== input.expectedProfileId) {
      await transaction.rollback();
      return { ok: false, error: INVALID_TOKEN_ERROR, fieldErrors: {} };
    }

    await transaction.execute({
      sql: "UPDATE auth_accounts SET password_hash = ?, must_change_password = 0 WHERE profile_id = ?",
      args: [newPasswordHash, row.account_id],
    });
    await transaction.execute({
      sql: "UPDATE password_reset_tokens SET used_at = ? WHERE id = ?",
      args: [nowIso, row.id],
    });
    // Any open session (including the short-lived one created by the email
    // link) is revoked; the caller issues a fresh full session afterwards.
    await transaction.execute({
      sql: "DELETE FROM auth_sessions WHERE profile_id = ?",
      args: [row.account_id],
    });
    await transaction.commit();

    return { ok: true, profileId: row.account_id };
  } catch (error) {
    if (!transaction.closed) await transaction.rollback();
    throw error;
  } finally {
    transaction.close();
  }
}

export async function buildPasswordResetEmail(
  db: DatabaseClient,
  input: { nick: string; resetUrl: string; siteUrl: string }
): Promise<{ subject: string; body: string }> {
  const result = await db.execute({
    sql: "SELECT subject, body FROM message_templates WHERE key = ? AND is_active = 1 LIMIT 1",
    args: [PASSWORD_RESET_TEMPLATE_KEY],
  });
  const row = result.rows[0];
  const subject =
    typeof row?.subject === "string" && row.subject.trim() ? row.subject : FALLBACK_SUBJECT;
  const template =
    typeof row?.body === "string" && row.body.trim() ? row.body : FALLBACK_BODY;

  // Split/join keeps "$" sequences inside a nick from being read as replacement
  // patterns.
  let body = template.split("{nick_link}").join(input.resetUrl);
  body = body.split("{nick}").join(input.nick);
  body = body.split("{sitio}").join(input.siteUrl);

  return { subject, body };
}
