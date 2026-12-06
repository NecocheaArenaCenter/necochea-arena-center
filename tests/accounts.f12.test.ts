import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, type TestDatabase } from "./helpers/test-db";
import { createPasswordHash, verifyPassword } from "../lib/auth/password";
import { changePassword } from "../lib/auth/change-password";

type CreatedUser = {
  id: string;
  username: string;
  full_name: string;
  phone: string;
  role: string;
  is_demo: number;
  created_at: string;
};

type AdminModule = {
  createUserRecord: (body: Record<string, unknown>) => CreatedUser;
  closeAdminDb: () => void;
};

let context: TestDatabase;
let admin: AdminModule;

function statusOf(error: unknown): number | undefined {
  if (typeof error !== "object" || error === null || !("status" in error)) return undefined;
  const status = (error as { status?: unknown }).status;
  return typeof status === "number" ? status : undefined;
}

function caught(fn: () => unknown): unknown {
  try {
    fn();
  } catch (error) {
    return error;
  }
  return undefined;
}

function userBody(overrides: Record<string, unknown> = {}) {
  return {
    username: "nuevo_user",
    full_name: "Nuevo Usuario",
    phone: "+54 9 000 000 1234",
    email: "nuevo@example.com",
    password: "secret123",
    ...overrides,
  };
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

describe("F12 admin create user", () => {
  it("creates a login-ready real user whose hash verifies with the app", async () => {
    const user = admin.createUserRecord(
      userBody({ username: "Nuevo_User", email: "Nuevo@Example.com" })
    );
    expect(user.username).toBe("nuevo_user");
    expect(user.role).toBe("user");
    expect(user.is_demo).toBe(0);

    const account = await context.db.execute({
      sql: "SELECT email, password_hash, email_verified_at FROM auth_accounts WHERE profile_id = ?",
      args: [user.id],
    });
    expect(account.rows).toHaveLength(1);
    const row = account.rows[0];
    expect(row.email).toBe("nuevo@example.com");
    expect(typeof row.email_verified_at).toBe("string");
    expect(row.email_verified_at).not.toBeNull();

    const hash = String(row.password_hash);
    expect(hash.startsWith("scrypt$16384$8$1$")).toBe(true);
    expect(await verifyPassword("secret123", hash)).toBe(true);
    expect(await verifyPassword("wrong-password", hash)).toBe(false);
  });

  it("rejects a duplicate username (case-insensitive) with 409", async () => {
    const error = caught(() =>
      admin.createUserRecord(userBody({ username: "NUEVO_USER", email: "other@example.com" }))
    );
    expect(statusOf(error)).toBe(409);
    const fields = (error as { fields?: Record<string, string> }).fields ?? {};
    expect(fields.username).toBeTruthy();
  });

  it("rejects a duplicate email with 409", async () => {
    const error = caught(() =>
      admin.createUserRecord(userBody({ username: "otro_user", email: "nuevo@example.com" }))
    );
    expect(statusOf(error)).toBe(409);
    const fields = (error as { fields?: Record<string, string> }).fields ?? {};
    expect(fields.email).toBeTruthy();
  });

  it("rejects a weak password with a per-field 400 error", () => {
    const error = caught(() =>
      admin.createUserRecord(
        userBody({ username: "third_user", email: "third@example.com", password: "short" })
      )
    );
    expect(statusOf(error)).toBe(400);
    const fields = (error as { fields?: Record<string, string> }).fields ?? {};
    expect(fields.password).toBeTruthy();
  });
});

describe("F12 change password", () => {
  beforeAll(async () => {
    const hash = await createPasswordHash("oldpass123");
    await context.db.execute(
      `INSERT INTO auth_accounts
         (profile_id, email, password_hash, email_verified_at, created_at)
       VALUES (?, ?, ?, ?, ?)`,
      ["p-test-a", "player-a@example.com", hash, "2030-01-01T00:00:00.000Z", "2030-01-01T00:00:00.000Z"]
    );
  });

  it("rejects a wrong current password", async () => {
    const result = await changePassword(context.db, "p-test-a", {
      currentPassword: "not-the-password",
      newPassword: "newpass123",
      repeatPassword: "newpass123",
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.fieldErrors.current_password).toBeTruthy();
    }
  });

  it("rejects when the new passwords do not match", async () => {
    const result = await changePassword(context.db, "p-test-a", {
      currentPassword: "oldpass123",
      newPassword: "newpass123",
      repeatPassword: "different123",
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.fieldErrors.repeat_password).toBeTruthy();
    }
  });

  it("updates the stored hash on success", async () => {
    const result = await changePassword(context.db, "p-test-a", {
      currentPassword: "oldpass123",
      newPassword: "brandnew456",
      repeatPassword: "brandnew456",
    });
    expect(result.ok).toBe(true);

    const account = await context.db.execute({
      sql: "SELECT password_hash FROM auth_accounts WHERE profile_id = ?",
      args: ["p-test-a"],
    });
    const hash = String(account.rows[0]?.password_hash);
    expect(await verifyPassword("brandnew456", hash)).toBe(true);
    expect(await verifyPassword("oldpass123", hash)).toBe(false);
  });
});

describe("F12 profile address removal (UI only)", () => {
  function readSource(relative: string) {
    return readFileSync(fileURLToPath(new URL(`../${relative}`, import.meta.url)), "utf8");
  }

  it("drops the address field from the profile form and display", () => {
    const form = readSource("app/cuenta/profile-form.tsx");
    expect(form.includes('name="address"')).toBe(false);
    expect(form.includes("Dirección")).toBe(false);

    const display = readSource("app/cuenta/account-profile.tsx");
    expect(display.includes("Dirección")).toBe(false);
    expect(display.includes("Sin dirección")).toBe(false);
  });
});
