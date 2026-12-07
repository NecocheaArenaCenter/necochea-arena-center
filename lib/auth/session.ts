import "server-only";
import { randomBytes, createHash } from "node:crypto";
import { cookies } from "next/headers";
import { getDatabase } from "@/lib/db/client";
import { createPasswordHash, verifyPassword } from "@/lib/auth/password";

// The password primitives live in a server-only-free module so they can be unit
// tested and mirrored by the admin server. Re-exported here to keep the app's
// existing import sites (`@/lib/auth/session`) stable.
export { createPasswordHash, verifyPassword };

const SESSION_COOKIE = "nac_session";
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 30;

export type CurrentProfile = {
  id: string;
  username: string;
  fullName: string;
  phone: string;
  email: string;
  role: "user" | "admin";
  mustChangePassword: boolean;
};

function hashToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

export async function consumeEmailVerificationToken(token: string) {
  const database = getDatabase();
  const transaction = await database.transaction("write");

  try {
    const tokenHash = hashToken(token);
    const result = await transaction.execute({
      sql: `SELECT t.profile_id, t.expires_at,
                   COALESCE(a.must_change_password, 0) AS must_change_password
            FROM email_verification_tokens t
            LEFT JOIN auth_accounts a ON a.profile_id = t.profile_id
            WHERE t.token_hash = ?`,
      args: [tokenHash],
    });
    const row = result.rows[0];
    if (!row || typeof row.profile_id !== "string" || typeof row.expires_at !== "string") {
      await transaction.rollback();
      return null;
    }

    await transaction.execute({
      sql: "DELETE FROM email_verification_tokens WHERE token_hash = ?",
      args: [tokenHash],
    });
    const expiresAt = Date.parse(row.expires_at);
    if (Number.isNaN(expiresAt) || expiresAt <= Date.now()) {
      await transaction.commit();
      return null;
    }

    const now = new Date().toISOString();
    await transaction.execute({
      sql: "UPDATE auth_accounts SET email_verified_at = ? WHERE profile_id = ?",
      args: [now, row.profile_id],
    });
    // The legacy email link is still a valid activation path, so it clears the
    // pending phone state too (F22B).
    await transaction.execute({
      sql: "UPDATE profiles SET phone_verified_at = COALESCE(phone_verified_at, ?) WHERE id = ?",
      args: [now, row.profile_id],
    });
    await transaction.commit();
    return {
      profileId: row.profile_id,
      mustChangePassword: Number(row.must_change_password) === 1,
    };
  } catch (error) {
    if (!transaction.closed) await transaction.rollback();
    throw error;
  } finally {
    transaction.close();
  }
}

export async function createSession(
  profileId: string,
  options?: { ttlSeconds?: number }
) {
  const token = randomBytes(32).toString("base64url");
  const now = new Date();
  const ttlSeconds = options?.ttlSeconds ?? SESSION_TTL_SECONDS;
  const expiresAt = new Date(now.getTime() + ttlSeconds * 1000);
  await getDatabase().execute({
    sql: "INSERT INTO auth_sessions (token_hash, profile_id, expires_at, created_at) VALUES (?, ?, ?, ?)",
    args: [hashToken(token), profileId, expiresAt.toISOString(), now.toISOString()],
  });

  const cookieStore = await cookies();
  cookieStore.set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    expires: expiresAt,
  });
}

export async function getCurrentProfile(): Promise<CurrentProfile | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE)?.value;
  if (!token) return null;

  const result = await getDatabase().execute({
    sql: `SELECT p.id, p.username, p.full_name, p.phone, p.role, a.email,
                 COALESCE(a.must_change_password, 0) AS must_change_password
          FROM auth_sessions s
          JOIN profiles p ON p.id = s.profile_id
          JOIN auth_accounts a ON a.profile_id = p.id
          WHERE s.token_hash = ? AND s.expires_at > ? AND a.email_verified_at IS NOT NULL`,
    args: [hashToken(token), new Date().toISOString()],
  });
  const row = result.rows[0];
  if (!row) return null;
  if (
    typeof row.id !== "string" ||
    typeof row.username !== "string" ||
    typeof row.full_name !== "string" ||
    typeof row.phone !== "string" ||
    typeof row.email !== "string" ||
    (row.must_change_password !== 0 && row.must_change_password !== 1) ||
    (row.role !== "user" && row.role !== "admin")
  ) {
    throw new Error("The current NAC profile has invalid database values.");
  }

  return {
    id: row.id,
    username: row.username,
    fullName: row.full_name,
    phone: row.phone,
    email: row.email,
    role: row.role,
    mustChangePassword: row.must_change_password === 1,
  };
}

export async function destroySession() {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE)?.value;

  if (token) {
    await getDatabase().execute({
      sql: "DELETE FROM auth_sessions WHERE token_hash = ?",
      args: [hashToken(token)],
    });
  }

  cookieStore.delete(SESSION_COOKIE);
}
