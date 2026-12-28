-- 0016_buffet.sql
-- F43: Buffet MVP (productos, stock, ventas, movimientos y reporte separado de Cierres).
-- The migration runner splits the file on semicolons, so keep comments and
-- strings semicolon-free. No seed data: the operator loads products from the admin.

CREATE TABLE IF NOT EXISTS buffet_products (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT '',
  barcode TEXT,
  unit TEXT,
  cost_price_ars INTEGER NOT NULL DEFAULT 0 CHECK (cost_price_ars >= 0),
  margin_percent REAL NOT NULL DEFAULT 0 CHECK (margin_percent >= 0),
  sale_price_ars INTEGER NOT NULL DEFAULT 0 CHECK (sale_price_ars >= 0),
  stock_quantity INTEGER NOT NULL DEFAULT 0 CHECK (stock_quantity >= 0),
  min_stock INTEGER NOT NULL DEFAULT 0 CHECK (min_stock >= 0),
  max_stock INTEGER CHECK (max_stock IS NULL OR max_stock >= 0),
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS buffet_products_barcode_unique
  ON buffet_products (barcode)
  WHERE barcode IS NOT NULL AND barcode <> '';

CREATE INDEX IF NOT EXISTS buffet_products_barcode_idx
  ON buffet_products (barcode);

CREATE INDEX IF NOT EXISTS buffet_products_active_idx
  ON buffet_products (is_active);

CREATE TABLE IF NOT EXISTS buffet_sales (
  id TEXT PRIMARY KEY,
  sold_at TEXT NOT NULL,
  business_date TEXT NOT NULL,
  total_ars INTEGER NOT NULL DEFAULT 0 CHECK (total_ars >= 0),
  payment_method TEXT NOT NULL CHECK (payment_method IN ('cash', 'transfer')),
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'completed' CHECK (status IN ('completed', 'voided')),
  voided_at TEXT,
  void_reason TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS buffet_sales_business_date_idx
  ON buffet_sales (business_date);

CREATE INDEX IF NOT EXISTS buffet_sales_status_idx
  ON buffet_sales (status);

CREATE TABLE IF NOT EXISTS buffet_sale_items (
  id TEXT PRIMARY KEY,
  sale_id TEXT NOT NULL REFERENCES buffet_sales (id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES buffet_products (id),
  product_name TEXT NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  unit_price_ars INTEGER NOT NULL DEFAULT 0 CHECK (unit_price_ars >= 0),
  unit_cost_ars INTEGER NOT NULL DEFAULT 0 CHECK (unit_cost_ars >= 0),
  subtotal_ars INTEGER NOT NULL DEFAULT 0 CHECK (subtotal_ars >= 0),
  cost_subtotal_ars INTEGER NOT NULL DEFAULT 0 CHECK (cost_subtotal_ars >= 0)
);

CREATE INDEX IF NOT EXISTS buffet_sale_items_sale_id_idx
  ON buffet_sale_items (sale_id);

CREATE INDEX IF NOT EXISTS buffet_sale_items_product_id_idx
  ON buffet_sale_items (product_id);

CREATE TABLE IF NOT EXISTS buffet_stock_movements (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL REFERENCES buffet_products (id),
  movement_type TEXT NOT NULL CHECK (movement_type IN ('initial', 'purchase', 'sale', 'adjustment', 'waste', 'void_sale')),
  quantity_delta INTEGER NOT NULL,
  unit_cost_ars INTEGER CHECK (unit_cost_ars IS NULL OR unit_cost_ars >= 0),
  reason TEXT,
  sale_id TEXT REFERENCES buffet_sales (id),
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS buffet_stock_movements_product_id_idx
  ON buffet_stock_movements (product_id);

CREATE INDEX IF NOT EXISTS buffet_stock_movements_sale_id_idx
  ON buffet_stock_movements (sale_id);