import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { DatabaseClient } from "../lib/db/driver";
import { filterTeammateOptions } from "../lib/booking/teammate-options";
import { createTestDatabase, type TestDatabase } from "./helpers/test-db";

const dbRef = vi.hoisted(() => ({ db: null as DatabaseClient | null }));
const getCurrentProfileMock = vi.hoisted(() => vi.fn());
const revalidatePathMock = vi.hoisted(() => vi.fn());

vi.mock("@/lib/db/client", () => ({
  getDatabase: () => dbRef.db,
}));
vi.mock("@/lib/auth/session", () => ({
  getCurrentProfile: getCurrentProfileMock,
}));
vi.mock("next/cache", () => ({
  revalidatePath: revalidatePathMock,
}));
vi.mock("server-only", () => ({}));

import {
  createPublicReservationAction,
  type PublicReservationInput,
} from "../app/reservations/actions";
import {
  getCalendarData,
  getUserAreaData,
  getUserPlayedGames,
} from "../lib/db/queries";

type ProfileGamePlayed = {
  game_id: string;
  title: string;
  count: number;
  last_played: string;
  is_active: number;
};
type AdminProfileRow = {
  id: string;
  username: string;
  games_played: ProfileGamePlayed[];
};
type AdminModule = {
  listProfiles: () => AdminProfileRow[];
  cancelReservation: (id: string) => unknown;
  archiveGameRecord: (id: string) => unknown;
  closeAdminDb: () => void;
};

const ORGANIZER = {
  id: "p-test-org",
  username: "test_org",
  fullName: "Test Organizer",
  phone: "+54 9 000 000 0000",
  email: "test_org@example.com",
  role: "user" as const,
  mustChangePassword: false,
};

let context: TestDatabase;
let admin: AdminModule;

function makeInput(overrides: Partial<PublicReservationInput> = {}): PublicReservationInput {
  return {
    date: "2099-05-20",
    startTime: "12:00",
    durationHours: 1,
    teamSize: 1,
    inviteeUsernames: [],
    preferredBoxId: "A1",
    gameIds: [],
    ...overrides,
  };
}

function loginAsOrganizer() {
  getCurrentProfileMock.mockResolvedValue(ORGANIZER);
}

function readSource(relative: string) {
  return readFileSync(fileURLToPath(new URL("../" + relative, import.meta.url)), "utf8");
}

beforeAll(async () => {
  context = await createTestDatabase();
  dbRef.db = context.db;
  process.env.ADMIN_DB_PATH = context.dbPath;
  const specifier = new URL("../admin/server.mjs", import.meta.url).href;
  admin = (await import(/* @vite-ignore */ specifier)) as AdminModule;

  const games = [
    { id: "cs2", title: "Counter-Strike 2", position: 0 },
    { id: "lol", title: "League of Legends", position: 1 },
    { id: "dota", title: "Dota 2", position: 2 },
  ];
  for (const game of games) {
    await context.db.execute(
      "INSERT INTO games (id, title, tagline, genre, subgenre, average_match_duration, " +
        "learning_curve, official_tournaments, image_path, is_active, is_featured, position) " +
        "VALUES (?, ?, '', 'FPS', '', '30 min', 'Media', 0, '/images/games/placeholder.svg', 1, 0, ?)",
      [game.id, game.title, game.position]
    );
  }
});

afterAll(() => {
  admin.closeAdminDb();
  context.cleanup();
});

beforeEach(async () => {
  getCurrentProfileMock.mockReset();
  revalidatePathMock.mockReset();
  for (const table of [
    "reservation_games",
    "reservation_events",
    "reservation_slots",
    "reservation_boxes",
    "reservation_players",
    "reservations",
  ]) {
    await context.db.execute("DELETE FROM " + table);
  }
  await context.db.execute("UPDATE games SET is_active = 1");
  await context.db.execute("UPDATE site_settings SET transfer_alias = ? WHERE id = 1", [
    "alias.f38.test",
  ]);
});

