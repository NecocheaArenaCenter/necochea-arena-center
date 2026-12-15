import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { DatabaseClient } from "../lib/db/driver";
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
import { getCalendarData, getUserReservations } from "../lib/db/queries";

type AdminReservation = {
  id: string;
  status: string;
  payment_status: string;
  payment_method: string;
  confirmation_source: string | null;
  proof_reference: string | null;
};
type AdminModule = {
  changeReservationStatus: (id: string, body: Record<string, unknown>) => AdminReservation;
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
const createdIds: string[] = [];

function makeInput(overrides: Partial<PublicReservationInput> = {}): PublicReservationInput {
  return {
    date: "2099-05-10",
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

async function scalar(sql: string, args: Array<string | number> = []): Promise<number> {
  const result = await context.db.execute({ sql, args });
  return Number(result.rows[0]?.n ?? 0);
}

async function clearReservations() {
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
}

async function blockBoxes(
  date: string,
  boxIds: string[],
  startTime: string,
  endTime: string,
  id: string
) {
  await context.db.execute(
    "INSERT INTO box_maintenance (id, date, start_time, end_time) VALUES (?, ?, ?, ?)",
    [id, date, startTime, endTime]
  );
  for (const boxId of boxIds) {
    await context.db.execute(
      "INSERT INTO maintenance_boxes (maintenance_id, box_id) VALUES (?, ?)",
      [id, boxId]
    );
  }
}

function readSource(relative: string) {
  return readFileSync(fileURLToPath(new URL(`../${relative}`, import.meta.url)), "utf8");
}

beforeAll(async () => {
  context = await createTestDatabase();
  dbRef.db = context.db;
  process.env.ADMIN_DB_PATH = context.dbPath;
  const specifier = new URL("../admin/server.mjs", import.meta.url).href;
  admin = (await import(/* @vite-ignore */ specifier)) as AdminModule;

  await context.db.execute(
    `INSERT INTO profiles (id, username, full_name, phone, role, is_demo, created_at)
     VALUES (?, ?, ?, ?, 'user', 1, ?)`,
    ["p-test-demo", "demo_f32", "Demo F32", "+54 9 000 000 0000", "2030-01-01T00:00:00.000Z"]
  );

  const games = [
    { id: "cs2", title: "Counter-Strike 2", position: 0 },
    { id: "lol", title: "League of Legends", position: 1 },
    { id: "dota", title: "Dota 2", position: 2 },
  ];
  for (const game of games) {
    await context.db.execute(
      `INSERT INTO games
         (id, title, tagline, genre, subgenre, average_match_duration, learning_curve,
          official_tournaments, image_path, is_active, is_featured, position)
       VALUES (?, ?, '', 'FPS', '', '30 min', 'Media', 0, '/images/games/placeholder.svg', 1, 0, ?)`,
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
  createdIds.length = 0;
  await clearReservations();
  await context.db.execute("DELETE FROM maintenance_boxes");
  await context.db.execute("DELETE FROM box_maintenance");
  await context.db.execute("UPDATE site_settings SET transfer_alias = ? WHERE id = 1", [
    "alias.nac.test",
  ]);
});

describe("F32 public reservation action", () => {
  it("rejects an anonymous submit as unauthenticated and creates nothing", async () => {
    getCurrentProfileMock.mockResolvedValue(null);
    const result = await createPublicReservationAction(makeInput());

    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("Expected failure.");
    expect(result.code).toBe("unauthenticated");
    expect(result.status).toBe(401);
    expect(result.message.length).toBeGreaterThan(0);
    expect(await scalar("SELECT COUNT(*) AS n FROM reservations")).toBe(0);
    expect(revalidatePathMock).not.toHaveBeenCalled();
  });

  it("creates a pending_payment transfer/public/online reservation with players, boxes, games and slots", async () => {
    loginAsOrganizer();
    const result = await createPublicReservationAction(
      makeInput({
        date: "2099-05-10",
        startTime: "12:00",
        durationHours: 2,
        teamSize: 3,
        inviteeUsernames: ["test_b", "TEST_A"],
        preferredBoxId: "B4",
        gameIds: ["lol", "cs2"],
      })
    );

    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.message);
    const reservation = result.reservation;
    createdIds.push(reservation.id);

    expect(reservation).toMatchObject({
      date: "2099-05-10",
      startTime: "12:00",
      endTime: "14:00",
      durationHours: 2,
      status: "pending_payment",
      totalPriceArs: 28000,
      boxIds: ["B3", "B4", "B5"],
      transferAlias: "alias.nac.test",
      players: ["test_org", "test_b", "test_a"],
      games: [
        { id: "lol", title: "League of Legends", position: 0 },
        { id: "cs2", title: "Counter-Strike 2", position: 1 },
      ],
      warning: null,
    });
    expect(result.warning).toBeNull();

    const row = await context.db.execute(
      `SELECT status, payment_method, payment_status, visibility, source,
              hourly_price_ars, total_price_ars, end_time, duration_hours
         FROM reservations WHERE id = ?`,
      [reservation.id]
    );
    expect(row.rows[0]).toMatchObject({
      status: "pending_payment",
      payment_method: "transfer",
      payment_status: "pending",
      visibility: "public",
      source: "online",
      hourly_price_ars: 14000,
      total_price_ars: 28000,
      end_time: "14:00",
      duration_hours: 2,
    });

    const players = await context.db.execute(
      "SELECT profile_id, position FROM reservation_players WHERE reservation_id = ? ORDER BY position",
      [reservation.id]
    );
    expect(players.rows.map((r) => [r.profile_id, r.position])).toEqual([
      ["p-test-org", 0],
      ["p-test-b", 1],
      ["p-test-a", 2],
    ]);

    const boxes = await context.db.execute(
      "SELECT box_id, position FROM reservation_boxes WHERE reservation_id = ? ORDER BY position",
      [reservation.id]
    );
    expect(boxes.rows.map((r) => r.box_id)).toEqual(["B3", "B4", "B5"]);

    const games = await context.db.execute(
      "SELECT game_id, position FROM reservation_games WHERE reservation_id = ? ORDER BY position",
      [reservation.id]
    );
    expect(games.rows.map((r) => [r.game_id, r.position])).toEqual([
      ["lol", 0],
      ["cs2", 1],
    ]);

    const slots = await context.db.execute(
      "SELECT box_id, slot_start FROM reservation_slots WHERE reservation_id = ? ORDER BY box_id, slot_start",
      [reservation.id]
    );
    expect(slots.rows.map((r) => `${r.box_id}@${r.slot_start}`)).toEqual([
      "B3@12:00",
      "B3@13:00",
      "B4@12:00",
      "B4@13:00",
      "B5@12:00",
      "B5@13:00",
    ]);
    expect(revalidatePathMock).toHaveBeenCalledWith("/");
  });

  it("returns the non-contiguous box warning from the server allocation", async () => {
    const date = "2099-05-11";
    await blockBoxes(
      date,
      ["A2", "A4", "A6", "B2", "B4", "B6"],
      "12:00",
      "13:00",
      "m-f32-frag"
    );
    loginAsOrganizer();
    const result = await createPublicReservationAction(
      makeInput({
        date,
        teamSize: 3,
        inviteeUsernames: ["test_a", "test_b"],
        preferredBoxId: "A1",
      })
    );
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.message);
    expect(result.reservation.boxIds).toEqual(["A1", "A3", "A5"]);
    expect(result.warning).toContain("contiguas");
    expect(result.reservation.warning).toBe(result.warning);
    expect(result.reservation.totalPriceArs).toBe(14000);
  });

  it("blocks creation with a clear 422 message when transfer_alias is empty", async () => {
    await context.db.execute("UPDATE site_settings SET transfer_alias = '' WHERE id = 1");
    loginAsOrganizer();
    const result = await createPublicReservationAction(
      makeInput({ teamSize: 2, inviteeUsernames: ["test_a"] })
    );

    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("Expected failure.");
    expect(result.code).toBe("payment_method_unavailable");
    expect(result.status).toBe(422);
    expect(result.message).toContain("alias");
    expect(result.message).not.toContain("alias a configurar");
    expect(await scalar("SELECT COUNT(*) AS n FROM reservations")).toBe(0);
    expect(await scalar("SELECT COUNT(*) AS n FROM reservation_slots")).toBe(0);
    expect(revalidatePathMock).not.toHaveBeenCalled();
  });

  it("maps a slot conflict to 409 and never creates a duplicate", async () => {
    const date = "2099-05-13";
    const others = ["A2", "A3", "A4", "A5", "A6", "B1", "B2", "B3", "B4", "B5", "B6"];
    await blockBoxes(date, others, "12:00", "13:00", "m-f32-race");
    loginAsOrganizer();
    const input = makeInput({ date, preferredBoxId: "A1" });
    const results = await Promise.all([
      createPublicReservationAction(input),
      createPublicReservationAction(input),
    ]);

    const okResults = results.filter((result) => result.ok);
    const failed = results.filter((result) => !result.ok);
    expect(okResults).toHaveLength(1);
    expect(failed).toHaveLength(1);
    const failure = failed[0];
    if (failure.ok) throw new Error("Expected failure.");
    expect(failure.status).toBe(409);
    expect(failure.code).toBe("slot_conflict");
    expect(failure.message.length).toBeGreaterThan(0);
    expect(await scalar("SELECT COUNT(*) AS n FROM reservations")).toBe(1);
    expect(await scalar("SELECT COUNT(*) AS n FROM reservation_slots")).toBe(1);
  });

  it("rejects unknown, demo, duplicate and organizer invitees with validation errors", async () => {
    loginAsOrganizer();
    const cases: Array<{ usernames: string[]; expected: string }> = [
      { usernames: ["fantasma"], expected: "no tiene una cuenta NAC registrada" },
      { usernames: ["demo_f32"], expected: "no es una cuenta NAC real" },
      { usernames: ["test_a", "TEST_A"], expected: "repetido" },
      { usernames: ["test_org"], expected: "organizador" },
    ];
    for (const item of cases) {
      const result = await createPublicReservationAction(
        makeInput({ teamSize: item.usernames.length + 1, inviteeUsernames: item.usernames })
      );
      expect(result.ok).toBe(false);
      if (result.ok) throw new Error("Expected failure.");
      expect(result.code).toBe("validation_error");
      expect(result.status).toBe(422);
      expect(result.message).toContain(item.expected);
    }
    expect(await scalar("SELECT COUNT(*) AS n FROM reservations")).toBe(0);
  });

  it("validates team size, inputs and unknown games before creating anything", async () => {
    loginAsOrganizer();
    const invalidInputs: Array<{ input: Partial<PublicReservationInput>; expected: string }> = [
      { input: { teamSize: 3, inviteeUsernames: ["test_a"] }, expected: "no coincide" },
      { input: { teamSize: 7 }, expected: "entre 1 y 6" },
      { input: { teamSize: 2, inviteeUsernames: ["  "] }, expected: "Complet" },
      { input: { date: "2099-13-40" }, expected: "fecha" },
      { input: { startTime: "25:00" }, expected: "hora" },
      { input: { durationHours: 0 }, expected: "duración" },
      { input: { preferredBoxId: "Z9" }, expected: "PC" },
      { input: { preferredBoxId: "A99" }, expected: "no existe" },
      { input: { gameIds: ["does-not-exist"] }, expected: "no existe" },
    ];
    for (const item of invalidInputs) {
      const result = await createPublicReservationAction(makeInput(item.input));
      expect(result.ok).toBe(false);
      if (result.ok) throw new Error("Expected failure.");
      expect(result.status).toBe(422);
      expect(result.message).toContain(item.expected);
    }
    expect(await scalar("SELECT COUNT(*) AS n FROM reservations")).toBe(0);
    expect(revalidatePathMock).not.toHaveBeenCalled();
  });

  it("maps insufficient boxes to 409 without creating a partial hold", async () => {
    const date = "2099-05-14";
    const others = ["A2", "A3", "A4", "A5", "A6", "B1", "B2", "B3", "B4", "B5", "B6"];
    await blockBoxes(date, others, "12:00", "13:00", "m-f32-full");
    loginAsOrganizer();
    const result = await createPublicReservationAction(
      makeInput({ date, teamSize: 2, inviteeUsernames: ["test_a"], preferredBoxId: "A1" })
    );
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("Expected failure.");
    expect(result.code).toBe("insufficient_boxes");
    expect(result.status).toBe(409);
    expect(await scalar("SELECT COUNT(*) AS n FROM reservations")).toBe(0);
    expect(await scalar("SELECT COUNT(*) AS n FROM reservation_slots")).toBe(0);
  });

  it("shows the pending reservation in the user area and lets admin approve the transfer", async () => {
    loginAsOrganizer();
    const result = await createPublicReservationAction(
      makeInput({
        date: "2099-05-15",
        startTime: "18:00",
        teamSize: 2,
        inviteeUsernames: ["test_a"],
        preferredBoxId: "A1",
        gameIds: ["cs2"],
      })
    );
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.message);
    const id = result.reservation.id;

    const organizerReservations = await getUserReservations("p-test-org");
    const pending = organizerReservations.find((entry) => entry.id === id);
    expect(pending).toMatchObject({
      id,
      status: "pending_payment",
      paymentStatus: "pending",
      paymentMethod: "transfer",
      totalPriceArs: 9000,
      viewerRole: "organizer",
    });
    expect(pending?.boxes.map((box) => box.id)).toEqual(["A1", "A2"]);
    expect(pending?.players.map((player) => player.username)).toEqual(["test_org", "test_a"]);

    const inviteeReservations = await getUserReservations("p-test-a");
    expect(inviteeReservations.some((entry) => entry.id === id)).toBe(true);

    const approved = admin.changeReservationStatus(id, {
      status: "reserved",
      proof_reference: "comprobante-f32",
    });
    expect(approved.status).toBe("reserved");
    expect(approved.payment_status).toBe("approved");
    expect(approved.payment_method).toBe("transfer");
    expect(approved.confirmation_source).toBe("admin_manual");
    expect(approved.proof_reference).toBe("comprobante-f32");

    const row = await context.db.execute(
      "SELECT status, payment_status FROM reservations WHERE id = ?",
      [id]
    );
    expect(row.rows[0]).toMatchObject({ status: "reserved", payment_status: "approved" });
    expect(
      await scalar(
        "SELECT COUNT(*) AS n FROM reservation_events WHERE reservation_id = ? AND type = 'reservation.payment_approved'",
        [id]
      )
    ).toBe(1);

    const afterApproval = (await getUserReservations("p-test-org")).find((entry) => entry.id === id);
    expect(afterApproval?.status).toBe("reserved");
    expect(afterApproval?.paymentStatus).toBe("approved");
  });
});

describe("F32 public booking UI and queries", () => {
  it("offers only real profiles in the invite autocomplete", async () => {
    const viewerData = await getCalendarData("2099-05-16", false, { id: "p-test-org" });
    const usernames = viewerData.inviteOptions.map((profile) => profile.username);
    expect(usernames).toContain("test_a");
    expect(usernames).toContain("test_b");
    expect(usernames).toContain("test_org");
    expect(usernames).not.toContain("demo_f32");
    expect(viewerData.inviteOptions.every((profile) => profile.isDemo === false)).toBe(true);

    const anonymousData = await getCalendarData("2099-05-16", false, null);
    expect(anonymousData.inviteOptions).toEqual([]);
  });

  it("removes the demo booking flow and wires the real action, login prompt and transfer panel", () => {
    const calendar = readSource("app/booking-calendar.tsx");
    for (const removed of [
      "draftReservations",
      "demo-reservation-",
      "modo demo",
      "reserva de prueba",
      "Esto es una demostración",
      "Invitado (demo)",
      "booking-demo-notice",
      "booking-form__demo-note",
    ]) {
      expect(calendar.includes(removed)).toBe(false);
    }
    for (const expected of [
      "createPublicReservationAction",
      "ReservationSuccessPanel",
      "booking-transfer-notice",
      "La reserva queda pendiente hasta que confirmemos la transferencia.",
      'href="/login"',
      "router.refresh()",
      "preferredBoxId",
      "gameIds",
      "inviteeUsernames",
    ]) {
      expect(calendar.includes(expected)).toBe(true);
    }

    const panel = readSource("app/reservation-success-panel.tsx");
    for (const expected of [
      "Pendiente de pago",
      "PCs asignadas",
      "Jugadores",
      "Juegos",
      "Total",
      "Alias de transferencia",
      "transferAlias",
      "comprobante por WhatsApp",
      "/?cuenta=reservas",
      "boxIds",
      "players",
      "games",
    ]) {
      expect(panel.includes(expected)).toBe(true);
    }

    const page = readSource("app/page.tsx");
    expect(page.includes("reserva de prueba")).toBe(false);
    const accountReservations = readSource("app/cuenta/account-reservations.tsx");
    expect(accountReservations.includes("demostración")).toBe(false);
  });
});
