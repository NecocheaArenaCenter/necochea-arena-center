-- 0005_user_area.sql
-- B2 user-area writes: editable profile (address), attendance confirmation on
-- reservation players, global username uniqueness (design finding C4), and a
-- pending-email slot on auth_accounts.
-- The runner (scripts/setup-db.ts) splits the file on semicolons and runs one
-- write transaction, so every statement must be self-contained.

ALTER TABLE profiles ADD COLUMN address TEXT NOT NULL DEFAULT '';

ALTER TABLE reservation_players ADD COLUMN attendance_status TEXT NOT NULL DEFAULT 'pending'
  CHECK (attendance_status IN ('pending', 'confirmed'));
ALTER TABLE reservation_players ADD COLUMN attendance_responded_at TEXT;

-- The organizer sits at position 0 and is auto-confirmed, while guests keep the
-- default pending status but never expose attendance because they have no account.
UPDATE reservation_players SET attendance_status = 'confirmed' WHERE position = 0;

-- C4: collapse the two partial username indexes into one global unique index on
-- lower(username). Demo fixtures that collide with a real account are renamed
-- with a demo_ prefix (IDs are untouched) so the index can be created.
DROP INDEX IF EXISTS profiles_real_username_unique;
DROP INDEX IF EXISTS profiles_demo_username_unique;
UPDATE profiles
   SET username = 'demo_' || username
 WHERE is_demo = 1
   AND lower(username) IN (SELECT lower(username) FROM profiles WHERE is_demo = 0);
CREATE UNIQUE INDEX profiles_username_global ON profiles (lower(username));

-- A pending email change. email and email_verified_at stay untouched so the
-- current verified address keeps working as the login identifier.
ALTER TABLE auth_accounts ADD COLUMN pending_email TEXT;