describe("F38 public invite username-only behavior", () => {
  it("filters invite options by username only, case-insensitively, ignoring full names", () => {
    const options = [
      { id: "1", username: "Juan_Perez", fullName: "Carlos Gomez" },
      { id: "2", username: "maria_g", fullName: "Juan Carlos" },
      { id: "3", username: "jose", fullName: "Maria Lopez" },
    ];

    expect(filterTeammateOptions(options, "juan", []).map((o) => o.username)).toEqual([
      "Juan_Perez",
    ]);
    expect(filterTeammateOptions(options, "PEREZ", []).map((o) => o.username)).toEqual([
      "Juan_Perez",
    ]);
    expect(filterTeammateOptions(options, "carlos", [])).toEqual([]);
    expect(filterTeammateOptions(options, "maria", []).map((o) => o.username)).toEqual([
      "maria_g",
    ]);
    expect(filterTeammateOptions(options, "", ["JUAN_PEREZ", "jose"]).map((o) => o.username)).toEqual([
      "maria_g",
    ]);
  });

  it("caps results at the autocomplete limit", () => {
    const options = Array.from({ length: 12 }, (_, index) => ({
      id: String(index),
      username: "player_" + index,
    }));
    const matches = filterTeammateOptions(options, "", []);
    expect(matches).toHaveLength(8);
    expect(matches.map((o) => o.username)[0]).toBe("player_0");
  });

  it("serves invite options without full names from getCalendarData", async () => {
    const data = await getCalendarData("2099-05-16", false, { id: "p-test-org" });
    const option = data.inviteOptions.find((profile) => profile.username === "test_a");
    expect(option).toEqual({ id: "p-test-a", username: "test_a", isDemo: false });
    expect("fullName" in (option as Record<string, unknown>)).toBe(false);
  });

  it("renders only @username in the public autocomplete and keeps admin full names", () => {
    const calendar = readSource("app/booking-calendar.tsx");
    const css = readSource("app/globals.css");
    const queries = readSource("lib/db/queries.ts");

    expect(calendar.includes("fullName")).toBe(false);
    expect(calendar.includes("booking-autocomplete__name")).toBe(false);
    expect(calendar.includes("booking-autocomplete__demo")).toBe(false);
    expect(calendar.includes("filterTeammateOptions")).toBe(true);
    expect(calendar.includes('<span className="booking-autocomplete__username">@{option.username}</span>')).toBe(
      true
    );

    expect(queries.includes("fullName")).toBe(false);
    expect(queries.includes("full_name FROM profiles ORDER BY username")).toBe(false);

    expect(css.includes(".booking-autocomplete__name")).toBe(false);
    expect(css.includes(".booking-autocomplete__demo")).toBe(false);
    expect(css.includes(".booking-autocomplete__username")).toBe(true);
    expect(css.includes(".booking-autocomplete__option")).toBe(true);

    const adminAutocomplete = readSource("admin/src/components/UserAutocomplete.tsx");
    expect(adminAutocomplete.includes("profile.full_name")).toBe(true);
    expect(adminAutocomplete.includes("autocomplete__name")).toBe(true);
  });
});

