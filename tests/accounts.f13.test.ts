import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, type TestDatabase } from "./helpers/test-db";
import { verifyPassword } from "../lib/auth/password";
import { changePassword, completeForcedPasswordChange } from "../lib/auth/change-password";

type CreatedUser = {
  id: string;
  username: string;
  full_name: string;
  phone: string;
  role: string;
  is_demo: number;
  created_at: string;
};

type ProfileRow = CreatedUser & {
  email: string | null;
  favorites: string[];
  must_change_password: number;
};

type ResetResult = {
  profile_id: string;
  username: string;
  temporary_password: string;
  must_change_password: number;
};

type AdminModule = {
  createUserRecord: (body: Record<string, unknown>) => CreatedUser;
  listProfiles: () => ProfileRow[];
  resetUserPasswordRecord: (id: string) => ResetResult;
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
    username: "reset_user",
    full_name: "Reset User",
    phone: "+54 9 000 000 9001",
    email: "reset@example.com",
    password: "original123",
    ...overrides,
  };
}

async function accountRow(profileId: string) {
  const result = await context.db.execute({
    sql: "SELECT email, password_hash, must_change_password FROM auth_accounts WHERE profile_id = ?",
    args: [profileId],
  });
  return result.rows[0];
}

beforeAll(async () => {
  context = await createTestDatabase();
  process.env.ADMIN_DB_PATH = context.dbPath;
  // One game so favorite titles can be resolved for the list endpoint test.
  await context.db.execute(
    `INSERT INTO games
       (id, title, tagline, genre, subgenre, average_match_duration, learning_curve,
        official_tournaments, image_path, is_active, is_featured, position)
     VALUES ('f13-game', 'F13 Favorite', '', 'Shooter', '', '10 min', 'Media', 0,
             '/images/games/placeholder.svg', 1, 0, 50)`
  );
  const specifier = new URL("../admin/server.mjs", import.meta.url).href;
  admin = (await import(/* @vite-ignore */ specifier)) as AdminModule;
});

afterAll(() => {
  admin.closeAdminDb();
  context.cleanup();
});

describe("F13 migration", () => {
  it("adds must_change_password with a 0 default on auth_accounts", async () => {
    const info = await context.db.execute("PRAGMA table_info(auth_accounts)");
    const column = info.rows.find((row) => row.name === "must_change_password");
    expect(column).toBeTruthy();
    expect(Number(column?.notnull)).toBe(1);
    expect(String(column?.dflt_value)).toBe("0");
  });
});

