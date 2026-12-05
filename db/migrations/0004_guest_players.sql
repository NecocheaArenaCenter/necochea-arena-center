-- 0004_guest_players.sql
-- Rebuild reservation_players so each slot is either a registered profile or a
-- guest (name + optional phone). Guests have a NULL profile_id.
-- PK (reservation_id, position) lets guests share a reservation because profile_id
-- may be NULL. UNIQUE (reservation_id, profile_id) still keeps registered players
-- unique. The CHECK guarantees every row has a profile or a guest name.
-- Existing rows are preserved. The runner splits on semicolons and runs one write txn.

CREATE TABLE reservation_players__new (
  reservation_id TEXT NOT NULL REFERENCES reservations (id) ON DELETE CASCADE,
  profile_id TEXT REFERENCES profiles (id),
  guest_name TEXT,
  guest_phone TEXT,
  position INTEGER NOT NULL CHECK (position >= 0),
  PRIMARY KEY (reservation_id, position),
  UNIQUE (reservation_id, profile_id),
  CHECK (profile_id IS NOT NULL OR guest_name IS NOT NULL)
);

INSERT INTO reservation_players__new (reservation_id, profile_id, guest_name, guest_phone, position)
SELECT reservation_id, profile_id, NULL, NULL, position FROM reservation_players;

DROP TABLE reservation_players;

ALTER TABLE reservation_players__new RENAME TO reservation_players;

CREATE INDEX IF NOT EXISTS reservation_players_profile_idx ON reservation_players (profile_id);
