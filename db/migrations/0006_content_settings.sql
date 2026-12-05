-- 0006_content_settings.sql
-- F7 content CMS: site_contacts (base five seeded from the previously hardcoded
-- landing values) plus audit updated_at on catalog tables. The runner splits on
-- semicolons and runs one write transaction, so keep statements self-contained.

CREATE TABLE IF NOT EXISTS site_contacts (
  id TEXT PRIMARY KEY,
  key TEXT NOT NULL UNIQUE,
  label TEXT NOT NULL,
  value TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS site_contacts_position_idx ON site_contacts (position, key);

INSERT OR IGNORE INTO site_contacts (id, key, label, value, position, is_active, updated_at) VALUES
  ('contact-address', 'address', 'Dirección', '71-3178
2262-217319
Necochea, Buenos Aires', 0, 1, '2026-12-05T00:00:00.000Z'),
  ('contact-hours', 'hours', 'Horario', 'Todos los días
09:00 — 23:00 hs', 1, 1, '2026-12-05T00:00:00.000Z'),
  ('contact-instagram', 'instagram', 'Instagram', 'Próximamente', 2, 1, '2026-12-05T00:00:00.000Z'),
  ('contact-whatsapp', 'whatsapp', 'WhatsApp', 'Estamos preparando nuestros canales.', 3, 1, '2026-12-05T00:00:00.000Z'),
  ('contact-map', 'map', 'Mapa', '71 3178 Necochea', 4, 1, '2026-12-05T00:00:00.000Z');

ALTER TABLE platforms ADD COLUMN updated_at TEXT NOT NULL DEFAULT '';
ALTER TABLE games ADD COLUMN updated_at TEXT NOT NULL DEFAULT '';
ALTER TABLE pricing_tiers ADD COLUMN updated_at TEXT NOT NULL DEFAULT '';
