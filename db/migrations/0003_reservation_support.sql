-- 0003_reservation_support.sql
-- Rebuild de reservations para ampliar el CHECK de payment_method (SQLite no permite ALTER de un CHECK)
-- y agregar columnas de soporte (pago, visibilidad, fin, auditoria). Se recrean ademas los hijos que
-- referencian reservations para que las FKs sigan apuntando a la tabla nueva sin desactivar foreign_keys.
-- El runner parte el archivo por punto y coma y lo ejecuta en una sola transaccion de escritura.

CREATE TABLE reservations__new (
  id TEXT PRIMARY KEY,
  date TEXT NOT NULL,
  end_date TEXT NOT NULL DEFAULT '',
  start_time TEXT NOT NULL,
  end_time TEXT NOT NULL,
  duration_hours INTEGER NOT NULL CHECK (duration_hours > 0),
  organizer_profile_id TEXT NOT NULL REFERENCES profiles (id),
  status TEXT NOT NULL CHECK (status IN ('pending_payment', 'reserved', 'occupied', 'completed', 'cancelled')),
  payment_method TEXT CHECK (payment_method IS NULL OR payment_method IN ('mercadopago', 'transfer', 'cash')),
  payment_status TEXT NOT NULL DEFAULT 'pending' CHECK (payment_status IN ('pending', 'approved', 'rejected', 'expired', 'refunded', 'partially_refunded')),
  visibility TEXT NOT NULL DEFAULT 'public' CHECK (visibility IN ('public', 'internal')),
  hourly_price_ars INTEGER NOT NULL CHECK (hourly_price_ars >= 0),
  total_price_ars INTEGER NOT NULL CHECK (total_price_ars >= 0),
  extras_total_ars INTEGER NOT NULL DEFAULT 0 CHECK (extras_total_ars >= 0),
  final_amount_ars INTEGER CHECK (final_amount_ars IS NULL OR final_amount_ars >= 0),
  payment_preference_id TEXT,
  confirmed_by TEXT,
  confirmed_at TEXT,
  confirmation_source TEXT,
  proof_reference TEXT,
  notes TEXT,
  source TEXT NOT NULL CHECK (source IN ('online', 'admin')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT ''
);

INSERT INTO reservations__new (
  id, date, end_date, start_time, end_time, duration_hours, organizer_profile_id, status,
  payment_method, payment_status, visibility, hourly_price_ars, total_price_ars, extras_total_ars,
  final_amount_ars, source, created_at, updated_at
)
SELECT
  id, date, date, start_time, end_time, duration_hours, organizer_profile_id, status,
  payment_method,
  CASE WHEN status IN ('reserved', 'occupied', 'completed') THEN 'approved' ELSE 'pending' END,
  'public', hourly_price_ars, total_price_ars, 0, NULL, source, created_at, created_at
FROM reservations;

ALTER TABLE reservations RENAME TO reservations__old;

ALTER TABLE reservations__new RENAME TO reservations;

CREATE TABLE reservation_players__new (
  reservation_id TEXT NOT NULL REFERENCES reservations (id) ON DELETE CASCADE,
  profile_id TEXT NOT NULL REFERENCES profiles (id),
  position INTEGER NOT NULL CHECK (position >= 0),
  PRIMARY KEY (reservation_id, profile_id),
  UNIQUE (reservation_id, position)
);

INSERT INTO reservation_players__new SELECT reservation_id, profile_id, position FROM reservation_players;

DROP TABLE reservation_players;

ALTER TABLE reservation_players__new RENAME TO reservation_players;

CREATE TABLE reservation_boxes__new (
  reservation_id TEXT NOT NULL REFERENCES reservations (id) ON DELETE CASCADE,
  box_id TEXT NOT NULL REFERENCES pc_boxes (id),
  position INTEGER NOT NULL CHECK (position >= 0),
  PRIMARY KEY (reservation_id, box_id),
  UNIQUE (reservation_id, position)
);

INSERT INTO reservation_boxes__new SELECT reservation_id, box_id, position FROM reservation_boxes;

DROP TABLE reservation_boxes;

ALTER TABLE reservation_boxes__new RENAME TO reservation_boxes;

CREATE TABLE reservation_slots__new (
  date TEXT NOT NULL,
  box_id TEXT NOT NULL REFERENCES pc_boxes (id),
  slot_start TEXT NOT NULL,
  reservation_id TEXT NOT NULL REFERENCES reservations (id) ON DELETE CASCADE,
  PRIMARY KEY (date, box_id, slot_start)
);

INSERT INTO reservation_slots__new SELECT date, box_id, slot_start, reservation_id FROM reservation_slots;

DROP TABLE reservation_slots;

ALTER TABLE reservation_slots__new RENAME TO reservation_slots;

CREATE TABLE play_sessions__new (
  id TEXT PRIMARY KEY,
  profile_id TEXT NOT NULL REFERENCES profiles (id),
  game_id TEXT NOT NULL REFERENCES games (id),
  reservation_id TEXT NOT NULL REFERENCES reservations (id),
  date TEXT NOT NULL,
  duration_minutes INTEGER NOT NULL CHECK (duration_minutes > 0),
  box_id TEXT NOT NULL REFERENCES pc_boxes (id)
);

INSERT INTO play_sessions__new SELECT id, profile_id, game_id, reservation_id, date, duration_minutes, box_id FROM play_sessions;

DROP TABLE play_sessions;

ALTER TABLE play_sessions__new RENAME TO play_sessions;

DROP TABLE reservations__old;

CREATE INDEX IF NOT EXISTS reservations_date_idx ON reservations (date);
CREATE INDEX IF NOT EXISTS reservations_organizer_idx ON reservations (organizer_profile_id);
CREATE INDEX IF NOT EXISTS reservations_date_status_idx ON reservations (date, status);
CREATE INDEX IF NOT EXISTS reservations_visibility_date_idx ON reservations (visibility, date);
CREATE INDEX IF NOT EXISTS reservation_slots_reservation_idx ON reservation_slots (reservation_id);
CREATE INDEX IF NOT EXISTS reservation_boxes_box_id_idx ON reservation_boxes (box_id);
CREATE INDEX IF NOT EXISTS box_maintenance_date_idx ON box_maintenance (date);
CREATE INDEX IF NOT EXISTS maintenance_boxes_box_id_idx ON maintenance_boxes (box_id);

ALTER TABLE site_settings ADD COLUMN transfer_alias TEXT NOT NULL DEFAULT '';
