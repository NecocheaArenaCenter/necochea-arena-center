-- 0007_expenses.sql
-- F8 admin cierres: editable expense categories plus dated expenses. A daily
-- close is a summary (revenue minus expenses) so there is no daily_closes table.
-- The runner splits on semicolons and runs one write transaction, so keep every
-- statement self-contained (no semicolons inside comments or string literals).

CREATE TABLE IF NOT EXISTS expense_categories (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  position INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS expense_categories_position_idx ON expense_categories (position, name);

CREATE TABLE IF NOT EXISTS expenses (
  id TEXT PRIMARY KEY,
  date TEXT NOT NULL,
  category_id TEXT NOT NULL REFERENCES expense_categories (id),
  description TEXT NOT NULL,
  amount_ars INTEGER NOT NULL CHECK (amount_ars >= 0),
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS expenses_date_idx ON expenses (date);

CREATE INDEX IF NOT EXISTS expenses_category_idx ON expenses (category_id);

CREATE INDEX IF NOT EXISTS expenses_date_category_idx ON expenses (date, category_id);

INSERT OR IGNORE INTO expense_categories (id, name, position, is_active, created_at, updated_at) VALUES
  ('expcat-alquiler', 'Alquiler', 0, 1, '2026-12-05T00:00:00.000Z', '2026-12-05T00:00:00.000Z'),
  ('expcat-servicios', 'Servicios', 1, 1, '2026-12-05T00:00:00.000Z', '2026-12-05T00:00:00.000Z'),
  ('expcat-sueldos', 'Sueldos', 2, 1, '2026-12-05T00:00:00.000Z', '2026-12-05T00:00:00.000Z'),
  ('expcat-mantenimiento', 'Mantenimiento', 3, 1, '2026-12-05T00:00:00.000Z', '2026-12-05T00:00:00.000Z'),
  ('expcat-insumos', 'Insumos', 4, 1, '2026-12-05T00:00:00.000Z', '2026-12-05T00:00:00.000Z'),
  ('expcat-impuestos', 'Impuestos', 5, 1, '2026-12-05T00:00:00.000Z', '2026-12-05T00:00:00.000Z'),
  ('expcat-inversion', 'Inversión', 6, 1, '2026-12-05T00:00:00.000Z', '2026-12-05T00:00:00.000Z'),
  ('expcat-otros', 'Otros', 7, 1, '2026-12-05T00:00:00.000Z', '2026-12-05T00:00:00.000Z');
