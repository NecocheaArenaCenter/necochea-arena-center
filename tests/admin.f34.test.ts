import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, type TestDatabase } from "./helpers/test-db";

type UpdatePhoneResult = {
  id: string;
  username: string;
  phone: string;
  phone_display: string;
  phone_verified_at: string | null;
};

type AdminModule = {
  createUserRecord: (body: Record<string, unknown>) => { id: string; username: string };
  updateUserPhoneRecord: (id: string, body: Record<string, unknown>) => UpdatePhoneResult;
  listPendingWelcomes: () => Array<{
    profile_id: string;
    username: string;
    phone: string;
    phone_display: string;
  }>;
  closeAdminDb: () => void;
};

let context: TestDatabase;
let admin: AdminModule;
let seq = 0;

function statusOf(error: unknown): number | undefined {
  if (typeof error !== "object" || error === null || !("status" in error)) return undefined;
  const status = (error as { status?: unknown }).status;
  return typeof status === "number" ? status : undefined;
}

function messageOf(error: unknown): string {
  if (typeof error !== "object" || error === null || !("message" in error)) return "";
  const message = (error as { message?: unknown }).message;
  return typeof message === "string" ? message : "";
}

function fieldsOf(error: unknown): Record<string, string> | undefined {
  if (typeof error !== "object" || error === null || !("fields" in error)) return undefined;
  const fields = (error as { fields?: Record<string, string> }).fields;
  return fields && typeof fields === "object" ? fields : undefined;
}

function caught(fn: () => unknown): unknown {
  try {
    fn();
  } catch (error) {
    return error;
  }
  return undefined;
}

function readSource(relative: string) {
  return readFileSync(fileURLToPath(new URL(`../${relative}`, import.meta.url)), "utf8");
}

async function insertProfile(overrides: {
  phone?: string;
  role?: string;
  isDemo?: number;
  phoneVerifiedAt?: string | null;
} = {}) {
  seq += 1;
  const id = `p-f34-${seq}`;
  const username = `f34_user_${seq}`;
  await context.db.execute({
    sql: `INSERT INTO profiles
            (id, username, full_name, phone, role, is_demo, created_at, phone_verified_at)
          VALUES (?, ?, 'F34 Test User', ?, ?, ?, '2030-01-01T00:00:00.000Z', ?)`,
    args: [
      id,
      username,
      overrides.phone ?? "+5492262000000",
      overrides.role ?? "user",
      overrides.isDemo ?? 0,
      overrides.phoneVerifiedAt === undefined
        ? "2030-01-02T03:04:05.000Z"
        : overrides.phoneVerifiedAt,
    ],
  });
  return { id, username };
}

