-- 0013_phone_welcome.sql
-- F22B phone signup, pending phone state and the assisted WhatsApp welcome link.
-- A real account keeps phone_verified_at NULL (pending) until the welcome link
-- is opened or an administrator completes the assisted flow. The welcome token
-- is single use, stored only as SHA-256 and expires after 7 days.
-- Backfill: accounts already verified by email are not pending.
-- NOTE the migration runner naively splits on semicolons, so comments and
-- strings must not contain semicolons.

ALTER TABLE profiles ADD COLUMN phone_verified_at TEXT;

UPDATE profiles
   SET phone_verified_at = created_at
 WHERE is_demo = 0
   AND phone_verified_at IS NULL
   AND id IN (SELECT profile_id FROM auth_accounts WHERE email_verified_at IS NOT NULL);

CREATE TABLE IF NOT EXISTS welcome_tokens (
  id TEXT PRIMARY KEY,
  profile_id TEXT NOT NULL REFERENCES profiles (id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  sent_at TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS welcome_tokens_profile_idx
  ON welcome_tokens (profile_id, created_at);

CREATE INDEX IF NOT EXISTS welcome_tokens_hash_idx
  ON welcome_tokens (token_hash);

INSERT OR IGNORE INTO message_templates
  (id, key, category, name, channel, subject, body, placeholders, is_active, position, updated_at)
VALUES
  (
    'message-bienvenida',
    'bienvenida',
    'cuenta',
    'Bienvenida con enlace',
    'copy',
    NULL,
    'Creaste una cuenta en Necochea Arena Center. Apretá este link para terminar el armado: {link}',
    '["link"]',
    1,
    2,
    '2026-12-07T00:00:00.000Z'
  );