describe("F13 admin password reset", () => {
  it("issues a 10-char temp password, stores only its hash and forces a change", async () => {
    const user = admin.createUserRecord(userBody());
    const original = await accountRow(user.id);
    expect(Number(original.must_change_password)).toBe(0);

    await context.db.execute(
      "INSERT INTO auth_sessions (token_hash, profile_id, expires_at, created_at) VALUES (?, ?, ?, ?)",
      ["f13-reset-token", user.id, "2031-01-01T00:00:00.000Z", "2030-01-01T00:00:00.000Z"]
    );
    const reset = admin.resetUserPasswordRecord(user.id);
    expect(reset.profile_id).toBe(user.id);
    expect(reset.username).toBe(user.username);
    expect(reset.must_change_password).toBe(1);
    expect(reset.temporary_password).toHaveLength(10);

    const sessions = await context.db.execute({
      sql: "SELECT COUNT(*) AS n FROM auth_sessions WHERE profile_id = ?",
      args: [user.id],
    });
    expect(Number(sessions.rows[0]?.n)).toBe(0);

    const after = await accountRow(user.id);
    expect(Number(after.must_change_password)).toBe(1);
    expect(String(after.password_hash)).not.toBe(reset.temporary_password);
    expect(String(after.password_hash).startsWith("scrypt$16384$8$1$")).toBe(true);
    expect(await verifyPassword(reset.temporary_password, String(after.password_hash))).toBe(true);
    expect(await verifyPassword("original123", String(after.password_hash))).toBe(false);
  });

  it("invalidates the previous temporary password on a second reset", async () => {
    const user = admin.createUserRecord(
      userBody({ username: "reset_twice", email: "twice@example.com" })
    );
    const first = admin.resetUserPasswordRecord(user.id);
    const second = admin.resetUserPasswordRecord(user.id);
    expect(second.temporary_password).not.toBe(first.temporary_password);

    const after = await accountRow(user.id);
    const hash = String(after.password_hash);
    expect(await verifyPassword(second.temporary_password, hash)).toBe(true);
    expect(await verifyPassword(first.temporary_password, hash)).toBe(false);
  });

  it("rejects unknown profiles and demo profiles without credentials with 404", async () => {
    const missing = caught(() => admin.resetUserPasswordRecord("does-not-exist"));
    expect(statusOf(missing)).toBe(404);

    await context.db.execute(
      `INSERT INTO profiles (id, username, full_name, phone, role, is_demo, created_at)
       VALUES ('p-demo-f13', 'demo_f13', 'Demo F13', '+54 9 000 000 9002', 'user', 1, '2030-01-01T00:00:00.000Z')`
    );
    const demo = caught(() => admin.resetUserPasswordRecord("p-demo-f13"));
    expect(statusOf(demo)).toBe(404);
  });

  it("lists email, favorites, flag and orders admin first", async () => {
    const user = admin.createUserRecord(
      userBody({ username: "favorites_user", email: "favorites@example.com" })
    );
    await context.db.execute(
      "INSERT INTO game_favorites (profile_id, game_id, created_at) VALUES (?, ?, ?)",
      [user.id, "f13-game", "2030-01-01T00:00:00.000Z"]
    );

    await context.db.execute(
      `INSERT INTO profiles (id, username, full_name, phone, role, is_demo, created_at)
       VALUES ('p-admin-f13', 'owner_f13', 'Owner F13', '+54 9 000 000 9003', 'admin', 0, '2030-01-01T00:00:00.000Z')`
    );

    const profiles = admin.listProfiles();
    expect(profiles[0]?.id).toBe("p-admin-f13");
    expect(profiles[0]?.role).toBe("admin");
    const row = profiles.find((profile) => profile.id === user.id);
    expect(row).toBeTruthy();
    expect(row?.email).toBe("favorites@example.com");
    expect(row?.favorites).toEqual(["F13 Favorite"]);
    expect(Number(row?.must_change_password)).toBe(0);
  });
});

describe("F13 forced password change after reset", () => {
  it("requires the new passwords to match and leaves the flag set", async () => {
    const user = admin.createUserRecord(
      userBody({ username: "forced_mismatch", email: "mismatch@example.com" })
    );
    admin.resetUserPasswordRecord(user.id);

    const result = await completeForcedPasswordChange(context.db, user.id, {
      newPassword: "newpass123",
      repeatPassword: "different123",
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.fieldErrors.repeat_password).toBeTruthy();
    }
    const after = await accountRow(user.id);
    expect(Number(after.must_change_password)).toBe(1);
  });

  it("sets the new hash, clears the flag and blocks a second forced change", async () => {
    const user = admin.createUserRecord(
      userBody({ username: "forced_ok", email: "forced@example.com" })
    );
    const reset = admin.resetUserPasswordRecord(user.id);

    const result = await completeForcedPasswordChange(context.db, user.id, {
      newPassword: "chosenpass456",
      repeatPassword: "chosenpass456",
    });
    expect(result.ok).toBe(true);

    const after = await accountRow(user.id);
    const hash = String(after.password_hash);
    expect(Number(after.must_change_password)).toBe(0);
    expect(await verifyPassword("chosenpass456", hash)).toBe(true);
    expect(await verifyPassword(reset.temporary_password, hash)).toBe(false);

    const again = await completeForcedPasswordChange(context.db, user.id, {
      newPassword: "another789",
      repeatPassword: "another789",
    });
    expect(again.ok).toBe(false);
    if (!again.ok) {
      expect(again.error).toBe("No hay un cambio de contraseña pendiente.");
    }
  });

  it("clears the flag through the normal current+new flow as well", async () => {
    const user = admin.createUserRecord(
      userBody({ username: "normal_after_reset", email: "normal@example.com" })
    );
    const reset = admin.resetUserPasswordRecord(user.id);

    const result = await changePassword(context.db, user.id, {
      currentPassword: reset.temporary_password,
      newPassword: "normalpass789",
      repeatPassword: "normalpass789",
    });
    expect(result.ok).toBe(true);

    const after = await accountRow(user.id);
    expect(Number(after.must_change_password)).toBe(0);
    expect(await verifyPassword("normalpass789", String(after.password_hash))).toBe(true);
  });
});

