import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, type TestDatabase } from "./helpers/test-db";
import { setPlayerAttendance } from "../lib/reservations/attendance";

type Settings = {
  date: string;
  start_time: string;
  duration_hours: number;
  organizer_username: string;
  team_size: number;
  payment_approved: boolean;
  team_players: Array<Record<string, unknown>>;
  box_ids?: string[];
};

type ReservationResult = {
  id: string;
  status: string;
  payment_status: string;
  total_price_ars: number;
  players: string[];
  boxes: string[];
};

type ClosureDay = {
  date: string;
  revenue: number;
  reservations: number;
  pending: number;
  cancelled: number;
};

type ClosuresPayload = {
  revenue: number;
  reservations: number;
  pending: number;
  cancelled: number;
  byDay: ClosureDay[];
};

type AdminModule = {
  createReservationRecord: (body: Settings) => ReservationResult;
  cancelReservation: (id: string, body?: Record<string, unknown>) => ReservationResult;
  closures: (args: { from: string; to: string; month?: string | null }) => ClosuresPayload;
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

function reservationBody(overrides: Partial<Settings> = {}): Settings {
  return {
    date: "2032-01-10",
    start_time: "12:00",
    duration_hours: 1,
    organizer_username: "test_org",
    team_size: 2,
    payment_approved: true,
    team_players: [{ kind: "registered", username: "test_a" }],
    ...overrides,
  };
}

async function attendanceRow(reservationId: string, profileId: string) {
  const result = await context.db.execute({
    sql: `SELECT attendance_status, attendance_responded_at
            FROM reservation_players
           WHERE reservation_id = ? AND profile_id = ?`,
    args: [reservationId, profileId],
  });
  return result.rows[0];
}

async function slotCount(reservationId: string): Promise<number> {
  const result = await context.db.execute({
    sql: "SELECT COUNT(*) AS total FROM reservation_slots WHERE reservation_id = ?",
    args: [reservationId],
  });
  return Number(result.rows[0]?.total ?? 0);
}

async function eventRows(reservationId: string) {
  const result = await context.db.execute({
    sql: `SELECT id, type, actor_profile_id, actor_role, message, created_at, read_at
            FROM reservation_events
           WHERE reservation_id = ?`,
    args: [reservationId],
  });
  return result.rows;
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

describe("F9 attendance toggle", () => {
  it("confirms, returns to pending and confirms again for a registered invitee", async () => {
    const created = admin.createReservationRecord(
      reservationBody({ date: "2032-01-11", team_size: 2 })
    );

    const confirmed = await setPlayerAttendance(context.db, {
      reservationId: created.id,
      profileId: "p-test-a",
      state: "confirmed",
    });
    expect(confirmed).toEqual({ status: "updated", state: "confirmed" });

    let row = await attendanceRow(created.id, "p-test-a");
    expect(row?.attendance_status).toBe("confirmed");
    expect(typeof row?.attendance_responded_at).toBe("string");

    const pending = await setPlayerAttendance(context.db, {
      reservationId: created.id,
      profileId: "p-test-a",
      state: "pending",
    });
    expect(pending).toEqual({ status: "updated", state: "pending" });

    row = await attendanceRow(created.id, "p-test-a");
    expect(row?.attendance_status).toBe("pending");
    expect(row?.attendance_responded_at ?? null).toBeNull();

    const again = await setPlayerAttendance(context.db, {
      reservationId: created.id,
      profileId: "p-test-a",
      state: "confirmed",
    });
    expect(again).toEqual({ status: "updated", state: "confirmed" });
    row = await attendanceRow(created.id, "p-test-a");
    expect(row?.attendance_status).toBe("confirmed");
  });

  it("does not let the organizer or a non-participant change attendance", async () => {
    const created = admin.createReservationRecord(
      reservationBody({ date: "2032-01-12", team_size: 2 })
    );

    const organizer = await setPlayerAttendance(context.db, {
      reservationId: created.id,
      profileId: "p-test-org",
      state: "confirmed",
    });
    expect(organizer).toEqual({ status: "organizer" });

    const organizerRow = await attendanceRow(created.id, "p-test-org");
    expect(organizerRow?.attendance_status).toBe("pending");

    const stranger = await setPlayerAttendance(context.db, {
      reservationId: created.id,
      profileId: "p-test-b",
      state: "confirmed",
    });
    expect(stranger).toEqual({ status: "not_participant" });
  });
});

describe("F9 admin soft cancel", () => {
  it("keeps the reservation, releases the slots and lets another booking take the PC", async () => {
    const date = "2032-02-10";
    const first = admin.createReservationRecord(
      reservationBody({ date, box_ids: ["A1", "A2"] })
    );
    expect(await slotCount(first.id)).toBe(2);

    const conflict = caught(() =>
      admin.createReservationRecord(reservationBody({ date, box_ids: ["A1", "A2"] }))
    );
    expect(statusOf(conflict)).toBe(409);

    const cancelled = admin.cancelReservation(first.id, { reason: "Cliente canceló" });
    expect(cancelled.id).toBe(first.id);
    expect(cancelled.status).toBe("cancelled");

    const kept = await context.db.execute({
      sql: "SELECT status FROM reservations WHERE id = ?",
      args: [first.id],
    });
    expect(kept.rows[0]?.status).toBe("cancelled");
    expect(await slotCount(first.id)).toBe(0);

    const events = await eventRows(first.id);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      type: "reservation.cancelled",
      actor_profile_id: "admin-local",
      actor_role: "admin",
      message: "Cliente canceló",
      read_at: null,
    });
    expect(typeof events[0]?.created_at).toBe("string");

    // The released PCs are immediately available to a new reservation.
    const second = admin.createReservationRecord(
      reservationBody({ date, box_ids: ["A1", "A2"] })
    );
    expect(second.boxes).toEqual(["A1", "A2"]);
  });

  it("is idempotent: a second cancel writes no extra event", async () => {
    const created = admin.createReservationRecord(
      reservationBody({ date: "2032-02-11", box_ids: ["A3", "A4"] })
    );

    const first = admin.cancelReservation(created.id);
    const second = admin.cancelReservation(created.id);
    expect(first.status).toBe("cancelled");
    expect(second.status).toBe("cancelled");
    expect(await eventRows(created.id)).toHaveLength(1);
  });

  it("excludes the cancelled reservation from Cierres", async () => {
    const date = "2032-02-12";
    const created = admin.createReservationRecord(
      reservationBody({ date, box_ids: ["B1", "B2"] })
    );
    expect(created.total_price_ars).toBe(9000);

    const before = admin.closures({ from: date, to: date, month: null });
    expect(before.revenue).toBe(9000);
    expect(before.reservations).toBe(1);
    expect(before.cancelled).toBe(0);

    admin.cancelReservation(created.id, { reason: "No vino" });

    const after = admin.closures({ from: date, to: date, month: null });
    expect(after.revenue).toBe(0);
    expect(after.reservations).toBe(0);
    expect(after.cancelled).toBe(1);
    expect(after.byDay[0]).toMatchObject({
      date,
      revenue: 0,
      reservations: 0,
      cancelled: 1,
    });
  });

  it("rejects cancelling a completed reservation", async () => {
    const created = admin.createReservationRecord(
      reservationBody({ date: "2032-02-13", box_ids: ["B3", "B4"] })
    );
    // completeReservation is not exported; flip the row directly through the DB.
    await context.db.execute({
      sql: "UPDATE reservations SET status = 'completed' WHERE id = ?",
      args: [created.id],
    });

    const error = caught(() => admin.cancelReservation(created.id));
    expect(statusOf(error)).toBe(422);
    expect(await eventRows(created.id)).toHaveLength(0);
  });
});
