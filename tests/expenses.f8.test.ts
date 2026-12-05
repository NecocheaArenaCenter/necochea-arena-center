import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, type TestDatabase } from "./helpers/test-db";

type ClosureDay = {
  date: string;
  revenue: number;
  expenses: number;
  net: number;
  reservations: number;
  pending: number;
  cancelled: number;
};

type ClosuresPayload = {
  from: string;
  to: string;
  month: string | null;
  revenue: number;
  expenses: number;
  net: number;
  reservations: number;
  pending: number;
  cancelled: number;
  byDay: ClosureDay[];
};

type ExpenseCategoryRow = {
  id: string;
  name: string;
  position: number;
  is_active: number;
  created_at: string;
  updated_at: string;
};

type ExpenseRow = {
  id: string;
  date: string;
  category_id: string;
  category_name: string;
  description: string;
  amount_ars: number;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

type AdminModule = {
  closures: (args: { from: string; to: string; month?: string | null }) => ClosuresPayload;
  listExpenseCategories: () => ExpenseCategoryRow[];
  createExpenseCategoryRecord: (body: Record<string, unknown>) => ExpenseCategoryRow;
  updateExpenseCategoryRecord: (id: string, body: Record<string, unknown>) => ExpenseCategoryRow;
  reorderExpenseCategories: (body: Record<string, unknown>) => ExpenseCategoryRow[];
  listExpenses: (from: string, to: string) => ExpenseRow[];
  createExpenseRecord: (body: Record<string, unknown>) => ExpenseRow;
  updateExpenseRecord: (id: string, body: Record<string, unknown>) => ExpenseRow;
  deleteExpenseRecord: (id: string) => { id: string; deleted: boolean };
  closeAdminDb: () => void;
};

let context: TestDatabase;
let admin: AdminModule;

function statusOf(error: unknown): number | undefined {
  if (typeof error !== "object" || error === null || !("status" in error)) return undefined;
  const status = (error as { status?: unknown }).status;
  return typeof status === "number" ? status : undefined;
}

function fieldsOf(error: unknown): Record<string, string> {
  if (typeof error !== "object" || error === null || !("fields" in error)) return {};
  const fields = (error as { fields?: unknown }).fields;
  return typeof fields === "object" && fields !== null ? (fields as Record<string, string>) : {};
}

function caught(fn: () => unknown): unknown {
  try {
    fn();
  } catch (error) {
    return error;
  }
  return undefined;
}

type ReservationInput = {
  id: string;
  date: string;
  status?: string;
  paymentStatus?: string;
  totalPriceArs?: number;
};

// Closures only need reservation rows, not slots or boxes, so this inserts the
// full required column set directly through the test database connection.
async function insertReservation(input: ReservationInput): Promise<void> {
  await context.db.execute(
    `INSERT INTO reservations (
       id, date, end_date, start_time, end_time, duration_hours, organizer_profile_id, status,
       payment_method, payment_status, visibility, hourly_price_ars, total_price_ars,
       extras_total_ars, final_amount_ars, source, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      input.id,
      input.date,
      input.date,
      "18:00",
      "19:00",
      1,
      "p-test-org",
      input.status ?? "reserved",
      "cash",
      input.paymentStatus ?? "approved",
      "public",
      input.totalPriceArs ?? 0,
      input.totalPriceArs ?? 0,
      0,
      null,
      "admin",
      "2031-01-01T00:00:00.000Z",
      "2031-01-01T00:00:00.000Z",
    ]
  );
}

beforeAll(async () => {
  context = await createTestDatabase();
  process.env.ADMIN_DB_PATH = context.dbPath;
  const specifier = new URL("../admin/server.mjs", import.meta.url).href;
  admin = (await import(/* @vite-ignore */ specifier)) as AdminModule;
});

afterAll(() => {
  admin.closeAdminDb();
  context.cleanup();
});

describe("F8 closures revenue", () => {
  it("counts approved revenue only, keeping pending and cancelled counts apart", async () => {
    const date = "2031-01-10";
    await insertReservation({
      id: "res-f8-approved",
      date,
      status: "reserved",
      paymentStatus: "approved",
      totalPriceArs: 10000,
    });
    await insertReservation({
      id: "res-f8-pending",
      date,
      status: "pending_payment",
      paymentStatus: "pending",
      totalPriceArs: 5000,
    });
    await insertReservation({
      id: "res-f8-cancelled",
      date,
      status: "cancelled",
      paymentStatus: "approved",
      totalPriceArs: 9999,
    });

    const payload = admin.closures({ from: date, to: date, month: null });
    expect(payload.revenue).toBe(10000);
    expect(payload.expenses).toBe(0);
    expect(payload.net).toBe(10000);
    expect(payload.reservations).toBe(1);
    expect(payload.pending).toBe(1);
    expect(payload.cancelled).toBe(1);
    expect(payload.byDay).toHaveLength(1);
    expect(payload.byDay[0]).toMatchObject({
      date,
      revenue: 10000,
      expenses: 0,
      net: 10000,
      reservations: 1,
      pending: 1,
      cancelled: 1,
    });
  });
});

describe("F8 expense CRUD", () => {
  it("creates, edits, lists and hard deletes an expense", async () => {
    const date = "2031-02-05";
    const created = admin.createExpenseRecord({
      date,
      category_id: "expcat-insumos",
      description: "Compra de insumos",
      amount_ars: 1500,
    });
    expect(created.date).toBe(date);
    expect(created.category_id).toBe("expcat-insumos");
    expect(created.category_name).toBe("Insumos");
    expect(created.description).toBe("Compra de insumos");
    expect(created.amount_ars).toBe(1500);
    expect(created.created_by).toBe("admin-local");

    const updated = admin.updateExpenseRecord(created.id, {
      description: "Compra actualizada",
      amount_ars: 2000,
    });
    expect(updated.id).toBe(created.id);
    expect(updated.description).toBe("Compra actualizada");
    expect(updated.amount_ars).toBe(2000);
    expect(updated.category_name).toBe("Insumos");

    const listed = admin.listExpenses(date, date);
    expect(listed.map((row) => row.id)).toContain(created.id);

    const removed = admin.deleteExpenseRecord(created.id);
    expect(removed).toEqual({ id: created.id, deleted: true });
    expect(admin.listExpenses(date, date)).toHaveLength(0);

    const day = admin.closures({ from: date, to: date, month: null }).byDay[0];
    expect(day?.expenses ?? 0).toBe(0);
  });
});

describe("F8 expense categories", () => {
  it("creates, renames, reorders and toggles categories, and only accepts active ones", async () => {
    const first = admin.createExpenseCategoryRecord({ name: "Test Cat" });
    expect(first.name).toBe("Test Cat");
    expect(first.is_active).toBe(1);

    const renamed = admin.updateExpenseCategoryRecord(first.id, {
      name: "Test Cat Renombrada",
      position: 3,
    });
    expect(renamed.name).toBe("Test Cat Renombrada");
    expect(renamed.position).toBe(3);

    const second = admin.createExpenseCategoryRecord({ name: "Test Cat 2" });
    const reordered = admin.reorderExpenseCategories({ order: [second.id, first.id] });
    expect(reordered.find((category) => category.id === second.id)?.position).toBe(0);
    expect(reordered.find((category) => category.id === first.id)?.position).toBe(1);

    const inactive = admin.updateExpenseCategoryRecord(first.id, { is_active: 0 });
    expect(inactive.is_active).toBe(0);

    const error = caught(() =>
      admin.createExpenseRecord({
        date: "2031-03-07",
        category_id: first.id,
        description: "Gasto con categoría inactiva",
        amount_ars: 100,
      })
    );
    expect(statusOf(error)).toBe(422);
    expect(fieldsOf(error).category_id).toBeTruthy();

    const reactivated = admin.updateExpenseCategoryRecord(first.id, { is_active: 1 });
    expect(reactivated.is_active).toBe(1);

    const expense = admin.createExpenseRecord({
      date: "2031-03-07",
      category_id: first.id,
      description: "Gasto con categoría activa",
      amount_ars: 100,
    });
    expect(expense.category_id).toBe(first.id);
    expect(expense.category_name).toBe("Test Cat Renombrada");
  });
});

describe("F8 net math", () => {
  it("subtracts same-day expenses from approved revenue", async () => {
    const date = "2031-04-15";
    await insertReservation({
      id: "res-f8-net",
      date,
      status: "reserved",
      paymentStatus: "approved",
      totalPriceArs: 10000,
    });
    admin.createExpenseRecord({
      date,
      category_id: "expcat-sueldos",
      description: "Sueldos parciales",
      amount_ars: 1500,
    });
    admin.createExpenseRecord({
      date,
      category_id: "expcat-alquiler",
      description: "Alquiler parcial",
      amount_ars: 2500,
    });

    const payload = admin.closures({ from: date, to: date, month: null });
    expect(payload.revenue).toBe(10000);
    expect(payload.expenses).toBe(4000);
    expect(payload.net).toBe(6000);
    expect(payload.byDay[0]).toMatchObject({
      date,
      revenue: 10000,
      expenses: 4000,
      net: 6000,
    });
  });
});

describe("F8 expense validation", () => {
  it("returns per-field errors for bad dates, categories, descriptions and amounts", () => {
    const invalidDate = caught(() =>
      admin.createExpenseRecord({
        date: "2031-02-30",
        category_id: "expcat-insumos",
        description: "Fecha imposible",
        amount_ars: 100,
      })
    );
    expect(statusOf(invalidDate)).toBe(400);
    expect(fieldsOf(invalidDate).date).toBeTruthy();

    const missingCategory = caught(() =>
      admin.createExpenseRecord({
        date: "2031-05-01",
        category_id: "expcat-missing",
        description: "Categoría inexistente",
        amount_ars: 100,
      })
    );
    expect(statusOf(missingCategory)).toBe(422);
    expect(fieldsOf(missingCategory).category_id).toBeTruthy();

    const emptyDescription = caught(() =>
      admin.createExpenseRecord({
        date: "2031-05-01",
        category_id: "expcat-insumos",
        description: "   ",
        amount_ars: 100,
      })
    );
    expect(statusOf(emptyDescription)).toBe(400);
    expect(fieldsOf(emptyDescription).description).toBeTruthy();

    const negativeAmount = caught(() =>
      admin.createExpenseRecord({
        date: "2031-05-01",
        category_id: "expcat-insumos",
        description: "Importe negativo",
        amount_ars: -100,
      })
    );
    expect(statusOf(negativeAmount)).toBe(400);
    expect(fieldsOf(negativeAmount).amount_ars).toBeTruthy();

    const fractionalAmount = caught(() =>
      admin.createExpenseRecord({
        date: "2031-05-01",
        category_id: "expcat-insumos",
        description: "Importe fraccionario",
        amount_ars: 10.5,
      })
    );
    expect(statusOf(fractionalAmount)).toBe(400);
    expect(fieldsOf(fractionalAmount).amount_ars).toBeTruthy();
  });
});

describe("F8 partial update guards", () => {
  it("rejects a blank description on update and keeps the stored value", () => {
    const created = admin.createExpenseRecord({
      date: "2031-07-10",
      category_id: "expcat-otros",
      description: "Descripción original",
      amount_ars: 500,
    });

    const error = caught(() =>
      admin.updateExpenseRecord(created.id, { description: "   " })
    );
    expect(statusOf(error)).toBe(400);
    expect(fieldsOf(error).description).toBeTruthy();

    const stored = admin
      .listExpenses("2031-07-10", "2031-07-10")
      .find((row) => row.id === created.id);
    expect(stored?.description).toBe("Descripción original");
  });

  it("rejects a blank category name on update and keeps the stored name", () => {
    const category = admin.createExpenseCategoryRecord({ name: "Guard Cat" });

    const error = caught(() =>
      admin.updateExpenseCategoryRecord(category.id, { name: "" })
    );
    expect(statusOf(error)).toBe(400);
    expect(fieldsOf(error).name).toBeTruthy();

    const stored = admin
      .listExpenseCategories()
      .find((row) => row.id === category.id);
    expect(stored?.name).toBe("Guard Cat");
  });
});

describe("F8 month aggregation", () => {
  it("merges reservation revenue and expenses per day, including expense-only days", async () => {
    await insertReservation({
      id: "res-f8-month-a",
      date: "2031-06-03",
      status: "reserved",
      paymentStatus: "approved",
      totalPriceArs: 8000,
    });
    await insertReservation({
      id: "res-f8-month-b",
      date: "2031-06-10",
      status: "reserved",
      paymentStatus: "approved",
      totalPriceArs: 12000,
    });
    admin.createExpenseRecord({
      date: "2031-06-03",
      category_id: "expcat-servicios",
      description: "Servicios de junio",
      amount_ars: 1000,
    });
    admin.createExpenseRecord({
      date: "2031-06-10",
      category_id: "expcat-insumos",
      description: "Insumos de junio",
      amount_ars: 2000,
    });
    admin.createExpenseRecord({
      date: "2031-06-10",
      category_id: "expcat-otros",
      description: "Otros de junio",
      amount_ars: 500,
    });
    admin.createExpenseRecord({
      date: "2031-06-20",
      category_id: "expcat-impuestos",
      description: "Solo gasto",
      amount_ars: 300,
    });

    const payload = admin.closures({ from: "2031-06-01", to: "2031-06-30", month: "2031-06" });
    expect(payload.month).toBe("2031-06");
    expect(payload.byDay.map((day) => day.date)).toEqual([
      "2031-06-03",
      "2031-06-10",
      "2031-06-20",
    ]);
    expect(payload.byDay[0]).toMatchObject({ revenue: 8000, expenses: 1000, net: 7000 });
    expect(payload.byDay[1]).toMatchObject({ revenue: 12000, expenses: 2500, net: 9500 });
    expect(payload.byDay[2]).toMatchObject({ revenue: 0, expenses: 300, net: -300 });
    expect(payload.revenue).toBe(20000);
    expect(payload.expenses).toBe(3800);
    expect(payload.net).toBe(16200);
    expect(payload.reservations).toBe(2);
    expect(payload.pending).toBe(0);
    expect(payload.cancelled).toBe(0);
  });
});
