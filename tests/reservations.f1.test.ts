import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createReservation } from "../lib/reservations/service";
import { getAvailability, getPublicReservationsForRange } from "../lib/reservations/read";
import {
  PaymentMethodUnavailableError,
  ReservationError,
  type CreateReservationInput,
} from "../lib/reservations/types";
import { isReservationSlotConflict } from "../lib/db/errors";
import { createTestDatabase, type TestDatabase } from "./helpers/test-db";

let context: TestDatabase;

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

function slotState(
  availability: Awaited<ReturnType<typeof getAvailability>>,
  boxId: string,
  start: string
): string {
  const box = availability.boxes.find((entry) => entry.id === boxId);
  if (!box) throw new Error(`Box ${boxId} not present in availability.`);
  const slot = box.slots.find((entry) => entry.start === start);
  if (!slot) throw new Error(`Slot ${start} not present for box ${boxId}.`);
  return slot.state;
}

beforeEach(async () => {
  context = await createTestDatabase();
});

afterEach(() => {
  context.cleanup();
});

describe("F1 reservations", () => {
  it("creates a persisted hold with the price snapshot taken from pricing_tiers", async () => {
    const created = await createReservation(baseInput({ durationHours: 2 }), { db: context.db });

    expect(created.status).toBe("pending_payment");
    expect(created.paymentStatus).toBe("pending");
    expect(created.hourlyPriceArs).toBe(5000);
    expect(created.totalPriceArs).toBe(10000);
    expect(created.boxIds).toEqual(["A1"]);

    const persisted = await context.db.execute(
      "SELECT status, payment_status, hourly_price_ars, total_price_ars FROM reservations WHERE id = ?",
      [created.reservationId]
    );
    expect(persisted.rows).toHaveLength(1);
    expect(persisted.rows[0].status).toBe("pending_payment");
    expect(persisted.rows[0].total_price_ars).toBe(10000);

    const slots = await context.db.execute(
      "SELECT box_id, slot_start FROM reservation_slots WHERE reservation_id = ? ORDER BY slot_start",
      [created.reservationId]
    );
    expect(slots.rows.map((row) => `${row.box_id}@${row.slot_start}`)).toEqual(["A1@12:00", "A1@13:00"]);
  });

  it("editing a pricing tier does not rewrite an existing reservation total", async () => {
    const created = await createReservation(baseInput({ durationHours: 2 }), { db: context.db });
    expect(created.totalPriceArs).toBe(10000);

    await context.db.execute("UPDATE pricing_tiers SET hourly_price_ars = 99999 WHERE player_count = 1");

    const persisted = await context.db.execute(
      "SELECT hourly_price_ars, total_price_ars FROM reservations WHERE id = ?",
      [created.reservationId]
    );
    expect(persisted.rows[0].hourly_price_ars).toBe(5000);
    expect(persisted.rows[0].total_price_ars).toBe(10000);
  });

  it("serializes concurrent claims: same box/slot gives one success and one 409", async () => {
    // Leave A1 as the only free box for the target slot so both requests must target it,
    // regardless of how the async scheduling interleaves.
    await context.db.execute(
      "INSERT INTO box_maintenance (id, date, start_time, end_time) VALUES (?, ?, ?, ?)",
      ["m-all-but-a1", "2030-01-10", "12:00", "13:00"]
    );
    for (const boxId of ["A2", "A3", "A4", "A5", "A6", "B1", "B2", "B3", "B4", "B5", "B6"]) {
      await context.db.execute(
        "INSERT INTO maintenance_boxes (maintenance_id, box_id) VALUES (?, ?)",
        ["m-all-but-a1", boxId]
      );
    }

    const input = baseInput();
    const results = await Promise.allSettled([
      createReservation(input, { db: context.db }),
      createReservation(input, { db: context.db }),
    ]);

    const fulfilled = results.filter((result) => result.status === "fulfilled");
    const rejected = results.filter((result) => result.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);

    const error = (rejected[0] as PromiseRejectedResult).reason;
    expect(error).toBeInstanceOf(ReservationError);
    expect((error as ReservationError).status).toBe(409);

    const count = await context.db.execute("SELECT COUNT(*) AS c FROM reservations");
    expect(Number(count.rows[0].c)).toBe(1);
    const slots = await context.db.execute("SELECT COUNT(*) AS c FROM reservation_slots");
    expect(Number(slots.rows[0].c)).toBe(1);
  });

  it("hides an internal overnight reservation from the public DTO but still blocks availability", async () => {
    const internal = await createReservation(
      baseInput({
        date: "2030-02-10",
        startTime: "21:00",
        durationHours: 4,
        endDate: "2030-02-11",
        paymentMethod: "cash",
        source: "admin",
        visibility: "internal",
      }),
      { db: context.db }
    );
    expect(internal.visibility).toBe("internal");
    expect(internal.endDate).toBe("2030-02-11");
    expect(internal.endTime).toBe("01:00");

    const dayOne = await getAvailability(context.db, "2030-02-10");
    expect(slotState(dayOne, "A1", "20:00")).toBe("available");
    expect(slotState(dayOne, "A1", "21:00")).not.toBe("available");
    expect(slotState(dayOne, "A1", "22:00")).not.toBe("available");

    // The overnight reservation claims real calendar slots on the next day as well.
    const overnightSlots = await context.db.execute(
      "SELECT date, box_id, slot_start FROM reservation_slots WHERE reservation_id = ? ORDER BY date, slot_start",
      [internal.reservationId]
    );
    expect(
      overnightSlots.rows.map((row) => `${row.date}@${row.box_id}@${row.slot_start}`)
    ).toContain("2030-02-11@A1@00:00");

    const publicRange = await getPublicReservationsForRange(context.db, "2030-02-10", "2030-02-11");
    expect(publicRange.map((reservation) => reservation.id)).not.toContain(internal.reservationId);

    // A normal public reservation is visible, and its DTO never carries PII.
    const publicReservation = await createReservation(
      baseInput({ date: "2030-02-12", startTime: "12:00" }),
      { db: context.db }
    );
    const publicList = await getPublicReservationsForRange(context.db, "2030-02-12", "2030-02-12");
    const dto = publicList.find((reservation) => reservation.id === publicReservation.reservationId);
    expect(dto).toBeTruthy();
    expect(Object.keys(dto ?? {})).not.toContain("organizer");
    expect(Object.keys(dto ?? {})).not.toContain("organizerProfileId");
    expect(Object.keys(dto ?? {})).not.toContain("playerProfileIds");
    expect(dto?.boxIds).toEqual(["A1"]);
  });

  it("disables the transfer branch while site_settings.transfer_alias is empty", async () => {
    await expect(
      createReservation(baseInput({ paymentMethod: "transfer" }), { db: context.db })
    ).rejects.toBeInstanceOf(PaymentMethodUnavailableError);

    const empty = await context.db.execute("SELECT COUNT(*) AS c FROM reservations");
    expect(Number(empty.rows[0].c)).toBe(0);

    await context.db.execute("UPDATE site_settings SET transfer_alias = ? WHERE id = 1", ["alias.test"]);
    const created = await createReservation(baseInput({ paymentMethod: "transfer" }), { db: context.db });
    expect(created.paymentMethod).toBe("transfer");
    expect(created.transferAlias).toBe("alias.test");
  });

  it("classifies a reservation_slots primary-key violation as a slot conflict", async () => {
    const createdAt = "2030-01-01T00:00:00.000Z";
    await context.db.execute(
      `INSERT INTO reservations (
         id, date, end_date, start_time, end_time, duration_hours, organizer_profile_id, status,
         payment_method, payment_status, visibility, hourly_price_ars, total_price_ars,
         extras_total_ars, final_amount_ars, source, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending_payment', 'mercadopago', 'pending', 'public',
                 5000, 5000, 0, NULL, 'online', ?, ?)`,
      ["manual-hold", "2030-03-01", "2030-03-01", "12:00", "13:00", 1, "p-test-org", createdAt, createdAt]
    );
    await context.db.execute(
      "INSERT INTO reservation_slots (date, box_id, slot_start, reservation_id) VALUES (?, ?, ?, ?)",
      ["2030-03-01", "A1", "12:00", "manual-hold"]
    );

    let duplicateError: unknown;
    try {
      await context.db.execute(
        "INSERT INTO reservation_slots (date, box_id, slot_start, reservation_id) VALUES (?, ?, ?, ?)",
        ["2030-03-01", "A1", "12:00", "manual-hold"]
      );
    } catch (error) {
      duplicateError = error;
    }
    expect(duplicateError).toBeDefined();
    expect(isReservationSlotConflict(duplicateError)).toBe(true);
  });
});
