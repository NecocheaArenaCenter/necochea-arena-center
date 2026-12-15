import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, type TestDatabase } from "./helpers/test-db";

type CreatedUser = {
  id: string;
  username: string;
  full_name: string;
  email: string;
  role: string;
  is_demo: number;
};

type DeleteUserResult = {
  id: string;
  username: string;
  deleted: boolean;
  removed: {
    auth_sessions: number;
    auth_accounts: number;
    email_verification_tokens: number;
    game_favorites: number;
    welcome_tokens: number;
    password_reset_tokens: number;
  };
};

type AdminModule = {
  createUserRecord: (body: Record<string, unknown>) => CreatedUser;
  deleteUserRecord: (id: string) => DeleteUserResult;
  listProfiles: () => Array<{ id: string; username: string; email: string | null }>;
  closeAdminDb: () => void;
};

let context: TestDatabase;
let admin: AdminModule;
let phoneSeq = 0;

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

function userBody(username: string, email: string) {
  phoneSeq += 1;
  return {
    username,
    full_name: "F30 Test User",
    phone_area: "2262",
    phone_number: String(300000 + phoneSeq),
    email,
    password: "secret123",
  };
}

async function seedArtifacts(profileId: string) {
  const createdAt = "2030-01-01T00:00:00.000Z";
  const expiresAt = "2031-01-01T00:00:00.000Z";
  await context.db.execute({
    sql: "INSERT INTO auth_sessions (token_hash, profile_id, expires_at, created_at) VALUES (?, ?, ?, ?)",
    args: [`sess-${profileId}`, profileId, expiresAt, createdAt],
  });
  await context.db.execute({
    sql: "INSERT INTO email_verification_tokens (token_hash, profile_id, expires_at, created_at) VALUES (?, ?, ?, ?)",
    args: [`verif-${profileId}`, profileId, expiresAt, createdAt],
  });
  await context.db.execute({
    sql: "INSERT INTO game_favorites (profile_id, game_id, created_at) VALUES (?, 'f30-game', ?)",
    args: [profileId, createdAt],
  });
  await context.db.execute({
    sql: `INSERT INTO welcome_tokens
            (id, profile_id, token_hash, expires_at, used_at, sent_at, created_at)
          VALUES (?, ?, ?, ?, NULL, NULL, ?)`,
    args: [`welcome-${profileId}`, profileId, `wt-${profileId}`, expiresAt, createdAt],
  });
  await context.db.execute({
    sql: `INSERT INTO password_reset_tokens
            (id, account_id, token_hash, expires_at, used_at, created_at)
          VALUES (?, ?, ?, ?, NULL, ?)`,
    args: [`reset-${profileId}`, profileId, `rt-${profileId}`, expiresAt, createdAt],
  });
}

async function countsFor(profileId: string): Promise<Record<string, number>> {
  const queries: Array<[string, string]> = [
    ["auth_sessions", "SELECT COUNT(*) AS n FROM auth_sessions WHERE profile_id = ?"],
    ["auth_accounts", "SELECT COUNT(*) AS n FROM auth_accounts WHERE profile_id = ?"],
    ["email_verification_tokens", "SELECT COUNT(*) AS n FROM email_verification_tokens WHERE profile_id = ?"],
    ["game_favorites", "SELECT COUNT(*) AS n FROM game_favorites WHERE profile_id = ?"],
    ["welcome_tokens", "SELECT COUNT(*) AS n FROM welcome_tokens WHERE profile_id = ?"],
    ["password_reset_tokens", "SELECT COUNT(*) AS n FROM password_reset_tokens WHERE account_id = ?"],
    ["profiles", "SELECT COUNT(*) AS n FROM profiles WHERE id = ?"],
  ];
  const result: Record<string, number> = {};
  for (const [name, sql] of queries) {
    const rows = await context.db.execute({ sql, args: [profileId] });
    result[name] = Number(rows.rows[0]?.n ?? 0);
  }
  return result;
}

async function insertReservation(id: string, organizerProfileId: string) {
  await context.db.execute({
    sql: `INSERT INTO reservations (
            id, date, end_date, start_time, end_time, duration_hours, organizer_profile_id,
            status, payment_method, payment_status, visibility, hourly_price_ars, total_price_ars,
            extras_total_ars, final_amount_ars, source, created_at, updated_at
          ) VALUES (?, '2031-02-01', '2031-02-01', '18:00', '19:00', 1, ?, 'reserved', 'cash',
                    'approved', 'public', 5000, 5000, 0, NULL, 'admin',
                    '2031-01-01T00:00:00.000Z', '2031-01-01T00:00:00.000Z')`,
    args: [id, organizerProfileId],
  });
}

