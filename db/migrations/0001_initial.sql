CREATE TABLE IF NOT EXISTS profiles (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL,
  full_name TEXT NOT NULL,
  phone TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
  is_demo INTEGER NOT NULL DEFAULT 0 CHECK (is_demo IN (0, 1)),
  created_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS profiles_real_username_unique
  ON profiles (username COLLATE NOCASE) WHERE is_demo = 0;
CREATE UNIQUE INDEX IF NOT EXISTS profiles_demo_username_unique
  ON profiles (username COLLATE NOCASE) WHERE is_demo = 1;

CREATE TABLE IF NOT EXISTS auth_accounts (
  profile_id TEXT PRIMARY KEY REFERENCES profiles (id) ON DELETE CASCADE,
  email TEXT NOT NULL COLLATE NOCASE UNIQUE,
  password_hash TEXT NOT NULL,
  email_verified_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS auth_sessions (
  token_hash TEXT PRIMARY KEY,
  profile_id TEXT NOT NULL REFERENCES profiles (id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS auth_sessions_profile_id_idx ON auth_sessions (profile_id);
CREATE INDEX IF NOT EXISTS auth_sessions_expires_at_idx ON auth_sessions (expires_at);

CREATE TABLE IF NOT EXISTS email_verification_tokens (
  token_hash TEXT PRIMARY KEY,
  profile_id TEXT NOT NULL REFERENCES profiles (id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS email_verification_profile_id_idx
  ON email_verification_tokens (profile_id);

CREATE TABLE IF NOT EXISTS platforms (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1))
);

CREATE TABLE IF NOT EXISTS games (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  tagline TEXT NOT NULL,
  genre TEXT NOT NULL,
  subgenre TEXT NOT NULL,
  average_match_duration TEXT NOT NULL,
  learning_curve TEXT NOT NULL CHECK (
    learning_curve IN ('Baja', 'Media', 'Alta', 'Muy alta', 'Variable')
  ),
  official_tournaments INTEGER NOT NULL CHECK (official_tournaments IN (0, 1)),
  access_note TEXT,
  image_path TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  is_featured INTEGER NOT NULL DEFAULT 0 CHECK (is_featured IN (0, 1))
);

CREATE TABLE IF NOT EXISTS game_platforms (
  game_id TEXT NOT NULL REFERENCES games (id) ON DELETE CASCADE,
  platform_id TEXT NOT NULL REFERENCES platforms (id) ON DELETE CASCADE,
  PRIMARY KEY (game_id, platform_id)
);

CREATE TABLE IF NOT EXISTS game_team_formats (
  game_id TEXT NOT NULL REFERENCES games (id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  format TEXT NOT NULL,
  PRIMARY KEY (game_id, position)
);

CREATE TABLE IF NOT EXISTS game_perspectives (
  game_id TEXT NOT NULL REFERENCES games (id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  perspective TEXT NOT NULL,
  PRIMARY KEY (game_id, position)
);

CREATE TABLE IF NOT EXISTS pricing_tiers (
  player_count INTEGER PRIMARY KEY CHECK (player_count BETWEEN 1 AND 6),
  label TEXT NOT NULL UNIQUE,
  hourly_price_ars INTEGER NOT NULL CHECK (hourly_price_ars >= 0),
  is_featured INTEGER NOT NULL DEFAULT 0 CHECK (is_featured IN (0, 1))
);
CREATE UNIQUE INDEX IF NOT EXISTS pricing_one_featured_tier
  ON pricing_tiers (is_featured) WHERE is_featured = 1;

CREATE TABLE IF NOT EXISTS game_favorites (
  profile_id TEXT NOT NULL REFERENCES profiles (id) ON DELETE CASCADE,
  game_id TEXT NOT NULL REFERENCES games (id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  PRIMARY KEY (profile_id, game_id)
);
CREATE INDEX IF NOT EXISTS game_favorites_game_id_idx ON game_favorites (game_id);

CREATE TABLE IF NOT EXISTS pc_boxes (
  id TEXT PRIMARY KEY,
  side TEXT NOT NULL CHECK (side IN ('A', 'B')),
  number INTEGER NOT NULL CHECK (number BETWEEN 1 AND 6),
  UNIQUE (side, number)
);

CREATE TABLE IF NOT EXISTS box_maintenance (
  id TEXT PRIMARY KEY,
  date TEXT NOT NULL,
  start_time TEXT NOT NULL,
  end_time TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS maintenance_boxes (
  maintenance_id TEXT NOT NULL REFERENCES box_maintenance (id) ON DELETE CASCADE,
  box_id TEXT NOT NULL REFERENCES pc_boxes (id),
  PRIMARY KEY (maintenance_id, box_id)
);

CREATE TABLE IF NOT EXISTS reservations (
  id TEXT PRIMARY KEY,
  date TEXT NOT NULL,
  start_time TEXT NOT NULL,
  end_time TEXT NOT NULL,
  duration_hours INTEGER NOT NULL CHECK (duration_hours > 0),
  organizer_profile_id TEXT NOT NULL REFERENCES profiles (id),
  status TEXT NOT NULL CHECK (
    status IN ('pending_payment', 'reserved', 'occupied', 'completed', 'cancelled')
  ),
  payment_method TEXT CHECK (payment_method IN ('cash', 'transfer')),
  hourly_price_ars INTEGER NOT NULL CHECK (hourly_price_ars >= 0),
  total_price_ars INTEGER NOT NULL CHECK (total_price_ars >= 0),
  source TEXT NOT NULL CHECK (source IN ('online', 'admin')),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS reservations_date_idx ON reservations (date);
CREATE INDEX IF NOT EXISTS reservations_organizer_idx ON reservations (organizer_profile_id);

CREATE TABLE IF NOT EXISTS reservation_players (
  reservation_id TEXT NOT NULL REFERENCES reservations (id) ON DELETE CASCADE,
  profile_id TEXT NOT NULL REFERENCES profiles (id),
  position INTEGER NOT NULL CHECK (position >= 0),
  PRIMARY KEY (reservation_id, profile_id),
  UNIQUE (reservation_id, position)
);

CREATE TABLE IF NOT EXISTS reservation_boxes (
  reservation_id TEXT NOT NULL REFERENCES reservations (id) ON DELETE CASCADE,
  box_id TEXT NOT NULL REFERENCES pc_boxes (id),
  position INTEGER NOT NULL CHECK (position >= 0),
  PRIMARY KEY (reservation_id, box_id),
  UNIQUE (reservation_id, position)
);

CREATE TABLE IF NOT EXISTS reservation_slots (
  date TEXT NOT NULL,
  box_id TEXT NOT NULL REFERENCES pc_boxes (id),
  slot_start TEXT NOT NULL,
  reservation_id TEXT NOT NULL REFERENCES reservations (id) ON DELETE CASCADE,
  PRIMARY KEY (date, box_id, slot_start)
);
CREATE INDEX IF NOT EXISTS reservation_slots_reservation_idx
  ON reservation_slots (reservation_id);

CREATE TABLE IF NOT EXISTS play_sessions (
  id TEXT PRIMARY KEY,
  profile_id TEXT NOT NULL REFERENCES profiles (id),
  game_id TEXT NOT NULL REFERENCES games (id),
  reservation_id TEXT NOT NULL REFERENCES reservations (id),
  date TEXT NOT NULL,
  duration_minutes INTEGER NOT NULL CHECK (duration_minutes > 0),
  box_id TEXT NOT NULL REFERENCES pc_boxes (id)
);

CREATE TABLE IF NOT EXISTS site_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  opening_time TEXT NOT NULL,
  closing_time TEXT NOT NULL,
  slot_duration_minutes INTEGER NOT NULL CHECK (slot_duration_minutes > 0),
  allow_admin_extra_hours INTEGER NOT NULL CHECK (allow_admin_extra_hours IN (0, 1))
);

CREATE TABLE IF NOT EXISTS database_seeds (
  name TEXT PRIMARY KEY,
  applied_at TEXT NOT NULL
);