describe("F38 public reservation games_played and profile history", () => {
  it("creates games_played entries for organizer and invited players from a public reservation", async () => {
    loginAsOrganizer();
    const result = await createPublicReservationAction(
      makeInput({
        date: "2099-05-20",
        teamSize: 2,
        inviteeUsernames: ["test_a"],
        gameIds: ["lol", "cs2"],
      })
    );
    expect(result.ok).toBe(true);

    const rows = admin.listProfiles();
    const organizer = rows.find((row) => row.username === "test_org");
    const invited = rows.find((row) => row.username === "test_a");
    const idle = rows.find((row) => row.username === "test_b");
    expect(organizer?.games_played.map((game) => [game.game_id, game.count])).toEqual([
      ["cs2", 1],
      ["lol", 1],
    ]);
    expect(invited?.games_played.map((game) => [game.game_id, game.count])).toEqual([
      ["cs2", 1],
      ["lol", 1],
    ]);
    expect(idle?.games_played).toEqual([]);

    const expected = [
      {
        id: "cs2",
        title: "Counter-Strike 2",
        count: 1,
        lastPlayed: "2099-05-20",
        isActive: true,
      },
      {
        id: "lol",
        title: "League of Legends",
        count: 1,
        lastPlayed: "2099-05-20",
        isActive: true,
      },
    ];
    expect(await getUserPlayedGames("p-test-org")).toEqual(expected);
    expect(await getUserPlayedGames("p-test-a")).toEqual(expected);
    expect(await getUserPlayedGames("p-test-b")).toEqual([]);

    const userArea = await getUserAreaData("p-test-a");
    expect(userArea.playedGames).toEqual(expected);
  });

  it("excludes cancelled reservations, keeps archived games and aggregates count and last date", async () => {
    loginAsOrganizer();
    const first = await createPublicReservationAction(
      makeInput({
        date: "2099-05-21",
        teamSize: 2,
        inviteeUsernames: ["test_a"],
        preferredBoxId: "A1",
        gameIds: ["cs2"],
      })
    );
    expect(first.ok).toBe(true);

    const second = await createPublicReservationAction(
      makeInput({
        date: "2099-05-22",
        startTime: "14:00",
        teamSize: 1,
        preferredBoxId: "B1",
        gameIds: ["cs2", "lol"],
      })
    );
    expect(second.ok).toBe(true);

    const third = await createPublicReservationAction(
      makeInput({
        date: "2099-05-23",
        startTime: "16:00",
        teamSize: 2,
        inviteeUsernames: ["test_b"],
        preferredBoxId: "A3",
        gameIds: ["dota"],
      })
    );
    expect(third.ok).toBe(true);
    if (!third.ok) throw new Error(third.message);

    admin.cancelReservation(third.reservation.id);
    admin.archiveGameRecord("cs2");

    expect(await getUserPlayedGames("p-test-org")).toEqual([
      {
        id: "cs2",
        title: "Counter-Strike 2",
        count: 2,
        lastPlayed: "2099-05-22",
        isActive: false,
      },
      {
        id: "lol",
        title: "League of Legends",
        count: 1,
        lastPlayed: "2099-05-22",
        isActive: true,
      },
    ]);
    expect(await getUserPlayedGames("p-test-a")).toEqual([
      {
        id: "cs2",
        title: "Counter-Strike 2",
        count: 1,
        lastPlayed: "2099-05-21",
        isActive: false,
      },
    ]);
    expect(await getUserPlayedGames("p-test-b")).toEqual([]);

    const profile = admin.listProfiles().find((row) => row.username === "test_org");
    expect(
      profile?.games_played.map((game) => [
        game.game_id,
        game.count,
        game.last_played,
        game.is_active,
      ])
    ).toEqual([
      ["cs2", 2, "2099-05-22", 0],
      ["lol", 1, "2099-05-22", 1],
    ]);
  });

  it("shows the user's own games played section while keeping the favorites carousel", () => {
    const account = readSource("app/cuenta/account-profile.tsx");
    const panel = readSource("app/cuenta/account-panel.tsx");
    const page = readSource("app/page.tsx");
    const css = readSource("app/globals.css");

    expect(account.includes("Juegos jugados")).toBe(true);
    expect(account.includes('aria-labelledby="account-games-played-title"')).toBe(true);
    expect(account.includes("playedGames.map")).toBe(true);
    expect(account.includes("games-played-empty")).toBe(true);
    expect(account.includes("formatPlayedDate")).toBe(true);
    expect(account.includes("Tus juegos favoritos")).toBe(true);
    expect(account.includes("FavoritesCarousel")).toBe(true);

    expect(panel.includes("playedGames={userArea.playedGames}")).toBe(true);
    expect(panel.includes("favorites={userArea.favorites}")).toBe(true);
    expect(page.includes("getUserAreaData(profile.id)")).toBe(true);

    expect(css.includes(".account-games-played")).toBe(true);
    expect(css.includes(".games-played-list")).toBe(true);
    expect(css.includes(".games-played-empty")).toBe(true);
  });
});
