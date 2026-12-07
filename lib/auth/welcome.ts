import type { DatabaseClient } from "../db/driver";
import { hashWelcomeToken } from "./welcome-token.mjs";

// Single-use welcome-token consumer. Like the password-reset core it takes the
// DatabaseClient as an argument and stays free of `server-only`, so tests and
// the admin tooling can exercise it against a throwaway database.
//
// The write transaction is what serialises concurrent consumption: the second
// caller either sees used_at set (when the token is still stored) or no row at
// all, so a welcome link can only activate an account once.
export type ConsumedWelcomeToken = {
  profileId: string;
  mustChangePassword: boolean;
};

export async function consumeWelcomeToken(
  db: DatabaseClient,
  token: string,
  now: Date = new Date()
): Promise<ConsumedWelcomeToken | null> {
  if (!token) return null;

  const nowIso = now.toISOString();
  const transaction = await db.transaction("write");

  try {
    const found = await transaction.execute({
      sql: `SELECT t.id, t.profile_id, t.expires_at,
                   COALESCE(a.must_change_password, 0) AS must_change_password
            FROM welcome_tokens t
            LEFT JOIN auth_accounts a ON a.profile_id = t.profile_id
            WHERE t.token_hash = ? AND t.used_at IS NULL
            LIMIT 1`,
      args: [hashWelcomeToken(token)],
    });
    const row = found.rows[0];
    if (
      !row ||
      typeof row.id !== "string" ||
      typeof row.profile_id !== "string" ||
      typeof row.expires_at !== "string"
    ) {
      await transaction.rollback();
      return null;
    }

    const expiresAt = Date.parse(row.expires_at);
    if (Number.isNaN(expiresAt) || expiresAt <= now.getTime()) {
      // Expired tokens leave the table so a stale link cannot be retried later.
      await transaction.execute({
        sql: "DELETE FROM welcome_tokens WHERE id = ?",
        args: [row.id],
      });
      await transaction.commit();
      return null;
    }

    await transaction.execute({
      sql: "UPDATE welcome_tokens SET used_at = ? WHERE id = ?",
      args: [nowIso, row.id],
    });
    await transaction.execute({
      sql: "UPDATE profiles SET phone_verified_at = ? WHERE id = ? AND phone_verified_at IS NULL",
      args: [nowIso, row.profile_id],
    });
    // The assisted welcome also activates the address on file: the token was
    // delivered to the person who owns the account, so there is nothing else to
    // confirm. COALESCE keeps an earlier verification timestamp intact.
    await transaction.execute({
      sql: "UPDATE auth_accounts SET email_verified_at = COALESCE(email_verified_at, ?) WHERE profile_id = ?",
      args: [nowIso, row.profile_id],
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
