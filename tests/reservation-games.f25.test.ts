import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createReservation, updateReservationGames } from "../lib/reservations/service";
import { getPublicReservationById, getPublicReservationsForRange } from "../lib/reservations/read";
import { ValidationError, type CreateReservationInput } from "../lib/reservations/types";
import { createTestDatabase, type TestDatabase } from "./helpers/test-db";

type AdminGame = { id: string; title: string; is_active: number; position: number };
type AdminReservation = { id: string; status: string; games: AdminGame[] };
type AdminModule = {
  createReservationRecord: (body: Record<string, unknown>) => AdminReservation;
  cancelReservation: (id: string) => AdminReservation;
  updateReservationGamesRecord: (id: string, body: Record<string, unknown>) => AdminReservation;
  archiveGameRecord: (id: string) => AdminGame;
  gamesAnalytics: (days?: number) => {
    days: number;
    since: string;
    until: string;
    total_selections: number;
    total_reservations: number;
    top: Array<{ game_id: string; title: string; is_active: number; count: number }>;
    zero: Array<{ game_id: string; title: string }>;
    platform_share: Array<{ platform_id: string; name: string; count: number; share: number }>;
  };
  closeAdminDb: () => void;
};

let context: TestDatabase;
let admin: AdminModule;

const FIXED_NOW = new Date("2030-01-01T12:00:00.000Z");

function baseInput(overrides: Partial<CreateReservationInput> = {}): CreateReservationInput {
  return {
    organizerProfileId: "p-test-org",
    date: "2030-01-10",
    startTime: "12:00",
    durationHours: 1,
    playerProfileIds: ["p-test-org"],
    preferredBoxId: "A1",
    paymentMethod: "mercadopago",
    now: FIXED_NOW,
    ...overrides,
  };
}

async function insertCatalog(
  db: TestDatabase["db"],
  games: Array<{ id: string; title: string; isActive: number; position: number; platformId: string }>
) {
  const platforms = Array.from(new Set(games.map((game) => game.platformId)));
  for (const [index, platformId] of platforms.entries()) {
    await db.execute(
      "INSERT INTO platforms (id, name, is_active, position) VALUES (?, ?, 1, ?)",
      [platformId, platformId === "steam" ? "Steam" : "Riot Games", index]
    );
  }
  for (const game of games) {
    await db.execute(
      "INSERT INTO games " +
        "(id, title, tagline, genre, subgenre, average_match_duration, learning_curve, " +
        "official_tournaments, image_path, is_active, is_featured, position) " +
        "VALUES (?, ?, '', 'FPS', '', '30 min', 'Media', 0, '/images/games/placeholder.svg', ?, 0, ?)",
      [game.id, game.title, game.isActive, game.position]
    );
    await db.execute("INSERT INTO game_platforms (game_id, platform_id) VALUES (?, ?)", [
      game.id,
      game.platformId,
    ]);
  }
}

async function clearReservations(db: TestDatabase["db"]) {
  for (const table of [
    "reservation_games",
    "reservation_events",
    "reservation_slots",
    "reservation_boxes",
    "reservation_players",
    "reservations",
  ]) {
    await db.execute("DELETE FROM " + table);
  }
}

async function reservationGameRows(db: TestDatabase["db"], reservationId: string) {
  const result = await db.execute(
    "SELECT game_id, position FROM reservation_games WHERE reservation_id = ? ORDER BY position",
    [reservationId]
  );
  return result.rows.map((row) => ({ id: String(row.game_id), position: Number(row.position) }));
}

function localToday(): string {
  const now = new Date();
  const pad = (value: number) => String(value).padStart(2, "0");
  return now.getFullYear() + "-" + pad(now.getMonth() + 1) + "-" + pad(now.getDate());
}

function addDays(date: string, days: number): string {
  const [year, month, day] = date.split("-").map(Number);
  const shifted = new Date(Date.UTC(year, month - 1, day + days));
  const pad = (value: number) => String(value).padStart(2, "0");
  return (
    shifted.getUTCFullYear() +
    "-" +
    pad(shifted.getUTCMonth() + 1) +
    "-" +
    pad(shifted.getUTCDate())
  );
}

function caught(fn: () => unknown): unknown {
  try {
    fn();
  } catch (error) {
    return error;
  }
  return undefined;
}

function statusOf(error: unknown): number | undefined {
  if (typeof error !== "object" || error === null || !("status" in error)) return undefined;
  const status = (error as { status?: unknown }).status;
  return typeof status === "number" ? status : undefined;
}

