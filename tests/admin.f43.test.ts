import { once } from "node:events";
import { readFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, type TestDatabase } from "./helpers/test-db";
import type {
  BuffetProduct,
  BuffetReport,
  BuffetSale,
  BuffetStockMovement,
} from "../admin/src/types";

type AdminModule = {
  argentinaDateISO: (now?: Date) => string;
  suggestedPriceArs: (cost: number, margin: number) => number;
  listBuffetProducts: (options?: { includeArchived?: boolean; today?: string }) => BuffetProduct[];
  createBuffetProductRecord: (body: Record<string, unknown>) => BuffetProduct;
  updateBuffetProductRecord: (id: string, body: Record<string, unknown>) => BuffetProduct;
  adjustBuffetStockRecord: (
    id: string,
    body: Record<string, unknown>
  ) => { product: BuffetProduct; movement: BuffetStockMovement };
  createBuffetSaleRecord: (
    body: Record<string, unknown>,
    options?: { now?: Date }
  ) => BuffetSale;
  voidBuffetSaleRecord: (id: string, body?: Record<string, unknown>) => BuffetSale;
  buffetReport: (
    params?: Record<string, unknown>,
    options?: { now?: Date }
  ) => BuffetReport;
  dataVersion: () => string;
  startAdminServer: (options?: { host?: string; port?: number }) => Server;
  stopAdminServer: () => Promise<void>;
  closeAdminDb: () => void;
};

type ErrorBody = { error?: string; fields?: Record<string, string> };

let context: TestDatabase;
let admin: AdminModule;
let server: Server;
let baseUrl: string;

function readSource(relative: string): string {
  return readFileSync(fileURLToPath(new URL(`../${relative}`, import.meta.url)), "utf8");
}

async function httpGet<T>(path: string): Promise<{ status: number; body: T; response: Response }> {
  const response = await fetch(baseUrl + path);
  return { status: response.status, body: (await response.json()) as T, response };
}

