import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, type TestDatabase } from "./helpers/test-db";
import {
  getOrganizerPlayerLeftNotices,
  leaveReservation,
  reservationHasStarted,
} from "../lib/reservations/leave";

type RosterEntry = {
  position: number;
  profile_id: string | null;
  name: string | null;
  guest_name: string | null;
  attendance_status: string | null;
};

type ReservationResult = {
  id: string;
  status: string;
  total_price_ars: number;
  hourly_price_ars: number;
  players: string[];
  boxes: string[];
  roster: RosterEntry[];
};

type AdminModule = {
  createReservationRecord: (body: Record<string, unknown>) => ReservationResult;
  addReservationPlayer: (id: string, body: Record<string, unknown>) => ReservationResult;
  cancelReservation: (id: string, body?: Record<string, unknown>) => ReservationResult;
  closeAdminDb: () => void;
};

let context: TestDatabase;
let admin: AdminModule;

const BEFORE_START = new Date("2032-06-01T12:00:00.000Z");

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

function body(overrides: Record<string, unknown> = {}) {
  return {
    date: "2033-01-10",
    start_time: "12:00",
    duration_hours: 1,
    organizer_username: "test_org",
    team_size: 3,
    payment_approved: true,
    team_players: [
      { kind: "registered", username: "test_a" },
      { kind: "guest", name: "Invitado F11" },
    ],
    box_ids: ["A1", "A2", "A3"],
    ...overrides,
  };
}

async function count(sql: string, args: Array<string | number> = []): Promise<number> {
  const result = await context.db.execute({ sql, args });
  return Number(result.rows[0]?.total ?? 0);
}

async function eventRows(reservationId: string) {
  const result = await context.db.execute({
    sql: `SELECT type, actor_profile_id, actor_role, message, read_at
            FROM reservation_events
           WHERE reservation_id = ?
           ORDER BY created_at`,
    args: [reservationId],
  });
  return result.rows;
}

async function playerPositions(reservationId: string): Promise<number[]> {
  const result = await context.db.execute({
    sql: "SELECT position FROM reservation_players WHERE reservation_id = ? ORDER BY position",
    args: [reservationId],
  });
  return result.rows.map((row) => Number(row.position));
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

describe("F11 leave team", () => {
  it("removes the roster row, keeps the PC/slot claim and records the nick notice", async () => {
    const created = admin.createReservationRecord(body());
    expect(
      await count("SELECT COUNT(*) AS total FROM reservation_slots WHERE reservation_id = ?", [
        created.id,
      ])
    ).toBe(3);

    const result = await leaveReservation(context.db, {
      reservationId: created.id,
      profileId: "p-test-a",
      now: BEFORE_START,
    });
    expect(result.status).toBe("left");

    expect(
      await count(
        "SELECT COUNT(*) AS total FROM reservation_players WHERE reservation_id = ? AND profile_id = ?",
        [created.id, "p-test-a"]
      )
    ).toBe(0);
    expect(
      await count("SELECT COUNT(*) AS total FROM reservation_players WHERE reservation_id = ?", [
        created.id,
      ])
    ).toBe(2);
    const guest = await context.db.execute({
      sql: "SELECT guest_name FROM reservation_players WHERE reservation_id = ? AND position = 2",
      args: [created.id],
    });
    expect(guest.rows[0]?.guest_name).toBe("Invitado F11");

    expect(
      await count("SELECT COUNT(*) AS total FROM reservation_boxes WHERE reservation_id = ?", [
        created.id,
      ])
    ).toBe(3);
    expect(
      await count("SELECT COUNT(*) AS total FROM reservation_slots WHERE reservation_id = ?", [
        created.id,
      ])
    ).toBe(3);

    const events = await eventRows(created.id);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      type: "reservation.player_left",
      actor_profile_id: "p-test-a",
      actor_role: "player",
      read_at: null,
    });
    expect(String(events[0]?.message)).toContain("test_a");
    expect(String(events[0]?.message)).toContain("no quiere formar parte del team");

    const notices = await getOrganizerPlayerLeftNotices(context.db, "p-test-org");
    const notice = notices.find((entry) => entry.reservationId === created.id);
    expect(notice).toBeTruthy();
    expect(notice?.message).toContain("test_a");

    const again = await leaveReservation(context.db, {
      reservationId: created.id,
      profileId: "p-test-a",
      now: BEFORE_START,
    });
    expect(again.status).toBe("not_participant");
    expect(await eventRows(created.id)).toHaveLength(1);
  });

  it("rejects the organizer, non-participants, a started reservation and an inactive one", async () => {
    const created = admin.createReservationRecord(body({ date: "2033-01-11" }));

    const organizer = await leaveReservation(context.db, {
      reservationId: created.id,
      profileId: "p-test-org",
      now: BEFORE_START,
    });
    expect(organizer.status).toBe("organizer");

    const stranger = await leaveReservation(context.db, {
      reservationId: created.id,
      profileId: "p-test-b",
      now: BEFORE_START,
    });
    expect(stranger.status).toBe("not_participant");

    const started = await leaveReservation(context.db, {
      reservationId: created.id,
      profileId: "p-test-a",
      now: new Date("2033-01-11T16:00:00.000Z"),
    });
    expect(started.status).toBe("started");
    expect(await playerPositions(created.id)).toEqual([0, 1, 2]);

    expect(reservationHasStarted("2033-01-11", "12:00", BEFORE_START)).toBe(false);
    expect(
      reservationHasStarted("2033-01-11", "12:00", new Date("2033-01-11T15:00:00.000Z"))
    ).toBe(true);

    const inactive = admin.createReservationRecord(body({ date: "2033-01-12" }));
    admin.cancelReservation(inactive.id);
    const cancelled = await leaveReservation(context.db, {
      reservationId: inactive.id,
      profileId: "p-test-a",
      now: BEFORE_START,
    });
    expect(cancelled.status).toBe("inactive");
  });
});