beforeAll(async () => {
  context = await createTestDatabase();
  await insertCatalog(context.db, [
    { id: "cs2", title: "Counter-Strike 2", isActive: 1, position: 0, platformId: "steam" },
    { id: "lol", title: "League of Legends", isActive: 1, position: 1, platformId: "riot" },
    { id: "dota", title: "Dota 2", isActive: 1, position: 2, platformId: "steam" },
    { id: "archived", title: "Archived Game", isActive: 0, position: 3, platformId: "steam" },
  ]);
  process.env.ADMIN_DB_PATH = context.dbPath;
  const specifier = new URL("../admin/server.mjs", import.meta.url).href;
  admin = (await import(/* @vite-ignore */ specifier)) as AdminModule;
});

afterAll(() => {
  admin.closeAdminDb();
  context.cleanup();
});

describe("F25 reservation games domain", () => {
  beforeEach(async () => {
    await clearReservations(context.db);
    await context.db.execute(
      "UPDATE games SET is_active = CASE WHEN id = 'archived' THEN 0 ELSE 1 END"
    );
  });

  it("allows zero selections (absent or empty)", async () => {
    const withoutField = await createReservation(baseInput(), { db: context.db });
    expect(withoutField.games).toEqual([]);

    const empty = await createReservation(baseInput({ gameIds: [] }), { db: context.db });
    expect(empty.games).toEqual([]);
    expect(await reservationGameRows(context.db, empty.reservationId)).toEqual([]);
  });

  it("stores one selection as the primary game", async () => {
    const created = await createReservation(baseInput({ gameIds: ["cs2"] }), { db: context.db });
    expect(created.games).toEqual([
      { id: "cs2", title: "Counter-Strike 2", is_active: 1, position: 0 },
    ]);
    expect(await reservationGameRows(context.db, created.reservationId)).toEqual([
      { id: "cs2", position: 0 },
    ]);
  });

  it("preserves order, dedupes keeping the first occurrence and makes position 0 primary", async () => {
    const created = await createReservation(
      baseInput({ gameIds: ["lol", "cs2", "lol", "dota"] }),
      { db: context.db }
    );
    expect(created.games.map((game) => game.id)).toEqual(["lol", "cs2", "dota"]);
    expect(created.games.map((game) => game.position)).toEqual([0, 1, 2]);
    expect(await reservationGameRows(context.db, created.reservationId)).toEqual([
      { id: "lol", position: 0 },
      { id: "cs2", position: 1 },
      { id: "dota", position: 2 },
    ]);

    const players = await context.db.execute(
      "SELECT COUNT(*) AS n FROM reservation_players WHERE reservation_id = ?",
      [created.reservationId]
    );
    const boxes = await context.db.execute(
      "SELECT COUNT(*) AS n FROM reservation_boxes WHERE reservation_id = ?",
      [created.reservationId]
    );
    const slots = await context.db.execute(
      "SELECT COUNT(*) AS n FROM reservation_slots WHERE reservation_id = ?",
      [created.reservationId]
    );
    expect(Number(players.rows[0].n)).toBe(1);
    expect(Number(boxes.rows[0].n)).toBe(1);
    expect(Number(slots.rows[0].n)).toBe(1);
  });

  it("rejects an archived game for a new selection and rolls the hold back", async () => {
    await expect(
      createReservation(baseInput({ gameIds: ["archived"] }), { db: context.db })
    ).rejects.toBeInstanceOf(ValidationError);

    const count = await context.db.execute("SELECT COUNT(*) AS n FROM reservations");
    expect(Number(count.rows[0].n)).toBe(0);
  });

  it("accepts exactly 15 games and rejects 16", async () => {
    const ids = Array.from({ length: 16 }, (_, index) => "bulk-" + index);
    for (const [index, id] of ids.entries()) {
      await context.db.execute(
        "INSERT INTO games " +
          "(id, title, tagline, genre, subgenre, average_match_duration, learning_curve, " +
          "official_tournaments, image_path, is_active, is_featured, position) " +
          "VALUES (?, ?, '', 'FPS', '', '30 min', 'Media', 0, '/images/games/placeholder.svg', 1, 0, ?)",
        [id, "Bulk " + index, 100 + index]
      );
    }

    const ok = await createReservation(baseInput({ gameIds: ids.slice(0, 15) }), {
      db: context.db,
    });
    expect(ok.games).toHaveLength(15);

    await expect(
      createReservation(baseInput({ gameIds: ids }), { db: context.db })
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it("rejects unknown and malformed game ids", async () => {
    await expect(
      createReservation(baseInput({ gameIds: ["does-not-exist"] }), { db: context.db })
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      createReservation(baseInput({ gameIds: ["cs2", ""] }), { db: context.db })
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      createReservation(baseInput({ gameIds: [42 as unknown as string] }), { db: context.db })
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it("still resolves an archived game on an existing reservation", async () => {
    const created = await createReservation(baseInput({ gameIds: ["cs2"] }), { db: context.db });
    await context.db.execute("UPDATE games SET is_active = 0 WHERE id = 'cs2'");

    const publicById = await getPublicReservationById(context.db, created.reservationId);
    expect(publicById?.games).toEqual([
      { id: "cs2", title: "Counter-Strike 2", is_active: 0, position: 0 },
    ]);

    const publicRange = await getPublicReservationsForRange(
      context.db,
      created.date,
      created.date
    );
    expect(publicRange[0]?.games.map((game) => game.id)).toEqual(["cs2"]);
  });

  it("replaces the selection and only records a primary change when it changes", async () => {
    const created = await createReservation(
      baseInput({ gameIds: ["lol", "cs2"] }),
      { db: context.db }
    );

    const unchanged = await updateReservationGames(created.reservationId, ["lol", "dota"], {
      db: context.db,
      now: FIXED_NOW,
    });
    expect(unchanged.map((game) => game.id)).toEqual(["lol", "dota"]);
    let events = await context.db.execute(
      "SELECT type FROM reservation_events WHERE reservation_id = ?",
      [created.reservationId]
    );
    expect(events.rows).toHaveLength(0);

    const changed = await updateReservationGames(created.reservationId, ["dota", "lol"], {
      db: context.db,
      now: FIXED_NOW,
    });
    expect(changed.map((game) => game.id)).toEqual(["dota", "lol"]);
    events = await context.db.execute(
      "SELECT type, message FROM reservation_events WHERE reservation_id = ? ORDER BY created_at",
      [created.reservationId]
    );
    expect(events.rows).toHaveLength(1);
    expect(events.rows[0].type).toBe("reservation.primary_game_changed");
    expect(String(events.rows[0].message)).toContain("lol");
    expect(String(events.rows[0].message)).toContain("dota");

    const cleared = await updateReservationGames(created.reservationId, [], { db: context.db });
    expect(cleared).toEqual([]);
    expect(await reservationGameRows(context.db, created.reservationId)).toEqual([]);
  });

  it("keeps an already-attached archived game on update but rejects adding a new archived one", async () => {
    const created = await createReservation(baseInput({ gameIds: ["cs2"] }), { db: context.db });
    await context.db.execute("UPDATE games SET is_active = 0 WHERE id = 'cs2'");

    const kept = await updateReservationGames(created.reservationId, ["cs2", "lol"], {
      db: context.db,
    });
    expect(kept.map((game) => game.id)).toEqual(["cs2", "lol"]);
    expect(kept[0].is_active).toBe(0);

    await expect(
      updateReservationGames(created.reservationId, ["cs2", "archived"], { db: context.db })
    ).rejects.toBeInstanceOf(ValidationError);

    expect(await reservationGameRows(context.db, created.reservationId)).toEqual([
      { id: "cs2", position: 0 },
      { id: "lol", position: 1 },
    ]);
  });

  it("rejects game edits on a cancelled or completed reservation", async () => {
    const created = await createReservation(baseInput({ gameIds: ["cs2"] }), { db: context.db });

    await context.db.execute("UPDATE reservations SET status = 'cancelled' WHERE id = ?", [
      created.reservationId,
    ]);
    await expect(
      updateReservationGames(created.reservationId, ["lol"], { db: context.db })
    ).rejects.toBeInstanceOf(ValidationError);

    await context.db.execute("UPDATE reservations SET status = 'completed' WHERE id = ?", [
      created.reservationId,
    ]);
    await expect(
      updateReservationGames(created.reservationId, ["lol"], { db: context.db })
    ).rejects.toBeInstanceOf(ValidationError);

    expect(await reservationGameRows(context.db, created.reservationId)).toEqual([
      { id: "cs2", position: 0 },
    ]);
  });
});

describe("F25 admin reservation games and analytics", () => {
  const today = localToday();

  beforeAll(async () => {
    await clearReservations(context.db);
    await context.db.execute("DELETE FROM game_platforms");
    await context.db.execute("DELETE FROM games");
    await context.db.execute("DELETE FROM platforms");
    await insertCatalog(context.db, [
      { id: "cs2", title: "Counter-Strike 2", isActive: 1, position: 0, platformId: "steam" },
      { id: "lol", title: "League of Legends", isActive: 1, position: 1, platformId: "riot" },
      { id: "dota", title: "Dota 2", isActive: 1, position: 2, platformId: "steam" },
      { id: "archived", title: "Archived Game", isActive: 0, position: 3, platformId: "steam" },
      { id: "cross", title: "Cross Platform", isActive: 1, position: 4, platformId: "steam" },
      { id: "future-only", title: "Future Only", isActive: 1, position: 5, platformId: "steam" },
    ]);
    await context.db.execute(
      "INSERT INTO game_platforms (game_id, platform_id) VALUES ('cross', 'riot')"
    );
  });

  function createAdminReservation(start: string, gameIds: string[], date = today) {
    return admin.createReservationRecord({
      date,
      start_time: start,
      duration_hours: 1,
      organizer_username: "test_org",
      team_size: 1,
      team_players: [],
      box_ids: ["A1"],
      game_ids: gameIds,
      payment_approved: true,
    });
  }

  it("round-trips game_ids and excludes cancelled/future reservations from analytics", () => {
    const kept = createAdminReservation("12:00", ["cs2", "cross"]);
    expect(kept.games.map((game) => game.id)).toEqual(["cs2", "cross"]);
    expect(kept.games[0].position).toBe(0);

    const cancelled = createAdminReservation("13:00", ["cs2"]);
    admin.cancelReservation(cancelled.id);

    const future = createAdminReservation("12:00", ["future-only"], addDays(today, 10));
    expect(future.games.map((game) => game.id)).toEqual(["future-only"]);

    const analytics = admin.gamesAnalytics(30);
    expect(analytics.until).toBe(today);

    const top = new Map(analytics.top.map((game) => [game.game_id, game]));
    expect(top.get("cs2")?.count).toBe(1);
    expect(top.get("cross")?.count).toBe(1);
    expect(top.has("future-only")).toBe(false);
    expect(analytics.total_selections).toBe(2);
    expect(analytics.total_reservations).toBe(1);

    const zero = analytics.zero.map((game) => game.game_id);
    expect(zero).toContain("dota");
    expect(zero).toContain("lol");
    expect(zero).toContain("future-only");
    expect(zero).not.toContain("archived");
    expect(zero).not.toContain("cs2");
    expect(zero).not.toContain("cross");

    const steam = analytics.platform_share.find((platform) => platform.platform_id === "steam");
    const riot = analytics.platform_share.find((platform) => platform.platform_id === "riot");
    expect(steam?.count).toBe(2);
    expect(steam?.share).toBe(1);
    expect(riot?.count).toBe(1);
    expect(riot?.share).toBe(0.5);
    expect((steam?.share ?? 0) + (riot?.share ?? 0)).toBeGreaterThan(1);
  });

  it("updates the selection through the admin route and guards missing/cancelled reservations", () => {
    const created = createAdminReservation("14:00", ["lol"]);
    const updated = admin.updateReservationGamesRecord(created.id, { game_ids: ["dota", "lol"] });
    expect(updated.games.map((game) => game.id)).toEqual(["dota", "lol"]);

    const cleared = admin.updateReservationGamesRecord(created.id, { game_ids: [] });
    expect(cleared.games).toEqual([]);

    expect(statusOf(caught(() => admin.updateReservationGamesRecord("missing", { game_ids: [] })))).toBe(404);
    expect(statusOf(caught(() => createAdminReservation("18:00", ["archived"])))).toBe(422);

    const attach = createAdminReservation("16:00", ["lol"]);
    admin.archiveGameRecord("lol");
    const kept = admin.updateReservationGamesRecord(attach.id, { game_ids: ["lol", "dota"] });
    expect(kept.games.map((game) => game.id)).toEqual(["lol", "dota"]);
    expect(kept.games[0].is_active).toBe(0);

    const cancelled = createAdminReservation("15:00", ["cs2"]);
    admin.cancelReservation(cancelled.id);
    expect(
      statusOf(caught(() => admin.updateReservationGamesRecord(cancelled.id, { game_ids: ["dota"] })))
    ).toBe(422);
  });
});
