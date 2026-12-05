-- 0008_reservation_events.sql
-- F9 life cycle base: a lightweight audit/notification log for reservations.
-- The leave flow and notifications will read from this table later. A soft
-- cancel keeps the reservation row (history) but releases the PCs by deleting
-- its reservation_slots rows, so availability no longer treats a cancelled
-- reservation as a claim.
-- The runner splits the file on semicolons and runs one write transaction, so
-- keep every statement self-contained (no semicolons inside comments/strings).

CREATE TABLE IF NOT EXISTS reservation_events (
  id TEXT PRIMARY KEY,
  reservation_id TEXT NOT NULL REFERENCES reservations (id),
  type TEXT NOT NULL,
  actor_profile_id TEXT,
  actor_role TEXT,
  message TEXT,
  created_at TEXT NOT NULL,
  read_at TEXT
);

CREATE INDEX IF NOT EXISTS reservation_events_reservation_idx
  ON reservation_events (reservation_id, created_at);

CREATE INDEX IF NOT EXISTS reservation_events_read_at_idx
  ON reservation_events (read_at);

-- Existing cancelled reservations created before this migration may still hold
-- slot claims (the bug this batch fixes). Release them once, up front.
DELETE FROM reservation_slots
 WHERE reservation_id IN (SELECT id FROM reservations WHERE status = 'cancelled');