async function profileRow(id: string) {
  const result = await context.db.execute({
    sql: "SELECT phone, phone_verified_at, is_demo, role FROM profiles WHERE id = ?",
    args: [id],
  });
  return result.rows[0] as
    | { phone: string; phone_verified_at: string | null; is_demo: number; role: string }
    | undefined;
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

describe("F34 admin edit-phone API", () => {
  it("normalizes area + number to canonical +549 and returns the compact shape", async () => {
    const profile = await insertProfile();
    const result = admin.updateUserPhoneRecord(profile.id, {
      phone_area: "2262",
      phone_number: "217319",
    });

    expect(result).toEqual({
      id: profile.id,
      username: profile.username,
      phone: "+5492262217319",
      phone_display: "+54 9 2262 217319",
      phone_verified_at: "2030-01-02T03:04:05.000Z",
    });
    expect(Object.keys(result).sort()).toEqual([
      "id",
      "phone",
      "phone_display",
      "phone_verified_at",
      "username",
    ]);

    const row = await profileRow(profile.id);
    expect(row?.phone).toBe("+5492262217319");
    expect(row?.phone_verified_at).toBe("2030-01-02T03:04:05.000Z");
  });

  it("accepts full phone forms (+54, 0/15 local and bare national)", async () => {
    const profile = await insertProfile();

    expect(
      admin.updateUserPhoneRecord(profile.id, { phone: "+54 9 11 1234-5678" }).phone
    ).toBe("+5491112345678");
    expect(
      admin.updateUserPhoneRecord(profile.id, { phone: "011 15 1234-5678" }).phone
    ).toBe("+5491112345678");
    expect(
      admin.updateUserPhoneRecord(profile.id, { phone: "02262 15 217319" }).phone
    ).toBe("+5492262217319");
    expect(
      admin.updateUserPhoneRecord(profile.id, { phone: "2262 217319" }).phone
    ).toBe("+5492262217319");

    const row = await profileRow(profile.id);
    expect(row?.phone).toBe("+5492262217319");
  });

  it("rejects invalid or empty phones with 400 and fields.phone", async () => {
    const profile = await insertProfile();
    const before = await profileRow(profile.id);
    const invalidBodies: Array<Record<string, unknown>> = [
      {},
      { phone_area: "", phone_number: "" },
      { phone_area: "2262", phone_number: "" },
      { phone_area: "2262", phone_number: "123" },
      { phone_area: "02262", phone_number: "217319" },
      { phone: "" },
      { phone: "abc" },
      { phone: "+54 9 123" },
      { phone: "000 000 0000" },
    ];

    for (const body of invalidBodies) {
      const error = caught(() => admin.updateUserPhoneRecord(profile.id, body));
      expect(statusOf(error)).toBe(400);
      const fields = fieldsOf(error);
      expect(fields?.phone).toBeTruthy();
      expect(fields?.phone).toMatch(/tel[eé]fono|c[oó]digo de [aá]rea/i);
    }

    expect(await profileRow(profile.id)).toEqual(before);
  });

  it("rejects a non-object body with 400", async () => {
    const error = caught(() =>
      admin.updateUserPhoneRecord("p-f34-any", [] as unknown as Record<string, unknown>)
    );
    expect(statusOf(error)).toBe(400);
  });

  it("returns 404 for an unknown profile", () => {
    const error = caught(() =>
      admin.updateUserPhoneRecord("p-f34-missing", {
        phone_area: "2262",
        phone_number: "217319",
      })
    );
    expect(statusOf(error)).toBe(404);
    expect(messageOf(error)).toContain("No existe el usuario");
  });

  it("rejects a demo profile with 409 and leaves the row intact", async () => {
    const demo = await insertProfile({ isDemo: 1, phone: "+5492262000000" });
    const before = await profileRow(demo.id);
    const error = caught(() =>
      admin.updateUserPhoneRecord(demo.id, { phone_area: "2262", phone_number: "217319" })
    );
    expect(statusOf(error)).toBe(409);
    expect(messageOf(error)).toContain("demo");
    expect(await profileRow(demo.id)).toEqual(before);
  });

  it("allows editing an admin profile", async () => {
    const adminProfile = await insertProfile({ role: "admin" });
    const result = admin.updateUserPhoneRecord(adminProfile.id, {
      phone_area: "2262",
      phone_number: "333444",
    });
    expect(result.phone).toBe("+5492262333444");
    expect((await profileRow(adminProfile.id))?.phone).toBe("+5492262333444");
  });

  it("does not change phone_verified_at for verified or pending profiles", async () => {
    const verified = await insertProfile({
      phoneVerifiedAt: "2031-05-06T07:08:09.000Z",
    });
    const pending = await insertProfile({ phoneVerifiedAt: null });

    const verifiedResult = admin.updateUserPhoneRecord(verified.id, {
      phone_area: "2262",
      phone_number: "217319",
    });
    const pendingResult = admin.updateUserPhoneRecord(pending.id, {
      phone_area: "2262",
      phone_number: "217320",
    });

    expect(verifiedResult.phone_verified_at).toBe("2031-05-06T07:08:09.000Z");
    expect(pendingResult.phone_verified_at).toBeNull();
    expect((await profileRow(verified.id))?.phone_verified_at).toBe("2031-05-06T07:08:09.000Z");
    expect((await profileRow(pending.id))?.phone_verified_at).toBeNull();
  });

  it("allows duplicate phones (no 409)", async () => {
    const first = await insertProfile();
    const second = await insertProfile();
    const shared = admin.updateUserPhoneRecord(first.id, {
      phone_area: "2262",
      phone_number: "555666",
    });
    const duplicate = admin.updateUserPhoneRecord(second.id, {
      phone_area: "2262",
      phone_number: "555666",
    });

    expect(shared.phone).toBe("+5492262555666");
    expect(duplicate.phone).toBe("+5492262555666");
    expect((await profileRow(first.id))?.phone).toBe("+5492262555666");
    expect((await profileRow(second.id))?.phone).toBe("+5492262555666");
  });

  it("feeds pending welcome rows from the updated profile phone", async () => {
    seq += 1;
    const created = admin.createUserRecord({
      username: `f34_pending_${seq}`,
      full_name: "F34 Pending",
      phone_area: "2262",
      phone_number: "100000",
      email: `f34_pending_${seq}@example.com`,
      password: "secret123",
    });
    await context.db.execute({
      sql: "UPDATE profiles SET phone_verified_at = NULL WHERE id = ?",
      args: [created.id],
    });

    const result = admin.updateUserPhoneRecord(created.id, {
      phone_area: "2262",
      phone_number: "217319",
    });
    expect(result.phone_verified_at).toBeNull();

    const row = admin.listPendingWelcomes().find((item) => item.profile_id === created.id);
    expect(row?.phone).toBe("+5492262217319");
    expect(row?.phone_display).toBe("+54 9 2262 217319");
  });
});

describe("F34 edit-phone source and UI wiring", () => {
  it("wires the POST phone route and exported helper in the admin server", () => {
    const server = readSource("admin/server.mjs");
    expect(server).toContain("/^\\/api\\/users\\/([^/]+)\\/phone$/");
    expect(server).toContain("updateUserPhoneRecord");
    expect(server).toContain("updateUserPhoneRecord,");
    expect(server).toContain("UPDATE profiles SET phone = ? WHERE id = ?");
    expect(server).not.toContain("UPDATE profiles SET phone = ?, phone_verified_at");
  });

  it("adds the API helper and types for editing a user phone", () => {
    const api = readSource("admin/src/api.ts");
    expect(api).toContain("export const updateUserPhone");
    expect(api).toContain("/api/users/${encodeURIComponent(id)}/phone");
    expect(api).toContain("UpdateUserPhoneInput");
    expect(api).toContain("UpdateUserPhoneResult");

    const types = readSource("admin/src/types.ts");
    expect(types).toContain("export interface UpdateUserPhoneInput");
    expect(types).toContain("export interface UpdateUserPhoneResult");
    expect(types).toContain("phone_area?: string");
    expect(types).toContain("phone_number?: string");
  });

  it("renders Editar teléfono inline in the detail only, with labels and actions", () => {
    const modal = readSource("admin/src/components/UserDetailModal.tsx");
    expect(modal).toContain("Editar teléfono");
    expect(modal).toContain("Código de área");
    expect(modal).toContain("Número (sin 15)");
    expect(modal).toContain("Guardar");
    expect(modal).toContain("Cancelar");
    expect(modal).toContain("Guardando...");
    expect(modal).toContain("Teléfono actualizado.");
    expect(modal).toContain("splitStoredPhone");
    expect(modal).toContain("updateUserPhone(profile.id");
    expect(modal).toContain("phone_area: phoneArea.trim()");
    expect(modal).toContain("phone_number: phoneNumber.trim()");
    expect(modal).toContain("caught.fields?.phone ?? caught.message");
    expect(modal).toContain("disabled={savingPhone}");
    expect(modal).toContain("onPhoneUpdated(result)");
    expect(modal).toContain("htmlFor=\"user-phone-area\"");
    expect(modal).toContain("htmlFor=\"user-phone-number\"");

    const users = readSource("admin/src/screens/Users.tsx");
    expect(users).toContain("onPhoneUpdated");
    expect(users).toContain("phone_display: result.phone_display");
    expect(users).toContain("setReloadKey((value) => value + 1)");
    expect(users.includes("Editar teléfono")).toBe(false);

    const css = readSource("admin/src/styles.css");
    expect(css).toContain(".user-detail__phone {");
    expect(css).toContain(".user-detail__phone-form {");
  });
});