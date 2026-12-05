import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, type TestDatabase } from "./helpers/test-db";

type AdminModule = {
  createReservationRecord: (body: Record<string, unknown>) => {
    id: string;
    hourly_price_ars: number;
    total_price_ars: number;
    players: string[];
    boxes: string[];
  };
  closeAdminDb: () => void;
};

let context: TestDatabase;
let admin: AdminModule;

function statusOf(error: unknown): number | undefined {
  if (typeof error !== "object" || error === null || !("status" in error)) return undefined;
  const status = (error as { status?: unknown }).status;
  return typeof status === "number" ? status : undefined;
}

function baseBody(overrides: Record<string, unknown> = {}) {
  return {
    date: "2030-01-10",
    start_time: "12:00",
    duration_hours: 1,
    organizer_username: "test_org",
    team_size: 5,
    payment_approved: true,
    team_players: [
      { kind: "registered", username: "test_a" },
      { kind: "guest", name: "Invitado Uno" },
      { kind: "guest", name: "Invitado Dos", phone: "+54 9 000 000 0009" },
      { kind: "guest", name: "Invitado Tres" },
    ],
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

describe("F5 admin guest players", () => {
  it("creates a team of 5 with 2 registered players and 3 guests, pricing by total count", async () => {
    const created = admin.createReservationRecord(baseBody());
    expect(created.total_price_ars).toBe(20000);
    expect(created.hourly_price_ars).toBe(20000);
    expect(created.boxes).toHaveLength(5);
    expect(created.players).toHaveLength(5);
    expect(created.players).toContain("Invitado Uno");

    const rows = await context.db.execute(
      `SELECT profile_id, guest_name, guest_phone, position
         FROM reservation_players
        WHERE reservation_id = ?
        ORDER BY position`,
      [created.id]
    );
    expect(rows.rows).toHaveLength(5);

    const guestRows = rows.rows.filter((row) => row.profile_id === null);
    const registeredRows = rows.rows.filter((row) => row.profile_id !== null);
    expect(guestRows).toHaveLength(3);
    expect(registeredRows).toHaveLength(2);
    expect(guestRows.map((row) => row.guest_name)).toEqual([
      "Invitado Uno",
      "Invitado Dos",
      "Invitado Tres",
    ]);
    expect(guestRows.map((row) => row.position)).toEqual([2, 3, 4]);
    const withPhone = guestRows.find((row) => row.guest_name === "Invitado Dos");
    expect(withPhone?.guest_phone).toBe("+54 9 000 000 0009");
  });

  it("rejects duplicate registered players", () => {
    let error: unknown;
    try {
      admin.createReservationRecord(
        baseBody({
          team_players: [
            { kind: "registered", username: "test_a" },
            { kind: "registered", username: "test_a" },
            { kind: "guest", name: "Uno" },
            { kind: "guest", name: "Dos" },
          ],
        })
      );
    } catch (caught) {
      error = caught;
    }
    expect(statusOf(error)).toBe(400);
  });

  it("rejects an empty guest name", () => {
    let error: unknown;
    try {
      admin.createReservationRecord(
        baseBody({
          team_players: [
            { kind: "registered", username: "test_a" },
            { kind: "guest", name: "   " },
            { kind: "guest", name: "Dos" },
            { kind: "guest", name: "Tres" },
          ],
        })
      );
    } catch (caught) {
      error = caught;
    }
    expect(statusOf(error)).toBe(400);
  });

  it("rejects a player count that does not match team_size", () => {
    let error: unknown;
    try {
      admin.createReservationRecord(
        baseBody({ team_players: [{ kind: "registered", username: "test_a" }] })
      );
    } catch (caught) {
      error = caught;
    }
    expect(statusOf(error)).toBe(422);
  });

  it("rejects the organizer repeated as a registered player", () => {
    let error: unknown;
    try {
      admin.createReservationRecord(
        baseBody({
          team_players: [
            { kind: "registered", username: "test_org" },
            { kind: "guest", name: "Uno" },
            { kind: "guest", name: "Dos" },
            { kind: "guest", name: "Tres" },
          ],
        })
      );
    } catch (caught) {
      error = caught;
    }
    expect(statusOf(error)).toBe(422);
  });
});