describe("F11 admin replacement", () => {
  it("fills the empty position without changing the price and resolves the notice", async () => {
    const created = admin.createReservationRecord(body({ date: "2033-02-10" }));
    const priceBefore = created.total_price_ars;

    await leaveReservation(context.db, {
      reservationId: created.id,
      profileId: "p-test-a",
      now: BEFORE_START,
    });
    expect(await playerPositions(created.id)).toEqual([0, 2]);

    const updated = admin.addReservationPlayer(created.id, {
      position: 1,
      kind: "registered",
      username: "test_a",
    });
    expect(
      await count("SELECT COUNT(*) AS total FROM reservation_players WHERE reservation_id = ?", [
        created.id,
      ])
    ).toBe(3);
    expect(await playerPositions(created.id)).toEqual([0, 1, 2]);
    const slot = updated.roster.find((entry) => entry.position === 1);
    expect(slot?.profile_id).toBe("p-test-a");
    expect(slot?.attendance_status).toBe("pending");
    expect(updated.total_price_ars).toBe(priceBefore);
    expect(updated.hourly_price_ars).toBe(created.hourly_price_ars);

    const notices = await getOrganizerPlayerLeftNotices(context.db, "p-test-org");
    expect(notices.some((entry) => entry.reservationId === created.id)).toBe(false);

    const leftEvent = (await eventRows(created.id)).find(
      (event) => event.type === "reservation.player_left"
    );
    expect(leftEvent?.read_at).toEqual(expect.any(String));
    const addedEvent = (await eventRows(created.id)).find(
      (event) => event.type === "reservation.player_added"
    );
    expect(addedEvent).toBeTruthy();
  });

  it("adds a guest replacement in an empty position and validates the slot", async () => {
    const created = admin.createReservationRecord(body({ date: "2033-02-11" }));
    await leaveReservation(context.db, {
      reservationId: created.id,
      profileId: "p-test-a",
      now: BEFORE_START,
    });

    const updated = admin.addReservationPlayer(created.id, {
      position: 1,
      kind: "guest",
      guest_name: "Reemplazo F11",
      guest_phone: "+54 9 000 000 0011",
    });
    const slot = updated.roster.find((entry) => entry.position === 1);
    expect(slot?.profile_id).toBeNull();
    expect(slot?.guest_name).toBe("Reemplazo F11");
    expect(updated.total_price_ars).toBe(created.total_price_ars);

    const occupied = caught(() =>
      admin.addReservationPlayer(created.id, {
        position: 1,
        kind: "guest",
        guest_name: "Otro",
      })
    );
    expect(statusOf(occupied)).toBe(409);

    const notASlot = caught(() =>
      admin.addReservationPlayer(created.id, {
        position: 5,
        kind: "guest",
        guest_name: "Fuera",
      })
    );
    expect(statusOf(notASlot)).toBe(422);
  });
});
