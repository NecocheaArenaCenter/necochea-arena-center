-- 0012_password_reset_requests.sql
-- F21 self-service password reset. Each request stores only the SHA-256 hash of
-- a single-use token, with a 60 minute TTL. Issuing a new token invalidates the
-- previous unused ones for the account, and the rate limit counts rows created
-- inside the 15 minute window.
-- NOTE the migration runner naively splits on semicolons, so comments and
-- strings must not contain semicolons.
-- account_id stores a profiles(id) value, the same id used by
-- auth_sessions.profile_id and auth_accounts.profile_id. The schema has no
-- separate account id column.

CREATE TABLE IF NOT EXISTS password_reset_tokens (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES profiles (id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS password_reset_tokens_account_idx
  ON password_reset_tokens (account_id, expires_at);

CREATE INDEX IF NOT EXISTS password_reset_tokens_created_idx
  ON password_reset_tokens (account_id, created_at);