async function httpPost<T>(
  path: string,
  payload: unknown
): Promise<{ status: number; body: T }> {
  const response = await fetch(baseUrl + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  return { status: response.status, body: (await response.json()) as T };
}

async function createProduct(payload: Record<string, unknown>): Promise<BuffetProduct> {
  const result = await httpPost<BuffetProduct>("/api/buffet/products", payload);
  expect(result.status).toBe(201);
  return result.body;
}

async function productById(id: string): Promise<BuffetProduct> {
  const result = await httpGet<BuffetProduct[]>("/api/buffet/products");
  const found = result.body.find((product) => product.id === id);
  if (!found) throw new Error(`missing product ${id}`);
  return found;
}

beforeAll(async () => {
  context = await createTestDatabase();
  process.env.ADMIN_DB_PATH = context.dbPath;
  const specifier = new URL("../admin/server.mjs", import.meta.url).href;
  admin = (await import(/* @vite-ignore */ specifier)) as AdminModule;
  server = admin.startAdminServer({ host: "127.0.0.1", port: 0 });
  if (!server.listening) await once(server, "listening");
  const address = server.address() as AddressInfo | null;
  if (!address || typeof address === "string") throw new Error("No server port");
  baseUrl = `http://127.0.0.1:${address.port}`;
});

afterAll(async () => {
  await admin.stopAdminServer();
  admin.closeAdminDb();
  context.cleanup();
});

describe("F43 migration 0016_buffet", () => {
  it("applies the migration with the expected tables, indexes and no seed rows", async () => {
    const migrations = await context.db.execute(
      "SELECT name FROM schema_migrations ORDER BY name"
    );
    expect(migrations.rows.map((row) => row.name)).toContain("0016_buffet.sql");

    const tables = await context.db.execute(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'buffet_%' ORDER BY name"
    );
    expect(tables.rows.map((row) => row.name)).toEqual([
      "buffet_products",
      "buffet_sale_items",
      "buffet_sales",
      "buffet_stock_movements",
    ]);

    const indexes = await context.db.execute(
      "SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'buffet_products'"
    );
    expect(indexes.rows.map((row) => row.name)).toContain("buffet_products_barcode_unique");

    for (const table of [
      "buffet_products",
      "buffet_sales",
      "buffet_sale_items",
      "buffet_stock_movements",
    ]) {
      const count = await context.db.execute(`SELECT COUNT(*) AS n FROM ${table}`);
      expect(Number(count.rows[0].n)).toBe(0);
    }

    const sql = readSource("db/migrations/0016_buffet.sql");
    expect(sql).not.toContain("INSERT INTO");
    expect(sql).toContain("payment_method IN ('cash', 'transfer')");
    expect(sql.split(";").filter((part) => part.trim().length > 0).length).toBe(13);
  });
});
describe("F43 products, pricing and barcode uniqueness", () => {
  let cocaId = "";

  it("creates a product with suggested price, margin and initial stock movement", async () => {
    const result = await httpPost<BuffetProduct>("/api/buffet/products", {
      name: "Coca Cola 500",
      category: "Bebidas",
      barcode: " 7791234567890 ",
      unit: "botella",
      cost_price_ars: 1000,
      margin_percent: 35,
      min_stock: 5,
      max_stock: 40,
      initial_stock: 12,
    });
    expect(result.status).toBe(201);
    const product = result.body;
    cocaId = product.id;
    expect(product.name).toBe("Coca Cola 500");
    expect(product.barcode).toBe("7791234567890");
    expect(product.suggested_price_ars).toBe(1350);
    expect(product.sale_price_ars).toBe(1350);
    expect(product.actual_margin_percent).toBe(35);
    expect(product.stock_quantity).toBe(12);
    expect(product.is_active).toBe(1);
    expect(product.stock_status).toBe("ok");
    expect(product.units_sold_30d).toBe(0);
    expect(product.avg_daily_sales).toBe(0);
    expect(product.days_cover).toBeNull();
    expect(product.suggested_purchase).toBe(0);

    const movements = await context.db.execute({
      sql: "SELECT * FROM buffet_stock_movements WHERE product_id = ?",
      args: [product.id],
    });
    expect(movements.rows).toHaveLength(1);
    expect(movements.rows[0].movement_type).toBe("initial");
    expect(Number(movements.rows[0].quantity_delta)).toBe(12);
    expect(Number(movements.rows[0].unit_cost_ars)).toBe(1000);
  });

  it("rounds suggested price to ARS and computes actual margin from the sale price", async () => {
    expect(admin.suggestedPriceArs(333, 33.3)).toBe(444);
    expect(admin.suggestedPriceArs(999, 50)).toBe(1499);
    expect(admin.suggestedPriceArs(0, 80)).toBe(0);

    const alfajor = await createProduct({
      name: "Alfajor",
      category: "Snacks",
      cost_price_ars: 333,
      margin_percent: 33.3,
    });
    expect(alfajor.suggested_price_ars).toBe(444);
    expect(alfajor.sale_price_ars).toBe(444);
    expect(alfajor.actual_margin_percent).toBe(33.33);

    const edited = await httpPost<BuffetProduct>(`/api/buffet/products/${alfajor.id}`, {
      sale_price_ars: 500,
    });
    expect(edited.status).toBe(200);
    expect(edited.body.sale_price_ars).toBe(500);
    expect(edited.body.suggested_price_ars).toBe(444);
    expect(edited.body.actual_margin_percent).toBe(50.15);
  });
  it("enforces unique non-empty barcodes and allows empty/null barcodes", async () => {
    const first = await createProduct({ name: "Producto codigo A", barcode: "ABC-1" });
    const duplicate = await httpPost<ErrorBody>("/api/buffet/products", {
      name: "Producto codigo B",
      barcode: "  ABC-1  ",
    });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.fields?.barcode).toBeTruthy();

    const noBarcodeA = await createProduct({ name: "Sin codigo A" });
    const noBarcodeB = await createProduct({ name: "Sin codigo B", barcode: "   " });
    expect(noBarcodeA.barcode).toBeNull();
    expect(noBarcodeB.barcode).toBeNull();

    const conflictUpdate = await httpPost<ErrorBody>(`/api/buffet/products/${noBarcodeA.id}`, {
      barcode: "ABC-1",
    });
    expect(conflictUpdate.status).toBe(409);

    const sameOwnBarcode = await httpPost<BuffetProduct>(`/api/buffet/products/${first.id}`, {
      barcode: "ABC-1",
    });
    expect(sameOwnBarcode.status).toBe(200);

    const cleared = await httpPost<BuffetProduct>(`/api/buffet/products/${first.id}`, {
      barcode: null,
    });
    expect(cleared.status).toBe(200);
    expect(cleared.body.barcode).toBeNull();

    const reused = await httpPost<BuffetProduct>(`/api/buffet/products/${noBarcodeA.id}`, {
      barcode: "ABC-1",
    });
    expect(reused.status).toBe(200);
    expect(reused.body.barcode).toBe("ABC-1");

    await httpPost(`/api/buffet/products/${noBarcodeA.id}`, { barcode: null });
    await httpPost(`/api/buffet/products/${noBarcodeB.id}`, { is_active: 0 });
  });

  it("validates product fields and blocks direct stock edits", async () => {
    const missingName = await httpPost<ErrorBody>("/api/buffet/products", { name: "   " });
    expect(missingName.status).toBe(400);
    expect(missingName.body.fields?.name).toBeTruthy();

    const invalidNumbers = await httpPost<ErrorBody>("/api/buffet/products", {
      name: "Invalido",
      cost_price_ars: -1,
      margin_percent: -2,
      sale_price_ars: 10.5,
      min_stock: 1.5,
      max_stock: -1,
      initial_stock: -3,
    });
    expect(invalidNumbers.status).toBe(400);
    expect(invalidNumbers.body.fields).toMatchObject({
      cost_price_ars: expect.any(String),
      margin_percent: expect.any(String),
      sale_price_ars: expect.any(String),
      min_stock: expect.any(String),
      max_stock: expect.any(String),
      initial_stock: expect.any(String),
    });

    const stockEdit = await httpPost<ErrorBody>(`/api/buffet/products/${cocaId}`, {
      stock_quantity: 99,
    });
    expect(stockEdit.status).toBe(400);
    expect(stockEdit.body.fields?.stock_quantity).toBeTruthy();
    expect((await productById(cocaId)).stock_quantity).toBe(12);

    const missing = await httpPost<ErrorBody>("/api/buffet/products/no-existe", { name: "X" });
    expect(missing.status).toBe(404);
  });
  it("updates editable product fields and archives/unarchives via is_active", async () => {
    const updated = await httpPost<BuffetProduct>(`/api/buffet/products/${cocaId}`, {
      name: "Coca Cola 500 ml",
      category: "Bebidas frias",
      unit: "botella",
      cost_price_ars: 1100,
      margin_percent: 40,
      sale_price_ars: 1600,
      min_stock: 6,
      max_stock: 48,
    });
    expect(updated.status).toBe(200);
    expect(updated.body.name).toBe("Coca Cola 500 ml");
    expect(updated.body.category).toBe("Bebidas frias");
    expect(updated.body.cost_price_ars).toBe(1100);
    expect(updated.body.suggested_price_ars).toBe(1540);
    expect(updated.body.sale_price_ars).toBe(1600);
    expect(updated.body.min_stock).toBe(6);
    expect(updated.body.max_stock).toBe(48);
    expect(updated.body.stock_quantity).toBe(12);

    const archived = await httpPost<BuffetProduct>(`/api/buffet/products/${cocaId}`, {
      is_active: 0,
    });
    expect(archived.status).toBe(200);
    expect(archived.body.is_active).toBe(0);

    const activeOnly = await httpGet<BuffetProduct[]>("/api/buffet/products?include_archived=0");
    expect(activeOnly.status).toBe(200);
    expect(activeOnly.body.some((product) => product.id === cocaId)).toBe(false);
    expect(activeOnly.response.headers.get("cache-control")).toBe("no-store");

    const all = await httpGet<BuffetProduct[]>("/api/buffet/products");
    expect(all.body.some((product) => product.id === cocaId && product.is_active === 0)).toBe(true);

    const reactivated = await httpPost<BuffetProduct>(`/api/buffet/products/${cocaId}`, {
      is_active: 1,
    });
    expect(reactivated.body.is_active).toBe(1);
    await httpPost(`/api/buffet/products/${cocaId}`, { max_stock: null });
  });

  it("rejects non-JSON POST bodies with 415 and returns 404 for unknown routes", async () => {
    const response = await fetch(`${baseUrl}/api/buffet/products`, {
      method: "POST",
      headers: { "Content-Type": "text/plain" },
      body: "hola",
    });
    expect(response.status).toBe(415);
    const unknown = await httpGet<ErrorBody>("/api/buffet/unknown");
    expect(unknown.status).toBe(404);
  });
});
describe("F43 stock purchase, adjustment and waste", () => {
  let aguaId = "";

  it("registers purchase movements and optionally updates the product cost", async () => {
    const agua = await createProduct({
      name: "Agua 500",
      category: "Bebidas",
      cost_price_ars: 500,
      margin_percent: 20,
      sale_price_ars: 600,
      min_stock: 3,
      max_stock: 30,
      initial_stock: 10,
    });
    aguaId = agua.id;

    const purchase = await httpPost<{ product: BuffetProduct; movement: BuffetStockMovement }>(
      `/api/buffet/products/${aguaId}/stock`,
      { mode: "purchase", quantity: 5, unit_cost_ars: 550, reason: "Reposicion" }
    );
    expect(purchase.status).toBe(200);
    expect(purchase.body.product.stock_quantity).toBe(15);
    expect(purchase.body.product.cost_price_ars).toBe(550);
    expect(purchase.body.product.suggested_price_ars).toBe(660);
    expect(purchase.body.movement.movement_type).toBe("purchase");
    expect(purchase.body.movement.quantity_delta).toBe(5);
    expect(purchase.body.movement.unit_cost_ars).toBe(550);
    expect(purchase.body.movement.reason).toBe("Reposicion");

    const purchaseNoCost = await httpPost<{ product: BuffetProduct; movement: BuffetStockMovement }>(
      `/api/buffet/products/${aguaId}/stock`,
      { mode: "purchase", quantity: 2 }
    );
    expect(purchaseNoCost.status).toBe(200);
    expect(purchaseNoCost.body.product.stock_quantity).toBe(17);
    expect(purchaseNoCost.body.product.cost_price_ars).toBe(550);
    expect(purchaseNoCost.body.movement.unit_cost_ars).toBeNull();
    expect(purchaseNoCost.body.movement.reason).toBe("Compra");
  });

  it("adjusts stock by absolute value or delta and requires a reason", async () => {
    const absolute = await httpPost<{ product: BuffetProduct; movement: BuffetStockMovement }>(
      `/api/buffet/products/${aguaId}/stock`,
      { mode: "adjustment", new_stock: 20, reason: "Conteo fisico" }
    );
    expect(absolute.status).toBe(200);
    expect(absolute.body.product.stock_quantity).toBe(20);
    expect(absolute.body.movement.movement_type).toBe("adjustment");
    expect(absolute.body.movement.quantity_delta).toBe(3);

    const delta = await httpPost<{ product: BuffetProduct; movement: BuffetStockMovement }>(
      `/api/buffet/products/${aguaId}/stock`,
      { mode: "adjustment", delta: -4, reason: "Diferencia de conteo" }
    );
    expect(delta.status).toBe(200);
    expect(delta.body.product.stock_quantity).toBe(16);
    expect(delta.body.movement.quantity_delta).toBe(-4);

    const noReason = await httpPost<ErrorBody>(`/api/buffet/products/${aguaId}/stock`, {
      mode: "adjustment",
      new_stock: 10,
    });
    expect(noReason.status).toBe(400);
    expect(noReason.body.fields?.reason).toBeTruthy();

    const negativeResult = await httpPost<ErrorBody>(`/api/buffet/products/${aguaId}/stock`, {
      mode: "adjustment",
      delta: -100,
      reason: "Prueba negativa",
    });
    expect(negativeResult.status).toBe(409);

    const noChange = await httpPost<ErrorBody>(`/api/buffet/products/${aguaId}/stock`, {
      mode: "adjustment",
      new_stock: 16,
      reason: "Sin cambio",
    });
    expect(noChange.status).toBe(400);
    expect((await productById(aguaId)).stock_quantity).toBe(16);
  });
  it("registers waste movements without allowing negative stock", async () => {
    const waste = await httpPost<{ product: BuffetProduct; movement: BuffetStockMovement }>(
      `/api/buffet/products/${aguaId}/stock`,
      { mode: "waste", quantity: 2, reason: "Vencido" }
    );
    expect(waste.status).toBe(200);
    expect(waste.body.product.stock_quantity).toBe(14);
    expect(waste.body.movement.movement_type).toBe("waste");
    expect(waste.body.movement.quantity_delta).toBe(-2);
    expect(waste.body.movement.reason).toBe("Vencido");

    const tooMuch = await httpPost<ErrorBody>(`/api/buffet/products/${aguaId}/stock`, {
      mode: "waste",
      quantity: 999,
      reason: "Prueba",
    });
    expect(tooMuch.status).toBe(409);
    expect(tooMuch.body.error).toContain("Stock insuficiente");
    expect((await productById(aguaId)).stock_quantity).toBe(14);

    const noReason = await httpPost<ErrorBody>(`/api/buffet/products/${aguaId}/stock`, {
      mode: "waste",
      quantity: 1,
    });
    expect(noReason.status).toBe(400);
    expect(noReason.body.fields?.reason).toBeTruthy();

    const zeroQty = await httpPost<ErrorBody>(`/api/buffet/products/${aguaId}/stock`, {
      mode: "purchase",
      quantity: 0,
    });
    expect(zeroQty.status).toBe(400);
    expect(zeroQty.body.fields?.quantity).toBeTruthy();

    const badMode = await httpPost<ErrorBody>(`/api/buffet/products/${aguaId}/stock`, {
      mode: "sale",
      quantity: 1,
    });
    expect(badMode.status).toBe(400);
    expect(badMode.body.fields?.mode).toBeTruthy();

    const negativeAbsolute = await httpPost<ErrorBody>(`/api/buffet/products/${aguaId}/stock`, {
      mode: "adjustment",
      new_stock: -1,
      reason: "Invalido",
    });
    expect(negativeAbsolute.status).toBe(400);

    const missingProduct = await httpPost<ErrorBody>("/api/buffet/products/no-existe/stock", {
      mode: "purchase",
      quantity: 1,
    });
    expect(missingProduct.status).toBe(404);

    const movements = await context.db.execute({
      sql: "SELECT movement_type, quantity_delta FROM buffet_stock_movements WHERE product_id = ? ORDER BY rowid",
      args: [aguaId],
    });
    expect(movements.rows.map((row) => row.movement_type)).toEqual([
      "initial",
      "purchase",
      "purchase",
      "adjustment",
      "adjustment",
      "waste",
    ]);
    expect(movements.rows.map((row) => Number(row.quantity_delta))).toEqual([10, 5, 2, 3, -4, -2]);
  });
});
describe("F43 sales transactions, snapshots and void", () => {
  let papasId = "";
  let gaseosaId = "";
  let firstSaleId = "";
  let mergedSaleId = "";

  it("creates a sale transaction with price and cost snapshots and decrements stock", async () => {
    const baseline = admin.buffetReport({ period: "today" });
    expect(baseline.sales_count).toBe(0);

    const papas = await createProduct({
      name: "Papas fritas",
      category: "Snacks",
      barcode: "PAP-1",
      cost_price_ars: 400,
      margin_percent: 50,
      initial_stock: 10,
    });
    const gaseosa = await createProduct({
      name: "Gaseosa",
      category: "Bebidas",
      cost_price_ars: 300,
      margin_percent: 50,
      sale_price_ars: 450,
      initial_stock: 5,
    });
    papasId = papas.id;
    gaseosaId = gaseosa.id;
    expect(papas.sale_price_ars).toBe(600);

    const created = await httpPost<BuffetSale>("/api/buffet/sales", {
      items: [
        { product_id: papasId, quantity: 2 },
        { product_id: gaseosaId, quantity: 1 },
      ],
      payment_method: "cash",
      notes: "Mesa 1",
    });
    expect(created.status).toBe(201);
    const sale = created.body;
    firstSaleId = sale.id;
    expect(sale.status).toBe("completed");
    expect(sale.payment_method).toBe("cash");
    expect(sale.notes).toBe("Mesa 1");
    expect(sale.business_date).toBe(admin.argentinaDateISO());
    expect(Number.isNaN(Date.parse(sale.sold_at))).toBe(false);
    expect(sale.total_ars).toBe(1650);
    expect(sale.items).toHaveLength(2);
    expect(sale.items[0]).toMatchObject({
      product_id: papasId,
      product_name: "Papas fritas",
      quantity: 2,
      unit_price_ars: 600,
      unit_cost_ars: 400,
      subtotal_ars: 1200,
      cost_subtotal_ars: 800,
    });
    expect(sale.items[1]).toMatchObject({
      product_id: gaseosaId,
      product_name: "Gaseosa",
      quantity: 1,
      unit_price_ars: 450,
      unit_cost_ars: 300,
      subtotal_ars: 450,
      cost_subtotal_ars: 300,
    });

    expect((await productById(papasId)).stock_quantity).toBe(8);
    expect((await productById(gaseosaId)).stock_quantity).toBe(4);

    const movements = await context.db.execute({
      sql: "SELECT * FROM buffet_stock_movements WHERE sale_id = ? ORDER BY rowid",
      args: [sale.id],
    });
    expect(movements.rows).toHaveLength(2);
    expect(movements.rows[0].movement_type).toBe("sale");
    expect(Number(movements.rows[0].quantity_delta)).toBe(-2);
    expect(Number(movements.rows[0].unit_cost_ars)).toBe(400);
    expect(Number(movements.rows[1].quantity_delta)).toBe(-1);
    expect(Number(movements.rows[1].unit_cost_ars)).toBe(300);
  });
  it("keeps historical snapshots, merges duplicate lines and validates sale input", async () => {
    await httpPost(`/api/buffet/products/${papasId}`, { cost_price_ars: 500, sale_price_ars: 700 });

    const today = admin.argentinaDateISO();
    const listed = await httpGet<BuffetSale[]>(`/api/buffet/sales?date=${today}`);
    expect(listed.status).toBe(200);
    const historical = listed.body.find((sale) => sale.id === firstSaleId);
    expect(historical?.items[0].unit_price_ars).toBe(600);
    expect(historical?.items[0].unit_cost_ars).toBe(400);

    const merged = await httpPost<BuffetSale>("/api/buffet/sales", {
      items: [
        { product_id: papasId, quantity: 1 },
        { product_id: papasId, quantity: 2 },
      ],
      payment_method: "transfer",
    });
    expect(merged.status).toBe(201);
    mergedSaleId = merged.body.id;
    expect(merged.body.notes).toBeNull();
    expect(merged.body.items).toHaveLength(1);
    expect(merged.body.items[0]).toMatchObject({
      product_id: papasId,
      quantity: 3,
      unit_price_ars: 700,
      unit_cost_ars: 500,
      subtotal_ars: 2100,
      cost_subtotal_ars: 1500,
    });
    expect(merged.body.total_ars).toBe(2100);
    expect((await productById(papasId)).stock_quantity).toBe(5);

    const badPayment = await httpPost<ErrorBody>("/api/buffet/sales", {
      items: [{ product_id: papasId, quantity: 1 }],
      payment_method: "card",
    });
    expect(badPayment.status).toBe(400);
    expect(badPayment.body.fields?.payment_method).toBeTruthy();

    const emptyItems = await httpPost<ErrorBody>("/api/buffet/sales", {
      items: [],
      payment_method: "cash",
    });
    expect(emptyItems.status).toBe(400);
    expect(emptyItems.body.fields?.items).toBeTruthy();

    const badQty = await httpPost<ErrorBody>("/api/buffet/sales", {
      items: [{ product_id: papasId, quantity: 0 }],
      payment_method: "cash",
    });
    expect(badQty.status).toBe(400);
    expect(badQty.body.fields?.items).toBeTruthy();

    const missingProduct = await httpPost<ErrorBody>("/api/buffet/sales", {
      items: [{ product_id: "no-existe", quantity: 1 }],
      payment_method: "cash",
    });
    expect(missingProduct.status).toBe(422);

    await httpPost(`/api/buffet/products/${gaseosaId}`, { is_active: 0 });
    const archived = await httpPost<ErrorBody>("/api/buffet/sales", {
      items: [{ product_id: gaseosaId, quantity: 1 }],
      payment_method: "cash",
    });
    expect(archived.status).toBe(422);
    expect(archived.body.error).toContain("archivado");
    await httpPost(`/api/buffet/products/${gaseosaId}`, { is_active: 1 });
  });
  it("returns 409 on insufficient stock without partial writes", async () => {
    const salesBefore = await context.db.execute("SELECT COUNT(*) AS n FROM buffet_sales");
    const movementsBefore = await context.db.execute(
      "SELECT COUNT(*) AS n FROM buffet_stock_movements"
    );
    const itemsBefore = await context.db.execute("SELECT COUNT(*) AS n FROM buffet_sale_items");

    const result = await httpPost<ErrorBody>("/api/buffet/sales", {
      items: [
        { product_id: gaseosaId, quantity: 2 },
        { product_id: papasId, quantity: 999 },
      ],
      payment_method: "transfer",
    });
    expect(result.status).toBe(409);
    expect(result.body.error).toContain("Stock insuficiente");
    expect(result.body.error).toContain("Papas fritas");

    expect((await productById(gaseosaId)).stock_quantity).toBe(4);
    expect((await productById(papasId)).stock_quantity).toBe(5);
    const salesAfter = await context.db.execute("SELECT COUNT(*) AS n FROM buffet_sales");
    const movementsAfter = await context.db.execute(
      "SELECT COUNT(*) AS n FROM buffet_stock_movements"
    );
    const itemsAfter = await context.db.execute("SELECT COUNT(*) AS n FROM buffet_sale_items");
    expect(Number(salesAfter.rows[0].n)).toBe(Number(salesBefore.rows[0].n));
    expect(Number(movementsAfter.rows[0].n)).toBe(Number(movementsBefore.rows[0].n));
    expect(Number(itemsAfter.rows[0].n)).toBe(Number(itemsBefore.rows[0].n));
  });

  it("validates sales list query parameters", async () => {
    const badDate = await httpGet<ErrorBody>("/api/buffet/sales?date=2026-13-40");
    expect(badDate.status).toBe(400);
    const onlyFrom = await httpGet<ErrorBody>("/api/buffet/sales?from=2026-01-01");
    expect(onlyFrom.status).toBe(400);
    const reversed = await httpGet<ErrorBody>("/api/buffet/sales?from=2026-02-01&to=2026-01-01");
    expect(reversed.status).toBe(400);
    const range = await httpGet<BuffetSale[]>(
      `/api/buffet/sales?from=${admin.argentinaDateISO()}&to=${admin.argentinaDateISO()}`
    );
    expect(range.status).toBe(200);
    expect(range.body.length).toBeGreaterThanOrEqual(2);
  });
  it("voids a completed sale, restores stock with reversing movements and excludes it from reports", async () => {
    const voided = await httpPost<BuffetSale>(`/api/buffet/sales/${firstSaleId}/void`, {
      reason: "Cobro duplicado",
    });
    expect(voided.status).toBe(200);
    expect(voided.body.status).toBe("voided");
    expect(voided.body.voided_at).toBeTruthy();
    expect(voided.body.void_reason).toBe("Cobro duplicado");
    expect(voided.body.items).toHaveLength(2);

    expect((await productById(papasId)).stock_quantity).toBe(7);
    expect((await productById(gaseosaId)).stock_quantity).toBe(5);

    const movements = await context.db.execute({
      sql: "SELECT * FROM buffet_stock_movements WHERE sale_id = ? AND movement_type = 'void_sale' ORDER BY rowid",
      args: [firstSaleId],
    });
    expect(movements.rows).toHaveLength(2);
    expect(Number(movements.rows[0].quantity_delta)).toBe(2);
    expect(Number(movements.rows[0].unit_cost_ars)).toBe(400);
    expect(movements.rows[0].reason).toBe("Cobro duplicado");
    expect(Number(movements.rows[1].quantity_delta)).toBe(1);
    expect(Number(movements.rows[1].unit_cost_ars)).toBe(300);

    const again = await httpPost<ErrorBody>(`/api/buffet/sales/${firstSaleId}/void`, {
      reason: "Otra vez",
    });
    expect(again.status).toBe(409);
    expect(again.body.error).toContain("anulada");
    expect((await productById(papasId)).stock_quantity).toBe(7);
    expect((await productById(gaseosaId)).stock_quantity).toBe(5);

    const missing = await httpPost<ErrorBody>("/api/buffet/sales/no-existe/void", {});
    expect(missing.status).toBe(404);

    const report = admin.buffetReport({ period: "today" });
    expect(report.sales_count).toBe(1);
    expect(report.revenue_ars).toBe(2100);
    expect(report.cost_ars).toBe(1500);
    expect(report.gross_profit_ars).toBe(600);

    const listed = await httpGet<BuffetSale[]>(`/api/buffet/sales?date=${admin.argentinaDateISO()}`);
    const first = listed.body.find((sale) => sale.id === firstSaleId);
    const second = listed.body.find((sale) => sale.id === mergedSaleId);
    expect(first?.status).toBe("voided");
    expect(second?.status).toBe("completed");
  });
});
describe("F43 report KPIs, velocity, alerts and suggested purchases", () => {
  const now = new Date("2031-05-15T15:00:00.000Z");
  const oldNow = new Date("2031-03-01T15:00:00.000Z");
  let veloId = "";
  let outId = "";
  let lowId = "";
  let overMaxId = "";
  let overVeloId = "";
  let oldId = "";

  it("computes KPIs, top products, alerts, velocity and suggested purchases", async () => {
    const velo = await createProduct({
      name: "Cerveza",
      category: "Bebidas",
      cost_price_ars: 1000,
      margin_percent: 50,
      min_stock: 5,
      initial_stock: 10,
    });
    const out = await createProduct({
      name: "Agotado",
      cost_price_ars: 100,
      margin_percent: 0,
      min_stock: 2,
      initial_stock: 0,
    });
    const low = await createProduct({
      name: "Bajo",
      cost_price_ars: 200,
      margin_percent: 10,
      min_stock: 5,
      initial_stock: 3,
    });
    const overMax = await createProduct({
      name: "Exceso max",
      cost_price_ars: 50,
      margin_percent: 0,
      max_stock: 30,
      initial_stock: 30,
    });
    const overVelo = await createProduct({
      name: "Exceso veloz",
      cost_price_ars: 100,
      margin_percent: 100,
      initial_stock: 70,
    });
    const old = await createProduct({
      name: "Viejo",
      cost_price_ars: 100,
      margin_percent: 0,
      initial_stock: 20,
    });
    veloId = velo.id;
    outId = out.id;
    lowId = low.id;
    overMaxId = overMax.id;
    overVeloId = overVelo.id;
    oldId = old.id;

    admin.createBuffetSaleRecord(
      { items: [{ product_id: veloId, quantity: 4 }], payment_method: "transfer" },
      { now }
    );
    admin.createBuffetSaleRecord(
      { items: [{ product_id: overVeloId, quantity: 10 }], payment_method: "cash" },
      { now }
    );
    admin.createBuffetSaleRecord(
      { items: [{ product_id: oldId, quantity: 5 }], payment_method: "cash" },
      { now: oldNow }
    );

    const report = admin.buffetReport({ period: "today" }, { now });
    expect(report.period).toBe("today");
    expect(report.from).toBe("2031-05-15");
    expect(report.to).toBe("2031-05-15");
    expect(report.business_date).toBe("2031-05-15");
    expect(report.sales_count).toBe(2);
    expect(report.revenue_ars).toBe(8000);
    expect(report.cost_ars).toBe(5000);
    expect(report.gross_profit_ars).toBe(3000);
    expect(report.top_products).toHaveLength(2);
    expect(report.top_products[0]).toMatchObject({
      product_id: veloId,
      product_name: "Cerveza",
      quantity: 4,
      revenue_ars: 6000,
      cost_ars: 4000,
      profit_ars: 2000,
    });
    expect(report.top_products[1]).toMatchObject({
      product_id: overVeloId,
      product_name: "Exceso veloz",
      quantity: 10,
      revenue_ars: 2000,
      cost_ars: 1000,
      profit_ars: 1000,
    });
    const products = admin.listBuffetProducts({ today: "2031-05-15" });
    const veloProduct = products.find((product) => product.id === veloId);
    expect(veloProduct).toMatchObject({
      stock_quantity: 6,
      units_sold_30d: 4,
      avg_daily_sales: 0.1333,
      days_cover: 45,
      stock_status: "ok",
      suggested_purchase: 3,
      suggested_price_ars: 1500,
      actual_margin_percent: 50,
    });
    const overVeloProduct = products.find((product) => product.id === overVeloId);
    expect(overVeloProduct).toMatchObject({
      stock_quantity: 60,
      units_sold_30d: 10,
      avg_daily_sales: 0.3333,
      days_cover: 180,
      stock_status: "over",
      suggested_purchase: 0,
    });
    const oldProduct = products.find((product) => product.id === oldId);
    expect(oldProduct).toMatchObject({
      stock_quantity: 15,
      units_sold_30d: 0,
      avg_daily_sales: 0,
      days_cover: null,
      stock_status: "ok",
      suggested_purchase: 0,
    });

    const alertIds = (list: BuffetProduct[]) => list.map((product) => product.id);
    expect(alertIds(report.alerts.out_of_stock)).toContain(outId);
    expect(alertIds(report.alerts.out_of_stock)).not.toContain(veloId);
    expect(alertIds(report.alerts.low_stock)).toContain(lowId);
    expect(alertIds(report.alerts.overstock)).toContain(overMaxId);
    expect(alertIds(report.alerts.overstock)).toContain(overVeloId);
    expect(alertIds(report.alerts.overstock)).not.toContain(veloId);

    const suggestedById = new Map(
      report.suggested_purchases.map((product) => [product.id, product.suggested_purchase])
    );
    expect(suggestedById.get(veloId)).toBe(3);
    expect(suggestedById.get(outId)).toBe(2);
    expect(suggestedById.get(lowId)).toBe(2);
    expect(suggestedById.has(overVeloId)).toBe(false);

    const activeProducts = products.filter((product) => product.is_active === 1);
    const expectedCost = activeProducts.reduce(
      (sum, product) => sum + product.stock_quantity * product.cost_price_ars,
      0
    );
    const expectedSale = activeProducts.reduce(
      (sum, product) => sum + product.stock_quantity * product.sale_price_ars,
      0
    );
    expect(report.inventory).toEqual({
      active_products: activeProducts.length,
      value_cost_ars: expectedCost,
      value_sale_ars: expectedSale,
    });
  });
  it("supports month, 30d, custom ranges and rejects invalid periods", async () => {
    const month = admin.buffetReport({ period: "month" }, { now });
    expect(month.period).toBe("month");
    expect(month.from).toBe("2031-05-01");
    expect(month.to).toBe("2031-05-31");
    expect(month.sales_count).toBe(2);
    expect(month.revenue_ars).toBe(8000);

    const last30 = admin.buffetReport({ period: "30d" }, { now });
    expect(last30.period).toBe("30d");
    expect(last30.from).toBe("2031-04-16");
    expect(last30.to).toBe("2031-05-15");
    expect(last30.sales_count).toBe(2);
    expect(last30.revenue_ars).toBe(8000);

    const sameDay = admin.buffetReport({ from: "2031-05-15", to: "2031-05-15" }, { now });
    expect(sameDay.period).toBe("custom");
    expect(sameDay.sales_count).toBe(2);

    const emptyRange = admin.buffetReport({ from: "2031-05-16", to: "2031-05-20" }, { now });
    expect(emptyRange.sales_count).toBe(0);
    expect(emptyRange.revenue_ars).toBe(0);
    expect(emptyRange.top_products).toEqual([]);

    const oldDay = admin.buffetReport({ from: "2031-03-01", to: "2031-03-01" }, { now });
    expect(oldDay.sales_count).toBe(1);
    expect(oldDay.revenue_ars).toBe(500);
    expect(oldDay.cost_ars).toBe(500);
    expect(oldDay.gross_profit_ars).toBe(0);

    expect(() => admin.buffetReport({ period: "year" }, { now })).toThrow("Período inválido");
    expect(() => admin.buffetReport({ from: "2031-05-20", to: "2031-05-01" }, { now })).toThrow();

    const httpToday = await httpGet<BuffetReport>("/api/buffet/report?period=today");
    expect(httpToday.status).toBe(200);
    expect(typeof httpToday.body.sales_count).toBe("number");
    expect(Array.isArray(httpToday.body.alerts.out_of_stock)).toBe(true);
    expect(httpToday.body.inventory.active_products).toBeGreaterThan(0);

    const httpBad = await httpGet<ErrorBody>("/api/buffet/report?period=year");
    expect(httpBad.status).toBe(400);
  });

  it("excludes voided sales from velocity and KPIs and archived products from inventory", async () => {
    const voided = await createProduct({
      name: "Anulable",
      cost_price_ars: 300,
      margin_percent: 0,
      initial_stock: 10,
    });
    const sale = admin.createBuffetSaleRecord(
      { items: [{ product_id: voided.id, quantity: 2 }], payment_method: "cash" },
      { now }
    );
    const withSale = admin.buffetReport({ period: "today" }, { now });
    expect(withSale.sales_count).toBe(3);
    expect(withSale.revenue_ars).toBe(8600);
    admin.voidBuffetSaleRecord(sale.id, { reason: "Prueba" });
    const afterVoid = admin.buffetReport({ period: "today" }, { now });
    expect(afterVoid.sales_count).toBe(2);
    expect(afterVoid.revenue_ars).toBe(8000);
    const product = admin
      .listBuffetProducts({ today: "2031-05-15" })
      .find((item) => item.id === voided.id);
    expect(product?.units_sold_30d).toBe(0);
    expect(product?.stock_quantity).toBe(10);

    const archivable = await createProduct({
      name: "Archivable",
      cost_price_ars: 100,
      margin_percent: 100,
      initial_stock: 5,
    });
    const before = admin.buffetReport({ period: "today" }, { now });
    expect(before.inventory.value_cost_ars).toBeGreaterThanOrEqual(500);
    await httpPost(`/api/buffet/products/${archivable.id}`, { is_active: 0 });
    const after = admin.buffetReport({ period: "today" }, { now });
    expect(after.inventory.active_products).toBe(before.inventory.active_products - 1);
    expect(after.inventory.value_cost_ars).toBe(before.inventory.value_cost_ars - 500);
    expect(after.inventory.value_sale_ars).toBe(before.inventory.value_sale_ars - 1000);
  });
});
describe("F43 dataVersion", () => {
  it("changes on buffet product, stock, sale and void writes", async () => {
    const before = admin.dataVersion();
    expect(before).toMatch(/^[0-9a-f]{32}$/);

    const product = admin.createBuffetProductRecord({
      name: "Version test",
      cost_price_ars: 100,
      margin_percent: 0,
      initial_stock: 2,
    });
    const afterCreate = admin.dataVersion();
    expect(afterCreate).not.toBe(before);

    await new Promise((resolve) => setTimeout(resolve, 5));
    admin.updateBuffetProductRecord(product.id, { name: "Version test 2" });
    const afterUpdate = admin.dataVersion();
    expect(afterUpdate).not.toBe(afterCreate);

    admin.adjustBuffetStockRecord(product.id, { mode: "purchase", quantity: 1 });
    const afterStock = admin.dataVersion();
    expect(afterStock).not.toBe(afterUpdate);

    const sale = admin.createBuffetSaleRecord({
      items: [{ product_id: product.id, quantity: 1 }],
      payment_method: "cash",
    });
    const afterSale = admin.dataVersion();
    expect(afterSale).not.toBe(afterStock);

    admin.voidBuffetSaleRecord(sale.id, { reason: "Prueba" });
    const afterVoid = admin.dataVersion();
    expect(afterVoid).not.toBe(afterSale);
  });

  it("declares buffet counts and timestamps in the signature SQL", () => {
    const source = readSource("admin/server.mjs");
    expect(source).toContain("FROM buffet_products");
    expect(source).toContain("FROM buffet_sales");
    expect(source).toContain("FROM buffet_stock_movements");
    expect(source).toMatch(/MAX\(updated_at\)[^`]*buffet_products/);
    expect(source).toContain("America/Argentina/Buenos_Aires");
  });
});
describe("F43 admin UI wiring", () => {
  it("wires the Buffet screen into App, types, API and Dashboard", () => {
    const types = readSource("admin/src/types.ts");
    expect(types).toContain('| "buffet";');
    expect(types).toContain("export interface BuffetProduct");
    expect(types).toContain("export interface BuffetSale");
    expect(types).toContain("export interface BuffetReport");

    const api = readSource("admin/src/api.ts");
    expect(api).toContain("export const fetchBuffetProducts");
    expect(api).toContain("export const createBuffetProduct");
    expect(api).toContain("export const updateBuffetProduct");
    expect(api).toContain("export const adjustBuffetStock");
    expect(api).toContain("export const fetchBuffetSales");
    expect(api).toContain("export const createBuffetSale");
    expect(api).toContain("export const voidBuffetSale");
    expect(api).toContain("export const fetchBuffetReport");

    const app = readSource("admin/src/App.tsx");
    expect(app).toContain('import { Buffet } from "./screens/Buffet";');
    expect(app).toContain('{ id: "buffet", label: "Buffet", icon: "buffet" }');
    expect(app).toContain('buffet: { title: "Buffet"');
    expect(app).toContain('<Buffet />');
    expect(app).toContain("onNavigate={setScreen}");

    const dashboard = readSource("admin/src/screens/Dashboard.tsx");
    expect(dashboard).toContain("fetchBuffetReport");
    expect(dashboard).toContain("Buffet · hoy");
    expect(dashboard).toContain('onNavigate?.("buffet")');
    expect(dashboard).toContain("sin stock");
    expect(dashboard).toContain("stock bajo");
  });

  it("exposes the required Buffet tabs, flows and labels", () => {
    const screen = readSource("admin/src/screens/Buffet.tsx");
    for (const text of [
      "Venta rápida",
      "Productos",
      "Alertas",
      "Reportes",
      "Efectivo",
      "Transferencia",
      "Código de barras",
      "Buscar producto",
      "Confirmar venta",
      "Anular venta",
      "Confirmar anulación",
      "Precio sugerido",
      "Usar precio sugerido",
      "Ajustar stock",
      "Archivar",
      "Reactivar",
      "Sin stock",
      "Stock bajo",
      "Exceso de stock",
      "Compras sugeridas",
      "Reporte Buffet separado de Cierres",
      "Caja del buffet separada de Cierres",
      "Top productos del mes",
      "Inventario",
      "aria-label",
    ]) {
      expect(screen).toContain(text);
    }
    expect(screen).not.toMatch(/\\u[0-9a-fA-F]{4}/);
    expect(screen).toContain("Cantidad de ");
    expect(screen).toContain("useDataVersion");
  });

  it("keeps Buffet reports separate from Cierres", () => {
    const closures = readSource("admin/src/screens/Closures.tsx");
    expect(closures).not.toContain("Buffet");
    expect(closures).not.toContain("buffet");

    const server = readSource("admin/server.mjs");
    const start = server.indexOf("function closureRows(");
    const end = server.indexOf("function topFavorites(");
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    expect(server.slice(start, end)).not.toContain("buffet");

    for (const route of [
      '"/api/buffet/products"',
      "buffet\\/products\\/([^/]+)\\/stock",
      '"/api/buffet/products',
      '"/api/buffet/sales"',
      "buffet\\/sales\\/([^/]+)\\/void",
      '"/api/buffet/report"',
    ]) {
      expect(server).toContain(route);
    }
  });
});