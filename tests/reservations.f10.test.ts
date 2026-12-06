import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  allocateBoxes,
  isContiguous,
  summarizeFreeBoxes,
  CONTIGUITY_WARNING,
} from "../lib/reservations/allocation.mjs";
import { createReservation } from "../lib/reservations/service";
import { createTestDatabase, type TestDatabase } from "./helpers/test-db";

type AllocBox = { id: string; side: "A" | "B"; number: number };

type AdminAllocation = {
  boxes: string[];
  contiguous: boolean;
  warning: string | null;
};

type AdminAvailability = {
  freeCount: number;
  totalBoxes: number;
  perSide: { A: number; B: number };
  bestRun: number;
  maxTeamSize: number;
  freeBoxes: AllocBox[];
  suggestedBoxes: string[];
  contiguous: boolean;
  warning: string | null;
};

type AdminModule = {
  createReservationRecord: (body: Record<string, unknown>) => {
    id: string;
    boxes: string[];
    allocation: AdminAllocation;
  };
  availabilityFor: (
    date: string,
    start: string,
    duration: number,
    teamSize?: number
  ) => AdminAvailability;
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

const box = (side: "A" | "B", number: number): AllocBox => ({
  id: `${side}${number}`,
  side,
  number,
});

const ALL_BOXES: AllocBox[] = [
  ...[1, 2, 3, 4, 5, 6].map((number) => box("A", number)),
  ...[1, 2, 3, 4, 5, 6].map((number) => box("B", number)),
];

async function blockBoxes(
  date: string,
  boxIds: string[],
  startTime: string,
  endTime: string,
  suffix: string
): Promise<void> {
  const maintenanceId = `maint-f10-${suffix}`;
  await context.db.execute(
    "INSERT INTO box_maintenance (id, date, start_time, end_time) VALUES (?, ?, ?, ?)",
    [maintenanceId, date, startTime, endTime]
  );
  for (const boxId of boxIds) {
    await context.db.execute(
      "INSERT INTO maintenance_boxes (maintenance_id, box_id) VALUES (?, ?)",
      [maintenanceId, boxId]
    );
  }
}

function adminBody(overrides: Record<string, unknown> = {}) {
  return {
    date: "2032-03-10",
    start_time: "12:00",
    duration_hours: 1,
    organizer_username: "test_org",
    team_size: 2,
    payment_approved: true,
    team_players: [{ kind: "registered", username: "test_a" }],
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

describe("F10 shared allocator", () => {
  it("prefers a same-side contiguous run of exactly the requested size", () => {
    const result = allocateBoxes({ freeBoxes: ALL_BOXES, teamSize: 3 });
    expect(result.boxes).toEqual(["A1", "A2", "A3"]);
    expect(result.contiguous).toBe(true);
    expect(result.warning).toBeNull();
    expect(result.maxTeamSize).toBe(6);
    expect(result.perSide).toEqual({ A: 6, B: 6 });
    expect(result.bestRun).toBe(6);
  });

  it("anchors the run around the preferred box when it fits", () => {
    const result = allocateBoxes({
      freeBoxes: ALL_BOXES,
      teamSize: 3,
      preferredBoxId: "A5",
    });
    expect(result.boxes).toEqual(["A4", "A5", "A6"]);
    expect(result.contiguous).toBe(true);
  });

  it("falls back to the largest run plus scatter with a warning", () => {
    const fragmented = [box("A", 1), box("A", 2), box("A", 5)];
    const result = allocateBoxes({ freeBoxes: fragmented, teamSize: 3 });
    expect(result.boxes).toEqual(["A1", "A2", "A5"]);
    expect(result.contiguous).toBe(false);
    expect(result.warning).toBe(CONTIGUITY_WARNING);
    expect(result.bestRun).toBe(2);
  });

  it("detects side changes and gaps", () => {
    expect(isContiguous(["A1", "A2", "A3"])).toBe(true);
    expect(isContiguous(["A1", "A3"])).toBe(false);
    expect(isContiguous(["A1", "B2"])).toBe(false);
    expect(isContiguous(["B6"])).toBe(true);
  });

  it("caps the team size by the PCs free for the interval", () => {
    const twoFree = [box("A", 1), box("A", 2)];
    const summary = summarizeFreeBoxes(twoFree);
    expect(summary.maxTeamSize).toBe(2);
    expect(summary.freeCount).toBe(2);

    const result = allocateBoxes({ freeBoxes: twoFree, teamSize: 6 });
    expect(result.maxTeamSize).toBe(2);
    expect(result.boxes).toEqual(["A1", "A2"]);
  });
});

describe("F10 service allocation", () => {
  it("creates a contiguous hold from the shared allocator", async () => {
    const created = await createReservation(
      {
        organizerProfileId: "p-test-org",
        date: "2032-04-10",
        startTime: "12:00",
        durationHours: 1,
        playerProfileIds: ["p-test-org", "p-test-a", "p-test-b"],
        paymentMethod: "cash",
        source: "admin",
        visibility: "internal",
      },
      { db: context.db }
    );
    expect(created.boxIds).toEqual(["A1", "A2", "A3"]);
    expect(created.contiguous).toBe(true);
    expect(created.warning).toBeNull();
  });

  it("warns and scatters when both sides are fragmented", async () => {
    const date = "2032-04-11";
    await blockBoxes(
      date,
      ["A2", "A4", "A6", "B2", "B4", "B6"],
      "12:00",
      "13:00",
      "svc-frag"
    );

    const created = await createReservation(
      {
        organizerProfileId: "p-test-org",
        date,
        startTime: "12:00",
        durationHours: 1,
        playerProfileIds: ["p-test-org", "p-test-a", "p-test-b"],
        paymentMethod: "cash",
        source: "admin",
        visibility: "internal",
      },
      { db: context.db }
    );
    expect(created.contiguous).toBe(false);
    expect(created.warning).toBe(CONTIGUITY_WARNING);
    expect(created.boxIds).toHaveLength(3);
    expect(isContiguous(created.boxIds)).toBe(false);
  });
});

describe("F10 admin availability and capacity", () => {
  it("caps the team size when only two PCs are free and warns on allocation", async () => {
    const date = "2032-05-10";
    await blockBoxes(
      date,
      ["A1", "A2", "A3", "A4", "A5", "B1", "B2", "B3", "B4", "B5"],
      "12:00",
      "13:00",
      "cap"
    );

    const availability = admin.availabilityFor(date, "12:00", 1);
    expect(availability.freeCount).toBe(2);
    expect(availability.totalBoxes).toBe(12);
    expect(availability.perSide).toEqual({ A: 1, B: 1 });
    expect(availability.bestRun).toBe(1);
    expect(availability.maxTeamSize).toBe(2);

    const tooBig = caught(() =>
      admin.createReservationRecord(
        adminBody({
          date,
          team_size: 3,
          team_players: [
            { kind: "registered", username: "test_a" },
            { kind: "guest", name: "Invitado F10" },
          ],
        })
      )
    );
    expect(statusOf(tooBig)).toBe(409);

    const created = admin.createReservationRecord(adminBody({ date, team_size: 2 }));
    expect(created.boxes).toHaveLength(2);
    expect(created.allocation.contiguous).toBe(false);
    expect(created.allocation.warning).toBe(CONTIGUITY_WARNING);

    const events = await context.db.execute({
      sql: `SELECT type, actor_profile_id, actor_role, message
              FROM reservation_events
             WHERE reservation_id = ? AND type = 'reservation.contiguity_warning'`,
      args: [created.id],
    });
    expect(events.rows).toHaveLength(1);
    expect(events.rows[0]).toMatchObject({
      type: "reservation.contiguity_warning",
      actor_profile_id: "admin-local",
      actor_role: "admin",
      message: CONTIGUITY_WARNING,
    });
  });

  it("counts a PC as busy for the whole interval when it is blocked in any hour", () => {
    const date = "2032-05-11";
    return blockBoxes(date, ["A1"], "13:00", "14:00", "duration").then(() => {
      const oneHour = admin.availabilityFor(date, "12:00", 1);
      const twoHours = admin.availabilityFor(date, "12:00", 2);
      expect(oneHour.freeCount).toBe(12);
      expect(twoHours.freeCount).toBe(11);
    });
  });

  it("does not write a warning event for a contiguous admin creation", async () => {
    const date = "2032-05-12";
    const created = admin.createReservationRecord(
      adminBody({
        date,
        team_size: 3,
        team_players: [
          { kind: "registered", username: "test_a" },
          { kind: "registered", username: "test_b" },
        ],
      })
    );
    expect(created.boxes).toEqual(["A1", "A2", "A3"]);
    expect(created.allocation.contiguous).toBe(true);

    const events = await context.db.execute({
      sql: "SELECT COUNT(*) AS total FROM reservation_events WHERE reservation_id = ?",
      args: [created.id],
    });
    expect(Number(events.rows[0]?.total ?? 0)).toBe(0);
  });

  it("rejects an invalid availability duration", () => {
    const error = caught(() => admin.availabilityFor("2032-05-13", "12:00", 0));
    expect(statusOf(error)).toBe(422);
  });
});
