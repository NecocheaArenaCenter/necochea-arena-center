-- 0009_password_reset.sql
-- Admin password resets issue a temporary password that is shown once. The
-- flag forces the user to replace it before reaching the account area, and a
-- successful normal or forced change clears it.

ALTER TABLE auth_accounts ADD COLUMN must_change_password INTEGER NOT NULL DEFAULT 0;