describe("F13 UI and stale-route safeguards", () => {
  function readSource(relative: string) {
    return readFileSync(fileURLToPath(new URL(`../${relative}`, import.meta.url)), "utf8");
  }

  it("keeps Users scannable and moves reset/email/favorites into the detail", () => {
    const source = readSource("admin/src/screens/Users.tsx");
    expect(source.includes("<th>Rol</th>")).toBe(false);
    expect(source.includes("<th>Origen</th>")).toBe(false);
    expect(source.includes("<th>Correo</th>")).toBe(true);
    expect(source.includes("Ver detalle")).toBe(true);
    expect(source.includes("UserDetailModal")).toBe(true);
    expect(source.includes("password-mask")).toBe(true);
    expect(source.includes("password_hash")).toBe(false);
    expect(source.includes('chip chip--accent">Admin')).toBe(true);

    // F26 moved the actions and games into a two-block detail modal. The
    // assertions keep the intent (reset, email, favorites visible) while the
    // list itself stays scannable.
    const detail = readSource("admin/src/components/UserDetailModal.tsx");
    expect(detail.includes("Datos")).toBe(true);
    expect(detail.includes("Juegos")).toBe(true);
    expect(detail.includes("Resetear contraseña")).toBe(true);
    expect(detail.includes("Favoritos")).toBe(true);
    expect(detail.includes("profile.games_played")).toBe(true);
    expect(detail.includes("profile.favorite_games")).toBe(true);
    expect(detail.includes("password_hash")).toBe(false);
  });

  it("keeps a single password field when creating a user", () => {
    const source = readSource("admin/src/components/CreateUserModal.tsx");
    expect(source.includes("confirmPassword")).toBe(false);
    expect(source.includes("Repetir contraseña")).toBe(false);
    expect(source.includes('type="password"')).toBe(false);
    expect(source.includes("PasswordInput")).toBe(true);
    expect(source.includes('from "./PasswordInput"')).toBe(true);
  });

  it("adds Cerrar sesión to the logged-in header dropdown", () => {
    const source = readSource("app/auth-dialog.tsx");
    expect(source.includes("Cerrar sesión")).toBe(true);
    expect(source.includes("signOutAction")).toBe(true);
    expect(source.includes("mustChangePassword")).toBe(true);
  });

  it("exposes an API version and a restart hint for POST 404s", () => {
    const server = readSource("admin/server.mjs");
    expect(server.includes("version: ADMIN_API_VERSION")).toBe(true);
    const api = readSource("admin/src/api.ts");
    expect(api.includes("Reiniciá el admin")).toBe(true);
  });

  it("guards the account pages and exposes the forced change form", () => {
    const account = readSource("app/cuenta/page.tsx");
    expect(account.includes('redirect(profile.mustChangePassword ? "/?cuenta=cambiar-password" : "/?cuenta=perfil")')).toBe(true);
    const form = readSource("app/cuenta/cambiar-password/forced-change-password-form.tsx");
    expect(form.includes("new_password")).toBe(true);
    expect(form.includes("repeat_password")).toBe(true);
    expect(form.includes("current_password")).toBe(false);
  });
});

describe("F13 stale admin 404 handling", () => {
  const originalFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  async function callResetWith404(body: unknown) {
    globalThis.fetch = (async () =>
      new Response(JSON.stringify(body), {
        status: 404,
        headers: { "Content-Type": "application/json" },
      })) as typeof fetch;
    const { resetUserPassword } = await import("../admin/src/api");
    try {
      await resetUserPassword("profile-id");
    } catch (error) {
      return error as { status: number; message: string };
    }
    throw new Error("Expected resetUserPassword to reject");
  }

  it("keeps the specific message for a legitimate missing-account 404", async () => {
    const error = await callResetWith404({ error: "Ese perfil no tiene una cuenta con contraseña." });
    expect(error.status).toBe(404);
    expect(error.message).toContain("no tiene una cuenta");
    expect(error.message.includes("Reiniciá el admin")).toBe(false);
  });

  it("adds the restart hint only for an unknown route", async () => {
    const error = await callResetWith404({ error: "Ruta desconocida: /api/users/profile-id/reset-password" });
    expect(error.status).toBe(404);
    expect(error.message).toContain("Reiniciá el admin");
  });
});
