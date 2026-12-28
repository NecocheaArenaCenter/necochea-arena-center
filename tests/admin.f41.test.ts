import { once } from "node:events";
import { readFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, type TestDatabase } from "./helpers/test-db";
import {
  WEEKDAYS,
  addDaysISO,
  buildTimeSlots,
  countReservationsByDate,
  crossesMidnight,
  monthCells,
  monthEndISO,
  monthLabel,
  monthStartISO,
  reservationsForDate,
  resolveBoxSlot,
  resolveDayCell,
  shiftMonthISO,
  shiftMonthKeepingDay,
  todayArgentinaISO,
  windowEndMinutes,
} from "../admin/src/calendar-utils";
import type { BoxInfo, ReservationRow } from "../admin/src/types";

type CreateReservationInput = {
  date: string;
  start_time: string;
  duration_hours: number;
  organizer_username: string;
  team_size?: number;
  team_players?: unknown[];
  box_ids?: string[];
  payment_approved?: boolean;
};

type AdminModule = {
  createReservationRecord: (body: CreateReservationInput) => ReservationRow;
  cancelReservation: (id: string, body?: Record<string, unknown>) => ReservationRow;
  changeReservationStatus: (id: string, body: Record<string, unknown>) => ReservationRow;
  startAdminServer: (options?: { host?: string; port?: number }) => Server;
  stopAdminServer: () => Promise<void>;
  closeAdminDb: () => void;
};

let context: TestDatabase;
let admin: AdminModule;

function readSource(relative: string) {
  return readFileSync(fileURLToPath(new URL(`../${relative}`, import.meta.url)), "utf8");
}

function serverPort(server: Server): number {
  const address = server.address() as AddressInfo | null;
  if (!address || typeof address === "string") throw new Error("No server port");
  return address.port;
}

function box(overrides: Partial<BoxInfo> & { id: string }): BoxInfo {
  return {
    side: "A",
    number: 1,
    state: "free",
    windows: [],
    maintenance: [],
    ...overrides,
  };
}

function resRow(overrides: {
  id?: string;
  date: string;
  start_time?: string;
  end_time?: string;
  end_date?: string;
  status?: ReservationRow["status"];
  organizer?: string;
}): ReservationRow {
  const start = overrides.start_time ?? "12:00";
  const end = overrides.end_time ?? "13:00";
  return {
    id: overrides.id ?? "r-" + overrides.date + "-" + start,
    date: overrides.date,
    end_date: overrides.end_date ?? overrides.date,
    start_time: start,
    end_time: end,
    duration_hours: 1,
    status: overrides.status ?? "reserved",
    payment_status: overrides.status === "pending_payment" ? "pending" : "approved",
    payment_method: "cash",
    visibility: "public",
    hourly_price_ars: 9000,
    total_price_ars: 9000,
    extras_total_ars: 0,
    final_amount_ars: null,
    source: "admin",
    notes: null,
    created_at: "2033-01-01T00:00:00.000Z",
    updated_at: "2033-01-01T00:00:00.000Z",
    confirmed_by: null,
    confirmed_at: null,
    confirmation_source: null,
    proof_reference: null,
    organizer: overrides.organizer ?? "test_org",
    organizer_name: "Test Organizer",
    players: ["Test Organizer"],
    boxes: ["A1"],
    games: [],
    roster: [],
    events: [],
  };
}

beforeAll(async () => {
  context = await createTestDatabase();
  process.env.ADMIN_DB_PATH = context.dbPath;
  const specifier = new URL("../admin/server.mjs", import.meta.url).href;
  admin = (await import(/* @vite-ignore */ specifier)) as AdminModule;
});

afterAll(async () => {
  await admin.stopAdminServer();
  admin.closeAdminDb();
  context.cleanup();
});

