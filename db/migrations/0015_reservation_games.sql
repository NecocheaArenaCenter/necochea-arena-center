-- 0015_reservation_games.sql
-- F25: optional multi-game selection per reservation. Games never affect price or
-- availability. position 0 is the primary game (future PC preload contract).
-- The migration runner splits the file on semicolons, so keep comments and
-- strings semicolon-free.

CREATE TABLE IF NOT EXISTS reservation_games (
  reservation_id TEXT NOT NULL REFERENCES reservations (id) ON DELETE CASCADE,
  game_id TEXT NOT NULL REFERENCES games (id),
  position INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (reservation_id, game_id),
  UNIQUE (reservation_id, position)
);

CREATE INDEX IF NOT EXISTS reservation_games_game_id_idx
  ON reservation_games (game_id);
