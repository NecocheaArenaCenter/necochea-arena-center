import "server-only";
import { randomBytes, createHash, scrypt, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { getDatabase } from "@/lib/db/client";

const SESSION_COOKIE = "nac_session";
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 30;
const SCRYPT_PARAMETERS = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

export type CurrentProfile = {
  id: string;
  username: string;
  fullName: string;
  phone: string;
  email: string;
  role: "user" | "admin";
};

function hashToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

function hashPassword(password: string, salt: Buffer) {
  return new Promise<Buffer>((resolve, reject) => {
    scrypt(password, salt, 64, SCRYPT_PARAMETERS, (error, derivedKey) => {
      if (error) reject(error);
      else resolve(derivedKey);
    });
  });
}

export async function createPasswordHash(password: string) {
  const salt = randomBytes(16);
  const derivedKey = await hashPassword(password, salt);
  return `scrypt$16384$8$1$${salt.toString("base64url")}$${derivedKey.toString("base64url")}`;
}

export async function verifyPassword(password: string, encodedHash: string) {
  const [algorithm, cost, blockSize, parallelization, saltText, hashText] = encodedHash.split("$");
  if (
    algorithm !== "scrypt" ||
    cost !== "16384" ||
    blockSize !== "8" ||
    parallelization !== "1" ||
    !saltText ||
    !hashText
  ) {
    return false;
  }

  const expectedHash = Buffer.from(hashText, "base64url");
  const actualHash = await hashPassword(password, Buffer.from(saltText, "base64url"));
  return expectedHash.length === actualHash.length && timingSafeEqual(expectedHash, actualHash);
}

export async function consumeEmailVerificationToken(token: string) {
  const database = getDatabase();
  const transaction = await database.transaction("write");

  try {
    const tokenHash = hashToken(token);
    const result = await transaction.execute({
      sql: `SELECT profile_id, expires_at
            FROM email_verification_tokens WHERE token_hash = ?`,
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
    await transaction.commit();
    return row.profile_id;
  } catch (error) {
    if (!transaction.closed) await transaction.rollback();
    throw error;
  } finally {
    transaction.close();
  }
}

export async function createSession(profileId: string) {
  const token = randomBytes(32).toString("base64url");
  const now = new Date();
  const expiresAt = new Date(now.getTime() + SESSION_TTL_SECONDS * 1000);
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
    sql: `SELECT p.id, p.username, p.full_name, p.phone, p.role, a.email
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