describe("F41 calendar date and time helpers", () => {
  it("uses Argentina timezone for today without UTC date shifts", () => {
    // 2026-12-28T02:30:00Z is still 2026-12-27 23:30 in Buenos Aires.
    expect(todayArgentinaISO(new Date("2026-12-28T02:30:00.000Z"))).toBe("2026-12-27");
    expect(todayArgentinaISO(new Date("2026-12-28T03:00:00.000Z"))).toBe("2026-12-28");
    expect(todayArgentinaISO(new Date("2026-01-01T01:00:00.000Z"))).toBe("2025-12-31");
  });

  it("builds a Sunday-first Dom-Sab month grid with UTC-safe ISO cells", () => {
    expect(WEEKDAYS[0]).toBe("Dom");
    expect(WEEKDAYS[6]).toBe("S\u00e1b");
    const cells = monthCells("2026-12-01");
    expect(cells.length % 7).toBe(0);
    const leading = cells.findIndex((cell) => cell !== null);
    expect(leading).toBe(new Date(Date.UTC(2026, 11, 1)).getUTCDay());
    expect(cells[leading]).toBe("2026-12-01");
    const dates = cells.filter((cell): cell is string => cell !== null);
    expect(dates.length).toBe(31);
    expect(dates[0]).toBe("2026-12-01");
    expect(dates[dates.length - 1]).toBe("2026-12-31");
    expect(new Set(dates).size).toBe(31);

    const leapFeb = monthCells("2024-02-01").filter((cell): cell is string => cell !== null);
    expect(leapFeb.length).toBe(29);
    expect(leapFeb[leapFeb.length - 1]).toBe("2024-02-29");
    expect(monthEndISO("2026-02-01")).toBe("2026-02-28");
    expect(monthEndISO("2024-02-01")).toBe("2024-02-29");
    expect(monthStartISO("2026-12-28")).toBe("2026-12-01");
  });

  it("navigates past, current and future months across year boundaries", () => {
    expect(shiftMonthISO("2026-12-01", 1)).toBe("2027-01-01");
    expect(shiftMonthISO("2026-01-01", -1)).toBe("2025-12-01");
    expect(shiftMonthISO("2026-06-01", -14)).toBe("2025-04-01");
    expect(shiftMonthISO("2026-06-01", 30)).toBe("2028-12-01");
    expect(monthLabel("2026-12-01").toLowerCase()).toContain("2026");
    // Past months are never blocked: shifting negative always returns a month.
    expect(shiftMonthISO("2020-01-01", -1)).toBe("2019-12-01");
  });

  it("keeps the selected day when moving months and clamps to the month length", () => {
    expect(shiftMonthKeepingDay("2026-01-01", "2026-01-31", 1)).toEqual({
      month: "2026-02-01",
      selectedDate: "2026-02-28",
    });
    expect(shiftMonthKeepingDay("2024-01-01", "2024-01-31", 1)).toEqual({
      month: "2024-02-01",
      selectedDate: "2024-02-29",
    });
    expect(shiftMonthKeepingDay("2026-12-01", "2026-12-15", 1)).toEqual({
      month: "2027-01-01",
      selectedDate: "2027-01-15",
    });
    expect(shiftMonthKeepingDay("2026-03-01", "2026-03-31", -1)).toEqual({
      month: "2026-02-01",
      selectedDate: "2026-02-28",
    });
  });

  it("adds days across month and year boundaries without DST drift", () => {
    expect(addDaysISO("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDaysISO("2026-03-01", -1)).toBe("2026-02-28");
    expect(addDaysISO("2024-03-01", -1)).toBe("2024-02-29");
    expect(addDaysISO("2026-12-28", 31)).toBe("2027-01-28");
  });

  it("builds time slots from opening to closing with the configured duration", () => {
    const hourly = buildTimeSlots("12:00", "23:00", 60);
    expect(hourly.length).toBe(11);
    expect(hourly[0]).toMatchObject({ start: "12:00", end: "13:00" });
    expect(hourly[hourly.length - 1]).toMatchObject({ start: "22:00", end: "23:00" });

    const halfHour = buildTimeSlots("12:00", "23:00", 30);
    expect(halfHour.length).toBe(22);
    expect(halfHour[0]).toMatchObject({ start: "12:00", end: "12:30" });
    expect(halfHour[halfHour.length - 1]).toMatchObject({ start: "22:30", end: "23:00" });

    const fortyFive = buildTimeSlots("12:00", "23:00", 45);
    expect(fortyFive.length).toBe(14);
    expect(fortyFive[fortyFive.length - 1]).toMatchObject({ start: "21:45", end: "22:30" });

    expect(buildTimeSlots("23:00", "12:00", 60)).toEqual([]);
    expect(buildTimeSlots("12:00", "13:00", 0)).toEqual([]);
    const partialSlot = buildTimeSlots("12:00", "13:00", 45);
    expect(partialSlot.length).toBe(1);
    expect(partialSlot[0]).toMatchObject({ start: "12:00", end: "12:45" });
  });

  it("resolves free, maintenance, pending, reserved, occupied and completed cells", () => {
    const slot = { start: "13:00", end: "14:00", startMin: 13 * 60, endMin: 14 * 60 };
    const freeBox = box({ id: "A1" });
    expect(resolveBoxSlot(slot, freeBox)).toEqual({
      status: "free",
      reservationId: null,
      organizer: null,
    });

    const occupiedStates: Array<ReservationRow["status"]> = [
      "pending_payment",
      "reserved",
      "occupied",
      "completed",
    ];
    for (const status of occupiedStates) {
      const candidate = box({
        id: "A2",
        windows: [
          {
            reservation_id: "r-" + status,
            start_time: "13:00",
            end_time: "14:00",
            status,
            payment_status: status === "pending_payment" ? "pending" : "approved",
            organizer: "test_org",
          },
        ],
      });
      expect(resolveBoxSlot(slot, candidate)).toEqual({
        status,
        reservationId: "r-" + status,
        organizer: "test_org",
      });
    }

    const cancelledBox = box({
      id: "A3",
      windows: [
        {
          reservation_id: "r-cancelled",
          start_time: "13:00",
          end_time: "14:00",
          status: "cancelled",
          payment_status: "approved",
          organizer: "test_org",
        },
      ],
    });
    expect(resolveBoxSlot(slot, cancelledBox).status).toBe("free");

    const maintenanceBox = box({
      id: "A4",
      maintenance: [{ maintenance_id: "m1", start_time: "13:00", end_time: "14:00" }],
      windows: [
        {
          reservation_id: "r-overlap",
          start_time: "13:00",
          end_time: "14:00",
          status: "reserved",
          payment_status: "approved",
          organizer: "test_org",
        },
      ],
    });
    expect(resolveBoxSlot(slot, maintenanceBox)).toEqual({
      status: "maintenance",
      reservationId: null,
      organizer: null,
    });

    // Partial overlap still occupies the overlapping slot.
    const partialBox = box({
      id: "A5",
      windows: [
        {
          reservation_id: "r-partial",
          start_time: "13:30",
          end_time: "15:00",
          status: "reserved",
          payment_status: "approved",
          organizer: "test_org",
        },
      ],
    });
    expect(resolveBoxSlot(slot, partialBox).status).toBe("reserved");
    expect(
      resolveBoxSlot({ start: "12:00", end: "13:00", startMin: 720, endMin: 780 }, partialBox)
        .status
    ).toBe("free");
  });

  it("shows cancelled reservations as a muted overlay only on free cells", () => {
    const slot = { start: "12:00", end: "13:00", startMin: 720, endMin: 780 };
    const freeBox = box({ id: "A1" });
    const cancelledRow = resRow({
      id: "r-cancelled-overlay",
      date: "2033-03-10",
      start_time: "12:00",
      end_time: "13:00",
      status: "cancelled",
    });
    cancelledRow.boxes = ["A1"];
    expect(resolveDayCell(slot, freeBox, [cancelledRow])).toEqual({
      status: "cancelled",
      reservationId: "r-cancelled-overlay",
      organizer: "test_org",
    });

    const occupiedBox = box({
      id: "A1",
      windows: [
        {
          reservation_id: "r-pending",
          start_time: "12:00",
          end_time: "13:00",
          status: "pending_payment",
          payment_status: "pending",
          organizer: "test_org",
        },
      ],
    });
    expect(resolveDayCell(slot, occupiedBox, [cancelledRow])).toEqual({
      status: "pending_payment",
      reservationId: "r-pending",
      organizer: "test_org",
    });

    const maintenanceBox = box({
      id: "A1",
      maintenance: [{ maintenance_id: "m1", start_time: "12:00", end_time: "13:00" }],
    });
    expect(resolveDayCell(slot, maintenanceBox, [cancelledRow]).status).toBe("maintenance");

    const otherBoxRow = resRow({
      id: "r-other-box",
      date: "2033-03-10",
      start_time: "12:00",
      end_time: "13:00",
      status: "cancelled",
    });
    otherBoxRow.boxes = ["B2"];
    expect(resolveDayCell(slot, freeBox, [otherBoxRow]).status).toBe("free");
  });

  it("treats cross-midnight windows as occupying the rest of their start day", () => {
    expect(windowEndMinutes("22:00", "00:00")).toBe(24 * 60);
    expect(windowEndMinutes("22:00", "01:00")).toBe(24 * 60);
    expect(windowEndMinutes("12:00", "13:00")).toBe(13 * 60);
    const lateSlot = { start: "22:00", end: "23:00", startMin: 1320, endMin: 1380 };
    const crossBox = box({
      id: "B1",
      windows: [
        {
          reservation_id: "r-cross",
          start_time: "22:00",
          end_time: "00:00",
          status: "reserved",
          payment_status: "approved",
          organizer: "test_org",
        },
      ],
    });
    expect(resolveBoxSlot(lateSlot, crossBox).status).toBe("reserved");

    expect(
      crossesMidnight({
        date: "2033-03-11",
        end_date: "2033-03-12",
        start_time: "22:00",
        end_time: "00:00",
      })
    ).toBe(true);
    expect(
      crossesMidnight({
        date: "2033-03-11",
        end_date: "2033-03-11",
        start_time: "22:00",
        end_time: "23:00",
      })
    ).toBe(false);
    expect(
      crossesMidnight({ date: "2033-03-11", end_date: null, start_time: "22:00", end_time: "01:00" })
    ).toBe(true);
  });

  it("counts and filters day activity by start date, keeping cancelled rows in the list", () => {
    const rows = [
      resRow({ id: "r1", date: "2033-03-10", start_time: "14:00", end_time: "15:00" }),
      resRow({
        id: "r2",
        date: "2033-03-10",
        start_time: "12:00",
        end_time: "13:00",
        status: "cancelled",
      }),
      resRow({
        id: "r3",
        date: "2033-03-10",
        start_time: "12:00",
        end_time: "13:00",
        status: "pending_payment",
      }),
      resRow({
        id: "r4",
        date: "2033-03-11",
        start_time: "22:00",
        end_time: "00:00",
        end_date: "2033-03-12",
      }),
    ];
    const counts = countReservationsByDate(rows);
    expect(counts["2033-03-10"]).toEqual({ active: 2, cancelled: 1 });
    expect(counts["2033-03-11"]).toEqual({ active: 1, cancelled: 0 });
    expect(counts["2033-03-12"]).toBeUndefined();

    const day = reservationsForDate(rows, "2033-03-10");
    expect(day.map((row) => row.id)).toEqual(["r2", "r3", "r1"]);
    expect(day.some((row) => row.status === "cancelled")).toBe(true);
    expect(reservationsForDate(rows, "2033-03-11").map((row) => row.id)).toEqual(["r4"]);
  });
});

describe("F41 calendar against existing admin endpoints", () => {
  it("serves month reservations, day boxes/maintenance and settings without a new endpoint", async () => {
    const pending = admin.createReservationRecord({
      date: "2033-03-10",
      start_time: "12:00",
      duration_hours: 1,
      organizer_username: "test_org",
      team_size: 1,
      team_players: [],
      box_ids: ["A1"],
      payment_approved: false,
    });
    expect(pending.status).toBe("pending_payment");

    const cancelled = admin.createReservationRecord({
      date: "2033-03-10",
      start_time: "14:00",
      duration_hours: 1,
      organizer_username: "test_org",
      team_size: 1,
      team_players: [],
      box_ids: ["A2"],
      payment_approved: true,
    });
    const cancelledRow = admin.cancelReservation(cancelled.id, { reason: "F41 test" });
    expect(cancelledRow.status).toBe("cancelled");

    const completed = admin.createReservationRecord({
      date: "2033-03-10",
      start_time: "16:00",
      duration_hours: 1,
      organizer_username: "test_org",
      team_size: 1,
      team_players: [],
      box_ids: ["A3"],
      payment_approved: true,
    });
    expect(admin.changeReservationStatus(completed.id, { status: "completed" }).status).toBe("completed");

    const overnight = admin.createReservationRecord({
      date: "2033-03-11",
      start_time: "22:00",
      duration_hours: 2,
      organizer_username: "test_org",
      team_size: 1,
      team_players: [],
      box_ids: ["B1"],
      payment_approved: true,
    });
    expect(overnight.end_date).toBe("2033-03-12");
    expect(overnight.end_time).toBe("00:00");

    await context.db.execute({
      sql: "INSERT INTO box_maintenance (id, date, start_time, end_time) VALUES (?, ?, ?, ?)",
      args: ["m-f41-1", "2033-03-10", "13:00", "14:00"],
    });
    await context.db.execute({
      sql: "INSERT INTO maintenance_boxes (maintenance_id, box_id) VALUES (?, ?)",
      args: ["m-f41-1", "A4"],
    });

    const server = admin.startAdminServer({ host: "127.0.0.1", port: 0 });
    if (!server.listening) await once(server, "listening");
    const base = `http://127.0.0.1:${serverPort(server)}`;

    const rangeResponse = await fetch(
      `${base}/api/reservations?from=2033-03-01&to=2033-03-31`
    );
    expect(rangeResponse.status).toBe(200);
    const monthRows = (await rangeResponse.json()) as ReservationRow[];
    expect(monthRows.length).toBe(4);
    const statuses = monthRows.map((row) => row.status).sort();
    expect(statuses).toEqual(["cancelled", "completed", "pending_payment", "reserved"]);
    for (const row of monthRows) {
      expect(row.organizer).toBe("test_org");
      expect(Array.isArray(row.players)).toBe(true);
      expect(Array.isArray(row.boxes)).toBe(true);
      expect(typeof row.payment_status).toBe("string");
    }
    const overnightRow = monthRows.find((row) => row.id === overnight.id);
    expect(overnightRow?.end_date).toBe("2033-03-12");
    expect(crossesMidnight(overnightRow ?? resRow({ date: "2033-03-11" }))).toBe(true);

    const boxesResponse = await fetch(`${base}/api/boxes?date=2033-03-10`);
    expect(boxesResponse.status).toBe(200);
    const boxes = (await boxesResponse.json()) as BoxInfo[];
    expect(boxes.length).toBe(12);
    const byId = new Map(boxes.map((item) => [item.id, item]));
    expect(byId.get("A1")?.windows.map((window) => window.status)).toEqual(["pending_payment"]);
    expect(byId.get("A2")?.windows).toEqual([]);
    expect(byId.get("A3")?.windows.map((window) => window.status)).toEqual(["completed"]);
    expect(byId.get("A4")?.maintenance.map((window) => window.start_time)).toEqual(["13:00"]);

    const nextDayResponse = await fetch(`${base}/api/boxes?date=2033-03-12`);
    expect(nextDayResponse.status).toBe(200);
    const nextDayBoxes = (await nextDayResponse.json()) as BoxInfo[];
    expect(nextDayBoxes.find((item) => item.id === "B1")?.windows).toEqual([]);

    const settingsResponse = await fetch(`${base}/api/settings`);
    expect(settingsResponse.status).toBe(200);
    const settings = (await settingsResponse.json()) as {
      opening_time: string;
      closing_time: string;
      slot_duration_minutes: number;
    };
    expect(settings.opening_time).toBe("12:00");
    expect(settings.closing_time).toBe("23:00");
    expect(settings.slot_duration_minutes).toBe(60);

    const slots = buildTimeSlots(
      settings.opening_time,
      settings.closing_time,
      settings.slot_duration_minutes
    );
    const dayA1 = byId.get("A1") as BoxInfo;
    const dayA2 = byId.get("A2") as BoxInfo;
    const dayA3 = byId.get("A3") as BoxInfo;
    const dayA4 = byId.get("A4") as BoxInfo;
    const noon = slots[0];
    const onePm = slots[1];
    const fourPm = slots[4];
    expect(noon).toMatchObject({ start: "12:00", end: "13:00" });
    expect(resolveBoxSlot(noon, dayA1).status).toBe("pending_payment");
    expect(resolveBoxSlot(noon, dayA1).organizer).toBe("test_org");
    expect(resolveBoxSlot(onePm, dayA2).status).toBe("free");
    expect(resolveBoxSlot(onePm, dayA4).status).toBe("maintenance");
    expect(resolveBoxSlot(fourPm, dayA3).status).toBe("completed");

    const overnightBoxesResponse = await fetch(`${base}/api/boxes?date=2033-03-11`);
    const overnightBoxes = (await overnightBoxesResponse.json()) as BoxInfo[];
    const lateSlot = slots[slots.length - 1];
    expect(lateSlot).toMatchObject({ start: "22:00", end: "23:00" });
    expect(resolveBoxSlot(lateSlot, overnightBoxes.find((item) => item.id === "B1") as BoxInfo).status).toBe("reserved");
  });
});

describe("F41 admin calendar source wiring", () => {
  it("registers the Calendario nav screen without touching date-prop screens", () => {
    const app = readSource("admin/src/App.tsx");
    expect(app).toContain('import { Calendar } from "./screens/Calendar"');
    expect(app).toContain('{ id: "calendar", label: "Calendario", icon: "calendar" }');
    expect(app).toContain('calendar: { title: "Calendario"');
    expect(app).toContain('{screen === "calendar" ? <Calendar /> : null}');
    expect(app).toContain('const DATE_SCREENS: Screen[] = ["dashboard", "reservations", "boxes"];');
    expect(app).toContain('{screen === "dashboard" ? <Dashboard date={date} onNavigate={setScreen} /> : null}');
    expect(app).toContain('{screen === "reservations" ? (');
    expect(app).toContain('{screen === "boxes" ? <Boxes date={date} /> : null}');

    const types = readSource("admin/src/types.ts");
    expect(types).toContain('| "calendar"');
  });

  it("wires month navigation, today button and Dom-Sab grid", () => {
    const calendar = readSource("admin/src/screens/Calendar.tsx");
    expect(calendar).toContain("todayArgentinaISO");
    expect(calendar).toContain("monthStartISO(today)");
    expect(calendar).toContain("monthCells(visibleMonth)");
    expect(calendar).toContain("monthLabel(visibleMonth)");
    expect(calendar).toContain("shiftMonthKeepingDay(visibleMonth, selectedDate, offset)");
    expect(calendar).toContain("changeMonth(-1)");
    expect(calendar).toContain("changeMonth(1)");
    expect(calendar).toContain("onClick={goToday}");
    expect(calendar).toContain("Hoy");
    expect(calendar).toContain("WEEKDAYS.map");
    expect(calendar).toContain("aria-label=\"Mes anterior\"");
    expect(calendar).toContain("aria-label=\"Mes siguiente\"");
    expect(calendar).toContain("countReservationsByDate");
    expect(calendar).not.toContain("canGoToPreviousMonth");
  });

  it("reuses existing endpoints and avoids per-cell requests", () => {
    const calendar = readSource("admin/src/screens/Calendar.tsx");
    expect(calendar).toContain("fetchReservationsRange");
    expect(calendar).toContain("fetchBoxes");
    expect(calendar).toContain("fetchSettings");
    expect(calendar).toContain("[monthFrom, monthTo, refreshToken, dataTick]");
    expect(calendar).toContain("[selectedDate, refreshToken, dataTick]");
    expect(calendar).toContain("settings.opening_time");
    expect(calendar).toContain("settings.closing_time");
    expect(calendar).toContain("settings.slot_duration_minutes");
    expect(calendar).toContain("buildTimeSlots(");
    expect(calendar).toContain("resolveDayCell(slot, box, dayRows)");

    const api = readSource("admin/src/api.ts");
    expect(api).toContain("export const fetchReservationsRange");
    expect(api).toContain("/api/reservations?from=${from}&to=${to}");
    expect(api).toContain("export const fetchBoxes");
    expect(api).toContain("/api/boxes?date=${date}");
    expect(api).toContain("export const fetchSettings");
    expect(api).toContain('"/api/settings"');
  });

  it("renders the day grid with all statuses, legend and read-only cells", () => {
    const calendar = readSource("admin/src/screens/Calendar.tsx");
    for (const label of [
      "Libre",
      "Mantenimiento",
      "Pendiente de pago",
      "Reservada",
      "Ocupada",
      "Completada",
      "Cancelada (no ocupa PC)",
    ]) {
      expect(calendar).toContain(label);
    }
    expect(calendar).toContain("cal-legend");
    expect(calendar).toContain("cal-cell--");
    expect(calendar).toContain("cal-cell__organizer");
    expect(calendar).toContain("Lado \" + side");
    expect(calendar).toContain("colSpan={group.boxes.length}");
    expect(calendar).toContain("title={label}");
    expect(calendar).toContain("aria-label={label}");
    expect(calendar).toContain("Sin mantenimientos programados para esta fecha.");
    expect(calendar).toContain("Sin reservas en este mes.");
    expect(calendar).toContain("No hay reservas para esta fecha");
    expect(calendar).toContain("Sin grilla horaria");

    const cellStart = calendar.indexOf("function CalendarDayCell(");
    const cellEnd = calendar.indexOf("export function Calendar()", cellStart);
    const cellSource = calendar.slice(cellStart, cellEnd);
    expect(cellSource).toContain("<td");
    expect(cellSource.includes("<button")).toBe(false);
    expect(cellSource.includes("onClick")).toBe(false);

    const util = readSource("admin/src/calendar-utils.ts");
    expect(util).toContain("window.status !== \"cancelled\"");
    expect(util).toContain("export function resolveDayCell(");
    expect(util).toContain("if (maintenance)");
    expect(util).toContain("return { status: \"maintenance\", reservationId: null, organizer: null };");
  });

  it("lists day reservations (including cancelled) and reuses detail/messages modals", () => {
    const calendar = readSource("admin/src/screens/Calendar.tsx");
    expect(calendar).toContain("import { ReservationDetailModal } from \"./Reservations\"");
    expect(calendar).toContain("import { ReservationMessagesModal } from \"../components/ReservationMessagesModal\"");
    expect(calendar).toContain("<ReservationDetailModal");
    expect(calendar).toContain("<ReservationMessagesModal");
    expect(calendar).toContain("onChanged={handleChanged}");
    expect(calendar).toContain("setSelected(updated)");
    expect(calendar).toContain("setMessagesRow(row)");
    expect(calendar).toContain("reservationsForDate(monthRows, selectedDate)");
    expect(calendar).toContain("crossesMidnight(row)");
    expect(calendar).toContain("cruza medianoche");
    expect(calendar).toContain("<StatusBadge status={row.status} />");
    expect(calendar).toContain("<PaymentBadge status={row.payment_status} />");
    expect(calendar).toContain("cal-day-row--cancelled");
    expect(calendar).toContain("Mensajes");

    const reservations = readSource("admin/src/screens/Reservations.tsx");
    expect(reservations).toContain("export function ReservationDetailModal({");
    expect(reservations).toContain("<ReservationMessagesModal");
  });

  it("wires auto-refresh with a modal pause and local reload after detail actions", () => {
    const calendar = readSource("admin/src/screens/Calendar.tsx");
    expect(calendar).toContain('import { useDataVersion } from "../useDataVersion"');
    expect(calendar).toContain("const paused = selected !== null || messagesRow !== null;");
    expect(calendar).toContain("const dataTick = useDataVersion(paused);");
    expect(calendar).toContain("refreshToken, dataTick");
    expect(calendar).toContain("function refresh()");
    expect(calendar).toContain("setRefreshToken((token) => token + 1)");
    expect(calendar).toContain("setSelected(updated);");
    expect(calendar).toContain("refresh();");
  });

  it("adds calendar styles for month grid, day grid and responsive layout", () => {
    const css = readSource("admin/src/styles.css");
    expect(css).toContain("/* F41 admin calendar (read-only monthly + day grid) */");
    expect(css).toContain(".cal-month__grid {");
    expect(css).toContain(".cal-day-btn.is-selected {");
    expect(css).toContain(".cal-grid {");
    expect(css).toContain(".cal-cell--pending_payment {");
    expect(css).toContain(".cal-legend {");
    expect(css).toContain("@media (max-width: 720px)");
  });
});