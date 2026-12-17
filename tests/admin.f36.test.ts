import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, type TestDatabase } from "./helpers/test-db";

type UpdateIdentityResult = {
  id: string;
  username: string;
  full_name: string;
};

type AdminModule = {
  createUserRecord: (body: Record<string, unknown>) => { id: string; username: string };
  updateUserIdentityRecord: (
    id: string,
    body: Record<string, unknown>
  ) => UpdateIdentityResult;
  validateUpdateUserIdentityBody: (body: Record<string, unknown>) => {
    username: string;
    fullName: string;
  };
  listProfiles: () => Array<{ id: string; username: string; full_name: string }>;
  listPendingWelcomes: () => Array<{
    profile_id: string;
    username: string;
    full_name: string;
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
  username?: string;
  fullName?: string;
  phone?: string;
  role?: string;
  isDemo?: number;
  phoneVerifiedAt?: string | null;
} = {}) {
  seq += 1;
  const id = `p-f36-${seq}`;
  const username = overrides.username ?? `f36_user_${seq}`;
  await context.db.execute({
    sql: `INSERT INTO profiles
            (id, username, full_name, phone, role, is_demo, created_at, phone_verified_at)
          VALUES (?, ?, ?, ?, ?, ?, '2030-01-01T00:00:00.000Z', ?)`,
    args: [
      id,
      username,
      overrides.fullName ?? "F36 Test User",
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
    sql: `SELECT id, username, full_name, phone, role, is_demo, phone_verified_at
            FROM profiles WHERE id = ?`,
    args: [id],
  });
  return result.rows[0] as
    | {
        id: string;
        username: string;
        full_name: string;
        phone: string;
        role: string;
        is_demo: number;
        phone_verified_at: string | null;
      }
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

describe("F36 admin edit-identity API", () => {
  it("validates invalid usernames and full names with 400 and Spanish messages", async () => {
    const profile = await insertProfile();
    const before = await profileRow(profile.id);
    const invalidUsernames = ["", "ab", "a".repeat(25), "bad nick", "bad-nick", "ñandú", 123];
    for (const username of invalidUsernames) {
      const error = caught(() =>
        admin.updateUserIdentityRecord(profile.id, {
          username,
          full_name: "Nombre Válido",
        })
      );
      expect(statusOf(error)).toBe(400);
      expect(messageOf(error)).toBe("Datos inválidos.");
      expect(fieldsOf(error)?.username).toBe(
        "El nick debe tener entre 3 y 24 caracteres: letras, números o guion bajo."
      );
    }

    const emptyUsername = caught(() =>
      admin.updateUserIdentityRecord(profile.id, { full_name: "Nombre Válido" })
    );
    expect(statusOf(emptyUsername)).toBe(400);
    expect(fieldsOf(emptyUsername)?.username).toBeTruthy();

    const invalidFullNames = ["", "A", "B".repeat(101), 42, null];
    for (const full_name of invalidFullNames) {
      const error = caught(() =>
        admin.updateUserIdentityRecord(profile.id, {
          username: "valid_nick",
          full_name,
        })
      );
      expect(statusOf(error)).toBe(400);
      expect(messageOf(error)).toBe("Datos inválidos.");
      expect(fieldsOf(error)?.full_name).toBe(
        "Ingresá nombre y apellido (2 a 100 caracteres)."
      );
    }

    const missingFullName = caught(() =>
      admin.updateUserIdentityRecord(profile.id, { username: "valid_nick" })
    );
    expect(statusOf(missingFullName)).toBe(400);
    expect(fieldsOf(missingFullName)?.full_name).toBe(
      "Ingresá nombre y apellido (2 a 100 caracteres)."
    );

    const both = caught(() => admin.updateUserIdentityRecord(profile.id, {}));
    expect(statusOf(both)).toBe(400);
    expect(fieldsOf(both)?.username).toBeTruthy();
    expect(fieldsOf(both)?.full_name).toBeTruthy();

    expect(await profileRow(profile.id)).toEqual(before);
  });

  it("rejects a non-object body with 400", () => {
    const error = caught(() =>
      admin.updateUserIdentityRecord(
        "p-f36-any",
        [] as unknown as Record<string, unknown>
      )
    );
    expect(statusOf(error)).toBe(400);
  });

  it("validates through the exported validate helper", () => {
    const parsed = admin.validateUpdateUserIdentityBody({
      username: "  NewNick_1  ",
      full_name: "  Nombre Nuevo  ",
    });
    expect(parsed).toEqual({ username: "newnick_1", fullName: "Nombre Nuevo" });
  });

  it("normalizes username to lowercase, trims full_name and returns the compact shape", async () => {
    const profile = await insertProfile();
    const result = admin.updateUserIdentityRecord(profile.id, {
      username: "  NewNick_1  ",
      full_name: "  Nombre Nuevo  ",
    });

    expect(result).toEqual({
      id: profile.id,
      username: "newnick_1",
      full_name: "Nombre Nuevo",
    });
    expect(Object.keys(result).sort()).toEqual(["full_name", "id", "username"]);

    const row = await profileRow(profile.id);
    expect(row?.username).toBe("newnick_1");
    expect(row?.full_name).toBe("Nombre Nuevo");
  });

  it("returns 404 for an unknown profile", () => {
    const error = caught(() =>
      admin.updateUserIdentityRecord("p-f36-missing", {
        username: "valid_nick",
        full_name: "Nombre Válido",
      })
    );
    expect(statusOf(error)).toBe(404);
    expect(messageOf(error)).toContain("No existe el usuario");
  });

  it("rejects a demo target with 409 and leaves the row intact", async () => {
    const demo = await insertProfile({ isDemo: 1 });
    const before = await profileRow(demo.id);
    const error = caught(() =>
      admin.updateUserIdentityRecord(demo.id, {
        username: "valid_nick",
        full_name: "Nombre Válido",
      })
    );
    expect(statusOf(error)).toBe(409);
    expect(messageOf(error)).toContain("demo");
    expect(await profileRow(demo.id)).toEqual(before);
  });

  it("allows editing an admin profile and keeps the role", async () => {
    const adminProfile = await insertProfile({ role: "admin" });
    const result = admin.updateUserIdentityRecord(adminProfile.id, {
      username: "f36_admin_renamed",
      full_name: "Admin Renombrado",
    });
    expect(result).toEqual({
      id: adminProfile.id,
      username: "f36_admin_renamed",
      full_name: "Admin Renombrado",
    });
    const row = await profileRow(adminProfile.id);
    expect(row?.username).toBe("f36_admin_renamed");
    expect(row?.full_name).toBe("Admin Renombrado");
    expect(row?.role).toBe("admin");
  });

  it("rejects duplicate usernames case-insensitively with 409 and fields.username", async () => {
    const existing = await insertProfile({ username: "f36_taken_1" });
    const target = await insertProfile();
    const before = await profileRow(target.id);

    const error = caught(() =>
      admin.updateUserIdentityRecord(target.id, {
        username: "F36_TAKEN_1",
        full_name: "Nombre Válido",
      })
    );
    expect(statusOf(error)).toBe(409);
    expect(messageOf(error)).toBe("Ese nick ya está en uso.");
    expect(fieldsOf(error)?.username).toBe("Ese nick ya está en uso.");
    expect(existing.username).toBe("f36_taken_1");
    expect(await profileRow(target.id)).toEqual(before);
  });

  it("rejects a username used by a demo profile with 409", async () => {
    const demo = await insertProfile({ username: "f36_demo_taken", isDemo: 1 });
    const target = await insertProfile();
    const before = await profileRow(target.id);

    const error = caught(() =>
      admin.updateUserIdentityRecord(target.id, {
        username: "F36_DEMO_TAKEN",
        full_name: "Nombre Válido",
      })
    );
    expect(statusOf(error)).toBe(409);
    expect(messageOf(error)).toBe("Ese nick ya está en uso.");
    expect(fieldsOf(error)?.username).toBe("Ese nick ya está en uso.");
    expect(demo.username).toBe("f36_demo_taken");
    expect(await profileRow(target.id)).toEqual(before);
  });

  it("keeps phone, email, role, password hash and phone_verified_at unchanged", async () => {
    seq += 1;
    const created = admin.createUserRecord({
      username: `f36_keep_${seq}`,
      full_name: "F36 Keep",
      phone_area: "2262",
      phone_number: "444555",
      email: `f36_keep_${seq}@example.com`,
      password: "secret123",
    });
    const verifiedBefore = await profileRow(created.id);
    const accountBefore = await context.db.execute({
      sql: "SELECT email, password_hash FROM auth_accounts WHERE profile_id = ?",
      args: [created.id],
    });

    const result = admin.updateUserIdentityRecord(created.id, {
      username: `F36_Renamed_${seq}`,
      full_name: "F36 Renamed",
    });
    expect(result.username).toBe(`f36_renamed_${seq}`);

    const verifiedAfter = await profileRow(created.id);
    expect(verifiedAfter?.phone).toBe(verifiedBefore?.phone);
    expect(verifiedAfter?.role).toBe(verifiedBefore?.role);
    expect(verifiedAfter?.phone_verified_at).toBe(verifiedBefore?.phone_verified_at);
    expect(verifiedAfter?.is_demo).toBe(0);

    const accountAfter = await context.db.execute({
      sql: "SELECT email, password_hash FROM auth_accounts WHERE profile_id = ?",
      args: [created.id],
    });
    expect(accountAfter.rows[0]?.email).toBe(accountBefore.rows[0]?.email);
    expect(accountAfter.rows[0]?.password_hash).toBe(accountBefore.rows[0]?.password_hash);

    const pending = await insertProfile({ phoneVerifiedAt: null });
    admin.updateUserIdentityRecord(pending.id, {
      username: `f36_pending_${seq}`,
      full_name: "F36 Pending",
    });
    expect((await profileRow(pending.id))?.phone_verified_at).toBeNull();
  });

  it("succeeds on a no-op (same username and full_name)", async () => {
    const profile = await insertProfile({
      username: "f36_noop_1",
      fullName: "F36 No Op",
    });
    const before = await profileRow(profile.id);
    const result = admin.updateUserIdentityRecord(profile.id, {
      username: "f36_noop_1",
      full_name: "F36 No Op",
    });
    expect(result).toEqual({
      id: profile.id,
      username: "f36_noop_1",
      full_name: "F36 No Op",
    });
    expect(await profileRow(profile.id)).toEqual(before);
  });

  it("succeeds on a case-only change and normalizes to lowercase", async () => {
    const profile = await insertProfile({ username: "f36_case_1" });
    const result = admin.updateUserIdentityRecord(profile.id, {
      username: "F36_CASE_1",
      full_name: "F36 Case",
    });
    expect(result.username).toBe("f36_case_1");
    expect((await profileRow(profile.id))?.username).toBe("f36_case_1");
  });

  it("feeds listProfiles and pending welcomes with the fresh values", async () => {
    seq += 1;
    const created = admin.createUserRecord({
      username: `f36_pending_${seq}`,
      full_name: "F36 Pending Old",
      phone_area: "2262",
      phone_number: "600000",
      email: `f36_pending_${seq}@example.com`,
      password: "secret123",
    });
    await context.db.execute({
      sql: "UPDATE profiles SET phone_verified_at = NULL WHERE id = ?",
      args: [created.id],
    });

    admin.updateUserIdentityRecord(created.id, {
      username: `f36_pending_new_${seq}`,
      full_name: "F36 Pending New",
    });

    const listed = admin.listProfiles().find((row) => row.id === created.id);
    expect(listed?.username).toBe(`f36_pending_new_${seq}`);
    expect(listed?.full_name).toBe("F36 Pending New");

    const pending = admin
      .listPendingWelcomes()
      .find((row) => row.profile_id === created.id);
    expect(pending?.username).toBe(`f36_pending_new_${seq}`);
    expect(pending?.full_name).toBe("F36 Pending New");
  });
});

describe("F36 edit-identity source and UI wiring", () => {
  it("wires the POST identity route, exports and limited UPDATE in the admin server", () => {
    const server = readSource("admin/server.mjs");
    expect(server).toContain("/^\\/api\\/users\\/([^/]+)\\/identity$/");
    expect(server).toContain("updateUserIdentityRecord,");
    expect(server).toContain("validateUpdateUserIdentityBody,");
    expect(server).toContain("UPDATE profiles SET username = ?, full_name = ? WHERE id = ?");
    const updateLine = server
      .split("\n")
      .find((line) => line.includes("UPDATE profiles SET username = ?, full_name = ?"));
    expect(updateLine).toBeTruthy();
    expect(updateLine).toContain("WHERE id = ?");
    expect(updateLine).not.toMatch(/phone|email|role|password|phone_verified_at/i);
  });

  it("adds the API helper and types for editing user identity", () => {
    const api = readSource("admin/src/api.ts");
    expect(api).toContain("export const updateUserIdentity");
    expect(api).toContain("/api/users/${encodeURIComponent(id)}/identity");
    expect(api).toContain("UpdateUserIdentityInput");
    expect(api).toContain("UpdateUserIdentityResult");

    const types = readSource("admin/src/types.ts");
    expect(types).toContain("export interface UpdateUserIdentityInput");
    expect(types).toContain("export interface UpdateUserIdentityResult");
    expect(types).toContain("username: string;");
    expect(types).toContain("full_name: string;");
  });

  it("renders inline identity editing in the detail only and keeps phone/delete", () => {
    const modal = readSource("admin/src/components/UserDetailModal.tsx");
    expect(modal).toContain("Editar usuario y nombre");
    expect(modal).toContain("Usuario");
    expect(modal).toContain("Nombre completo");
    expect(modal).toContain("Guardar");
    expect(modal).toContain("Cancelar");
    expect(modal).toContain("Guardando...");
    expect(modal).toContain("Datos actualizados.");
    expect(modal).toContain("updateUserIdentity(profile.id");
    expect(modal).toContain("disabled={savingIdentity}");
    expect(modal).toContain("onIdentityUpdated(result)");
    expect(modal).toContain("caught.fields?.username");
    expect(modal).toContain("caught.fields?.full_name");
    expect(modal).toContain("htmlFor=\"user-identity-username\"");
    expect(modal).toContain("htmlFor=\"user-identity-full-name\"");
    expect(modal).toContain("maxLength={24}");
    expect(modal).toContain("maxLength={100}");
    expect(modal).toContain("role=\"alert\"");
    expect(modal).toContain("role=\"status\"");
    // F34 edit phone stays intact.
    expect(modal).toContain("Editar teléfono");
    expect(modal).toContain("updateUserPhone(profile.id");
    expect(modal).toContain("onPhoneUpdated(result)");
    expect(modal).toContain("Teléfono actualizado.");

    const users = readSource("admin/src/screens/Users.tsx");
    expect(users).toContain("onIdentityUpdated");
    expect(users).toContain("username: result.username");
    expect(users).toContain("full_name: result.full_name");
    expect(users).toContain("setReloadKey((value) => value + 1)");
    expect(users).toContain("onPhoneUpdated");
    expect(users).toContain("Borrar usuario");
    expect(users.includes("Editar usuario y nombre")).toBe(false);
    expect(users.includes("Editar teléfono")).toBe(false);

    const css = readSource("admin/src/styles.css");
    expect(css).toContain(".user-detail__identity {");
    expect(css).toContain(".user-detail__identity-form {");
    expect(css).toContain(".user-detail__phone {");
  });
});
