import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createReservation } from "../lib/reservations/service";
import type { CreateReservationInput } from "../lib/reservations/types";
import { addGame, removeGame, setPrimaryGame } from "../admin/src/game-picker-logic";
import { createTestDatabase, type TestDatabase } from "./helpers/test-db";

type ProfileGamePlayed = {
  game_id: string;
  title: string;
  count: number;
  last_played: string;
  is_active: number;
};
type ProfileFavoriteGame = { game_id: string; title: string; is_active: number };
type ProfileRow = {
  id: string;
  username: string;
  favorites: string[];
  favorite_games: ProfileFavoriteGame[];
  games_played: ProfileGamePlayed[];
};
type AdminModule = {
  listProfiles: () => ProfileRow[];
  createReservationRecord: (body: Record<string, unknown>) => { id: string };
  cancelReservation: (id: string) => unknown;
  archiveGameRecord: (id: string) => unknown;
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

async function insertCatalog(db: TestDatabase["db"]) {
  const games = [
    { id: "cs2", title: "Counter-Strike 2", isActive: 1, position: 0, platformId: "steam" },
    { id: "lol", title: "League of Legends", isActive: 1, position: 1, platformId: "riot" },
    { id: "dota", title: "Dota 2", isActive: 1, position: 2, platformId: "steam" },
    { id: "archived", title: "Archived Game", isActive: 0, position: 3, platformId: "steam" },
  ];
  for (const [index, platformId] of ["steam", "riot"].entries()) {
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

async function clearData(db: TestDatabase["db"]) {
  for (const table of [
    "reservation_games",
    "reservation_events",
    "reservation_slots",
    "reservation_boxes",
    "reservation_players",
    "reservations",
    "game_favorites",
  ]) {
    await db.execute("DELETE FROM " + table);
  }
  await db.execute("UPDATE games SET is_active = CASE WHEN id = 'archived' THEN 0 ELSE 1 END");
}

function profile(username: string): ProfileRow {
  const found = admin.listProfiles().find((row) => row.username === username);
  if (!found) throw new Error("missing profile " + username);
  return found;
}

function playedPairs(row: ProfileRow): Array<[string, number]> {
  return row.games_played.map((game) => [game.game_id, game.count]);
}

beforeAll(async () => {
  context = await createTestDatabase();
  await insertCatalog(context.db);
  process.env.ADMIN_DB_PATH = context.dbPath;
  const specifier = new URL("../admin/server.mjs", import.meta.url).href;
  admin = (await import(/* @vite-ignore */ specifier)) as AdminModule;
});

afterAll(() => {
  admin.closeAdminDb();
  context.cleanup();
});

describe("F26 profile games aggregation", () => {
  beforeEach(async () => {
    await clearData(context.db);
  });

  it("counts a multi-player reservation once per game for organizer and players", async () => {
    await createReservation(
      baseInput({ playerProfileIds: ["p-test-org", "p-test-a"], gameIds: ["cs2", "lol"] }),
      { db: context.db }
    );

    const organizer = profile("test_org");
    const player = profile("test_a");
    expect(playedPairs(organizer)).toEqual([
      ["cs2", 1],
      ["lol", 1],
    ]);
    expect(playedPairs(player)).toEqual([
      ["cs2", 1],
      ["lol", 1],
    ]);
    expect(organizer.games_played[0].last_played).toBe("2030-01-10");
  });

  it("counts distinct reservations and keeps the latest last_played date", async () => {
    await createReservation(baseInput({ gameIds: ["cs2"] }), { db: context.db });
    await createReservation(
      baseInput({ date: "2030-01-12", startTime: "14:00", gameIds: ["cs2"] }),
      { db: context.db }
    );

    const organizer = profile("test_org");
    expect(playedPairs(organizer)).toEqual([["cs2", 2]]);
    expect(organizer.games_played[0].last_played).toBe("2030-01-12");
  });

  it("excludes cancelled reservations", async () => {
    const created = await createReservation(baseInput({ gameIds: ["dota"] }), {
      db: context.db,
    });
    admin.cancelReservation(created.reservationId);

    expect(profile("test_org").games_played).toEqual([]);
  });

  it("excludes guests with no profile while counting the reservation once", async () => {
    admin.createReservationRecord({
      date: "2030-01-11",
      start_time: "12:00",
      duration_hours: 1,
      organizer_username: "test_org",
      team_size: 2,
      team_players: [{ kind: "guest", name: "Invitado sin cuenta" }],
      game_ids: ["lol"],
      payment_approved: true,
    });

    expect(playedPairs(profile("test_org"))).toEqual([["lol", 1]]);
    const guests = await context.db.execute(
      "SELECT COUNT(*) AS n FROM reservation_players WHERE profile_id IS NULL"
    );
    expect(Number(guests.rows[0].n)).toBe(1);
    expect(profile("test_a").games_played).toEqual([]);
  });

  it("keeps archived games in the history with is_active 0", async () => {
    await createReservation(baseInput({ gameIds: ["cs2"] }), { db: context.db });
    admin.archiveGameRecord("cs2");

    const organizer = profile("test_org");
    expect(organizer.games_played).toEqual([
      {
        game_id: "cs2",
        title: "Counter-Strike 2",
        count: 1,
        last_played: "2030-01-10",
        is_active: 0,
      },
    ]);
  });

  it("returns empty arrays for a profile with no history", () => {
    const idle = profile("test_b");
    expect(idle.games_played).toEqual([]);
    expect(idle.favorite_games).toEqual([]);
    expect(idle.favorites).toEqual([]);
  });

  it("returns structured favorites while keeping the legacy title list", async () => {
    const createdAt = "2030-01-01T00:00:00.000Z";
    await context.db.execute(
      "INSERT INTO game_favorites (profile_id, game_id, created_at) VALUES (?, ?, ?)",
      ["p-test-a", "cs2", createdAt]
    );
    await context.db.execute(
      "INSERT INTO game_favorites (profile_id, game_id, created_at) VALUES (?, ?, ?)",
      ["p-test-a", "archived", createdAt]
    );

    const player = profile("test_a");
    expect(player.favorite_games.map((game) => game.game_id)).toEqual(["archived", "cs2"]);
    expect(player.favorite_games.find((game) => game.game_id === "archived")?.is_active).toBe(0);
    expect(player.favorites).toEqual(["Archived Game", "Counter-Strike 2"]);
  });
});

describe("F26 game picker ordering", () => {
  it("adds the first selection as primary and keeps order", () => {
    expect(addGame([], "cs2")).toEqual(["cs2"]);
    expect(addGame(["cs2"], "lol")).toEqual(["cs2", "lol"]);
  });

  it("dedupes repeated additions", () => {
    expect(addGame(["cs2"], "cs2")).toEqual(["cs2"]);
    expect(addGame(["cs2", "lol"], "cs2")).toEqual(["cs2", "lol"]);
  });

  it("moves the old primary to the additional list when the primary changes", () => {
    expect(setPrimaryGame(["cs2", "lol"], "dota")).toEqual(["dota", "cs2", "lol"]);
    expect(setPrimaryGame(["cs2", "lol", "dota"], "dota")).toEqual(["dota", "cs2", "lol"]);
  });

  it("promotes the next game when the primary is removed", () => {
    expect(setPrimaryGame(["cs2", "lol"], null)).toEqual(["lol"]);
    expect(removeGame(["cs2", "lol"], "cs2")).toEqual(["lol"]);
    expect(removeGame(["cs2", "lol", "dota"], "lol")).toEqual(["cs2", "dota"]);
  });
});