beforeAll(async () => {
  context = await createTestDatabase();
  await context.db.execute({
    sql: "INSERT INTO platforms (id, name, is_active, position) VALUES ('f30-plat', 'F30 Platform', 1, 0)",
  });
  await context.db.execute({
    sql: `INSERT INTO games
            (id, title, tagline, genre, subgenre, average_match_duration, learning_curve,
             official_tournaments, image_path, is_active, is_featured, position)
          VALUES ('f30-game', 'F30 Game', '', 'FPS', '', '30 min', 'Media', 0,
                  '/images/games/placeholder.svg', 1, 0, 0)`,
  });
  process.env.ADMIN_DB_PATH = context.dbPath;
  const specifier = new URL("../admin/server.mjs", import.meta.url).href;
  admin = (await import(/* @vite-ignore */ specifier)) as AdminModule;
});

afterAll(() => {
  admin.closeAdminDb();
  context.cleanup();
});

describe("F30 admin delete-user API", () => {
  it("deletes the profile, account, sessions, tokens and favorites", async () => {
    const username = "f30_delete_ok";
    const email = "f30_delete_ok@example.com";
    const user = admin.createUserRecord(userBody(username, email));
    await seedArtifacts(user.id);

    const before = await countsFor(user.id);
    expect(before).toEqual({
      auth_sessions: 1,
      auth_accounts: 1,
      email_verification_tokens: 1,
      game_favorites: 1,
      welcome_tokens: 1,
      password_reset_tokens: 1,
      profiles: 1,
    });

    const result = admin.deleteUserRecord(user.id);
    expect(result).toEqual({
      id: user.id,
      username,
      deleted: true,
      removed: {
        auth_sessions: 1,
        auth_accounts: 1,
        email_verification_tokens: 1,
        game_favorites: 1,
        welcome_tokens: 1,
        password_reset_tokens: 1,
      },
    });

    const serialized = JSON.stringify(result);
    expect(serialized.includes(email)).toBe(false);
    expect(serialized.includes("F30 Test User")).toBe(false);
    expect(serialized.includes("full_name")).toBe(false);

    const after = await countsFor(user.id);
    expect(after).toEqual({
      auth_sessions: 0,
      auth_accounts: 0,
      email_verification_tokens: 0,
      game_favorites: 0,
      welcome_tokens: 0,
      password_reset_tokens: 0,
      profiles: 0,
    });
    expect(admin.listProfiles().some((profile) => profile.id === user.id)).toBe(false);
  });

  it("frees lower(username) and email so the same nick/email can register again", async () => {
    const username = "f30_reregister";
    const email = "f30_reregister@example.com";
    const first = admin.createUserRecord(userBody(username, email));
    await seedArtifacts(first.id);

    admin.deleteUserRecord(first.id);

    const second = admin.createUserRecord(userBody(username.toUpperCase(), email.toUpperCase()));
    expect(second.id).not.toBe(first.id);
    expect(second.username).toBe(username);
    expect(second.email).toBe(email);
    expect(admin.listProfiles().some((profile) => profile.id === second.id)).toBe(true);
  });

  it("returns 404 for an unknown profile", () => {
    const error = caught(() => admin.deleteUserRecord("p-f30-missing"));
    expect(statusOf(error)).toBe(404);
    expect(messageOf(error)).toContain("No existe el usuario");
  });

  it("rejects an admin profile with 409 and leaves the row intact", async () => {
    await context.db.execute({
      sql: `INSERT INTO profiles (id, username, full_name, phone, role, is_demo, created_at)
            VALUES ('p-f30-admin', 'f30_admin', 'F30 Admin', '+5492262000000', 'admin', 0, ?)`,
      args: ["2030-01-01T00:00:00.000Z"],
    });
    const error = caught(() => admin.deleteUserRecord("p-f30-admin"));
    expect(statusOf(error)).toBe(409);
    expect(messageOf(error)).toContain("administrador");
    const counts = await countsFor("p-f30-admin");
    expect(counts.profiles).toBe(1);
  });

  it("rejects a demo profile with 409 and leaves the row intact", async () => {
    await context.db.execute({
      sql: `INSERT INTO profiles (id, username, full_name, phone, role, is_demo, created_at)
            VALUES ('p-f30-demo', 'f30_demo', 'F30 Demo', '+5492262000000', 'user', 1, ?)`,
      args: ["2030-01-01T00:00:00.000Z"],
    });
    const error = caught(() => admin.deleteUserRecord("p-f30-demo"));
    expect(statusOf(error)).toBe(409);
    expect(messageOf(error)).toContain("demo");
    const counts = await countsFor("p-f30-demo");
    expect(counts.profiles).toBe(1);
  });

  it("rejects a reservation organizer with 409 without partial delete", async () => {
    const user = admin.createUserRecord(userBody("f30_organizer", "f30_organizer@example.com"));
    await seedArtifacts(user.id);
    await insertReservation("res-f30-org", user.id);

    const before = await countsFor(user.id);
    const error = caught(() => admin.deleteUserRecord(user.id));
    expect(statusOf(error)).toBe(409);
    expect(messageOf(error)).toContain("organizador");
    expect(await countsFor(user.id)).toEqual(before);
  });

  it("rejects a profile that appears in reservation_players with 409", async () => {
    const user = admin.createUserRecord(userBody("f30_player", "f30_player@example.com"));
    await seedArtifacts(user.id);
    await insertReservation("res-f30-player", "p-test-org");
    await context.db.execute({
      sql: `INSERT INTO reservation_players (reservation_id, profile_id, position, attendance_status)
            VALUES ('res-f30-player', ?, 0, 'pending')`,
      args: [user.id],
    });

    const before = await countsFor(user.id);
    const error = caught(() => admin.deleteUserRecord(user.id));
    expect(statusOf(error)).toBe(409);
    expect(messageOf(error)).toContain("jugador");
    expect(await countsFor(user.id)).toEqual(before);
  });

  it("rejects a profile with play_sessions rows with 409", async () => {
    const user = admin.createUserRecord(userBody("f30_play", "f30_play@example.com"));
    await seedArtifacts(user.id);
    await insertReservation("res-f30-play", "p-test-org");
    await context.db.execute({
      sql: `INSERT INTO play_sessions
              (id, profile_id, game_id, reservation_id, date, duration_minutes, box_id)
            VALUES ('play-f30', ?, 'f30-game', 'res-f30-play', '2031-02-01', 60, 'A1')`,
      args: [user.id],
    });

    const before = await countsFor(user.id);
    const error = caught(() => admin.deleteUserRecord(user.id));
    expect(statusOf(error)).toBe(409);
    expect(messageOf(error)).toContain("sesiones de juego");
    expect(await countsFor(user.id)).toEqual(before);
  });

  it("rolls back all child deletes when the transaction fails mid-way", async () => {
    const user = admin.createUserRecord(userBody("f30_rollback", "f30_rollback@example.com"));
    await seedArtifacts(user.id);
    const before = await countsFor(user.id);

    await context.db.execute(
      `CREATE TRIGGER f30_block_profile_delete
       BEFORE DELETE ON profiles
       BEGIN
         SELECT RAISE(ABORT, 'f30 forced rollback');
       END`
    );
    const error = caught(() => admin.deleteUserRecord(user.id));
    await context.db.execute("DROP TRIGGER f30_block_profile_delete");

    expect(error).toBeTruthy();
    expect(await countsFor(user.id)).toEqual(before);
  });

  it("leaves historical reservation_events.actor_profile_id and expenses.created_by untouched", async () => {
    const user = admin.createUserRecord(userBody("f30_history", "f30_history@example.com"));
    await insertReservation("res-f30-hist", "p-test-org");
    await context.db.execute({
      sql: `INSERT INTO reservation_events
              (id, reservation_id, type, actor_profile_id, actor_role, message, created_at, read_at)
            VALUES ('evt-f30-hist', 'res-f30-hist', 'reservation.history_test', ?, 'user',
                    'historial', '2031-01-01T00:00:00.000Z', NULL)`,
      args: [user.id],
    });
    await context.db.execute({
      sql: `INSERT INTO expenses
              (id, date, category_id, description, amount_ars, created_by, created_at, updated_at)
            VALUES ('exp-f30-hist', '2031-02-01', 'expcat-alquiler', 'F30 hist', 100, ?,
                    '2031-01-01T00:00:00.000Z', '2031-01-01T00:00:00.000Z')`,
      args: [user.id],
    });

    const result = admin.deleteUserRecord(user.id);
    expect(result.deleted).toBe(true);

    const event = await context.db.execute({
      sql: "SELECT actor_profile_id FROM reservation_events WHERE id = 'evt-f30-hist'",
    });
    expect(event.rows[0]?.actor_profile_id).toBe(user.id);
    const expense = await context.db.execute({
      sql: "SELECT created_by FROM expenses WHERE id = 'exp-f30-hist'",
    });
    expect(expense.rows[0]?.created_by).toBe(user.id);
  });
});

