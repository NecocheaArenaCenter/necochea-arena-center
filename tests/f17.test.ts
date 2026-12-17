import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, type TestDatabase } from "./helpers/test-db";

type ReservationResult = {
  id: string;
  status: string;
  payment_status: string;
  confirmed_at: string | null;
  confirmed_by: string | null;
  confirmation_source: string | null;
  updated_at: string;
  players: string[];
  boxes: string[];
};

type BoxDayDetail = {
  date: string;
  box: { id: string; side: "A" | "B"; number: number };
  state: string;
  free: boolean;
  reservations: ReservationResult[];
  maintenance: Array<{ start_time: string; end_time: string }>;
};

type AdminModule = {
  createReservationRecord: (body: Record<string, unknown>) => ReservationResult;
  changeReservationStatus: (id: string, body: Record<string, unknown>) => ReservationResult;
  boxDayDetail: (boxId: string, date: string) => BoxDayDetail;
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

function reservationBody(overrides: Record<string, unknown> = {}) {
  return {
    date: "2034-03-10",
    start_time: "12:00",
    duration_hours: 1,
    organizer_username: "test_org",
    team_size: 1,
    team_players: [],
    payment_approved: true,
    ...overrides,
  };
}

async function count(sql: string, args: Array<string | number> = []): Promise<number> {
  const result = await context.db.execute({ sql, args });
  return Number(result.rows[0]?.total ?? 0);
}

async function eventRows(reservationId: string): Promise<Array<Record<string, unknown>>> {
  const result = await context.db.execute({
    sql: `SELECT type, actor_profile_id, actor_role, message, read_at
            FROM reservation_events
           WHERE reservation_id = ?
           ORDER BY created_at`,
    args: [reservationId],
  });
  return result.rows as Array<Record<string, unknown>>;
}

async function eventTypes(reservationId: string): Promise<string[]> {
  return (await eventRows(reservationId)).map((row) => String(row.type));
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

describe("F17 pricing anchor wiring", () => {
  const pageSource = readFileSync(new URL("../app/page.tsx", import.meta.url), "utf8");
  const pricingCardsSource = readFileSync(
    new URL("../app/pricing-cards.tsx", import.meta.url),
    "utf8"
  );
  const calendarSource = readFileSync(
    new URL("../app/booking-calendar.tsx", import.meta.url),
    "utf8"
  );
  const cssSource = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");

  it("updates the pricing selection in place and scrolls to the calendar anchor", () => {
    expect(pageSource).toContain("<PricingCards");
    expect(pricingCardsSource).toContain("buildTeamSelectionUrl");
    expect(pricingCardsSource).toContain("#calendario");
    expect(pricingCardsSource).toContain("replaceState");
    expect(pricingCardsSource).not.toContain("?team=");
    expect(pageSource).not.toContain("?team=${price.playerCount}#calendario");
    expect(pageSource).not.toContain("?team=${price.playerCount}#reservas");
  });

  it("adds the anchor on the calendar wrapper with header scroll margin", () => {
    expect(calendarSource).toContain('id="calendario"');
    expect(cssSource).toMatch(/#calendario\s*\{[^}]*scroll-margin-top:\s*86px/);
    expect(cssSource).toMatch(/#calendario\s*\{[^}]*scroll-margin-top:\s*112px/);
  });

  it("keeps the nav Reservas target working", () => {
    expect(pageSource).toContain('href="#reservas"');
  });
});

describe("F17 box day detail", () => {
  it("lists the PC reservations for the day with organizer, guests, status and payment", () => {
    const created = admin.createReservationRecord(
      reservationBody({
        date: "2034-04-10",
        team_size: 2,
        team_players: [{ kind: "guest", name: "Invitado F17" }],
        box_ids: ["A3", "A4"],
        payment_approved: false,
      })
    );

    const detail = admin.boxDayDetail("A3", "2034-04-10");
    expect(detail.date).toBe("2034-04-10");
    expect(detail.box).toMatchObject({ id: "A3", side: "A", number: 3 });
    expect(detail.state).toBe("occupied");
    expect(detail.free).toBe(false);
    expect(detail.reservations).toHaveLength(1);
    expect(detail.reservations[0]).toMatchObject({
      id: created.id,
      status: "pending_payment",
      payment_status: "pending",
    });
    expect(detail.reservations[0].players).toContain("test_org");
    expect(detail.reservations[0].players).toContain("Invitado F17");
    expect(detail.reservations[0].boxes).toContain("A3");
  });

  it("reports a free PC as libre all day and rejects an unknown PC", () => {
    const detail = admin.boxDayDetail("B6", "2034-04-11");
    expect(detail.free).toBe(true);
    expect(detail.state).toBe("free");
    expect(detail.reservations).toEqual([]);

    const error = caught(() => admin.boxDayDetail("Z9", "2034-04-11"));
    expect(statusOf(error)).toBe(404);
  });
});

describe("F17 inline reservation status", () => {
  it("approves payment when pending_payment moves to reserved", async () => {
    const created = admin.createReservationRecord(
      reservationBody({ date: "2034-05-10", box_ids: ["B1"], payment_approved: false })
    );
    expect(created.status).toBe("pending_payment");
    expect(created.payment_status).toBe("pending");
    await context.db.execute({
      sql: "UPDATE reservations SET updated_at = ? WHERE id = ?",
      args: ["2000-01-01T00:00:00.000Z", created.id],
    });

    const updated = admin.changeReservationStatus(created.id, { status: "reserved" });
    expect(updated.status).toBe("reserved");
    expect(updated.payment_status).toBe("approved");
    expect(updated.confirmed_by).toBe("admin-local");
    expect(updated.confirmation_source).toBe("admin_manual");
    expect(typeof updated.confirmed_at).toBe("string");
    expect(updated.updated_at).not.toBe("2000-01-01T00:00:00.000Z");
    expect(await eventTypes(created.id)).toContain("reservation.payment_approved");

    const event = (await eventRows(created.id)).find(
      (row) => row.type === "reservation.payment_approved"
    );
    expect(event).toMatchObject({
      actor_profile_id: "admin-local",
      actor_role: "admin",
      read_at: null,
    });
    expect(String(event?.message).toLowerCase()).toContain("pago aprobado");
  });

  it("walks reserved -> occupied -> completed and writes audit rows", async () => {
    const created = admin.createReservationRecord(
      reservationBody({ date: "2034-05-11", box_ids: ["B2"] })
    );

    const occupied = admin.changeReservationStatus(created.id, { status: "occupied" });
    expect(occupied.status).toBe("occupied");

    const completed = admin.changeReservationStatus(created.id, { status: "completed" });
    expect(completed.status).toBe("completed");

    const types = await eventTypes(created.id);
    expect(types).toEqual(
      expect.arrayContaining(["reservation.occupied", "reservation.completed"])
    );
  });

  it("cancels a reservation, releases the slots and records the event", async () => {
    const created = admin.createReservationRecord(
      reservationBody({ date: "2034-05-12", box_ids: ["B3"] })
    );
    expect(
      await count("SELECT COUNT(*) AS total FROM reservation_slots WHERE reservation_id = ?", [
        created.id,
      ])
    ).toBe(1);

    const cancelled = admin.changeReservationStatus(created.id, { status: "cancelled" });
    expect(cancelled.status).toBe("cancelled");
    expect(
      await count("SELECT COUNT(*) AS total FROM reservation_slots WHERE reservation_id = ?", [
        created.id,
      ])
    ).toBe(0);
    expect(await eventTypes(created.id)).toContain("reservation.cancelled");
  });

  it("rejects invalid transitions with 422 and malformed statuses with 400", async () => {
    const pending = admin.createReservationRecord(
      reservationBody({ date: "2034-05-13", box_ids: ["B4"], payment_approved: false })
    );
    expect(
      statusOf(caught(() => admin.changeReservationStatus(pending.id, { status: "occupied" })))
    ).toBe(422);

    const reserved = admin.createReservationRecord(
      reservationBody({ date: "2034-05-14", box_ids: ["B5"] })
    );
    expect(
      statusOf(
        caught(() => admin.changeReservationStatus(reserved.id, { status: "pending_payment" }))
      )
    ).toBe(422);
    expect(
      statusOf(caught(() => admin.changeReservationStatus(reserved.id, { status: "nope" })))
    ).toBe(400);

    admin.changeReservationStatus(reserved.id, { status: "completed" });
    expect(
      statusOf(caught(() => admin.changeReservationStatus(reserved.id, { status: "cancelled" })))
    ).toBe(422);
  });
});