describe("F30 delete-user source wiring", () => {
  it("wires the POST delete route and exported helper in the admin server", () => {
    const server = readSource("admin/server.mjs");
    expect(server).toContain("/^\\/api\\/users\\/([^/]+)\\/delete$/");
    expect(server).toContain("deleteUserRecord");
    expect(server).toContain("deleteUserRecord,");
  });

  it("renders the red button, confirmation modal and success notice in the Users UI", () => {
    const users = readSource("admin/src/screens/Users.tsx");
    expect(users).toContain("Borrar usuario");
    expect(users).toContain("Ver detalle");
    expect(users).toContain("DeleteUserModal");
    expect(users).toContain("Usuario borrado");
    expect(users).toContain("button--sm button--danger");
    expect(users).toContain("setReloadKey");

    const modal = readSource("admin/src/components/DeleteUserModal.tsx");
    expect(modal).toContain("Se eliminarán la cuenta, sesiones, tokens y favoritos. No se puede deshacer.");
    expect(modal).toContain("Cancelar");
    expect(modal).toContain("Borrar usuario");
    expect(modal).toContain("deleteUser");

    const api = readSource("admin/src/api.ts");
    expect(api).toContain("export const deleteUser");
    expect(api).toContain("/delete");

    const css = readSource("admin/src/styles.css");
    expect(css).toContain(".button--danger {");
  });
});
