import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, type TestDatabase } from "./helpers/test-db";
import {
  FUTURE_TO,
  HISTORY_FROM,
  addDaysISO,
  bucketReservations,
} from "../admin/src/reservation-groups";
import type { ReservationRow } from "../admin/src/types";

type AdminModule = {
  createReservationRecord: (body: Record<string, unknown>) => ReservationRow;
  cancelReservation: (id: string, body?: Record<string, unknown>) => ReservationRow;
  reservationRowsRange: (from: string, to: string) => ReservationRow[];
  closeAdminDb: () => void;
};

let context: TestDatabase;
let admin: AdminModule;
let created: Record<string, ReservationRow>;

function localToday(): string {
  const now = new Date();
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

const today = localToday();
const dates = {
  yesterday: addDaysISO(today, -1),
  today,
  tomorrow: addDaysISO(today, 1),
  plus2: addDaysISO(today, 2),
  plus7: addDaysISO(today, 7),
  plus8: addDaysISO(today, 8),
};

function readSource(relative: string) {
  return readFileSync(fileURLToPath(new URL(`../${relative}`, import.meta.url)), "utf8");
}

beforeAll(async () => {
  context = await createTestDatabase();
  process.env.ADMIN_DB_PATH = context.dbPath;
  const specifier = new URL("../admin/server.mjs", import.meta.url).href;
  admin = (await import(/* @vite-ignore */ specifier)) as AdminModule;

  created = {};
  let startHour = 12;
  for (const [key, date] of Object.entries(dates)) {
    const start = `${String(startHour).padStart(2, "0")}:00`;
    created[key] = admin.createReservationRecord({
      date,
      start_time: start,
      duration_hours: 1,
      organizer_username: "test_org",
      team_size: 2,
      payment_approved: true,
      team_players: [{ kind: "registered", username: "test_a" }],
      box_ids: ["A1", "A2"],
    });
    startHour += 1;
  }
});

afterAll(() => {
  admin.closeAdminDb();
  context.cleanup();
});

describe("F14 reservation date ranges", () => {
  it("returns only rows inside the requested range in ascending date order", () => {
    const weekEnd = addDaysISO(today, 7);
    const rows = admin.reservationRowsRange(today, weekEnd);
    expect(rows.map((row) => row.date)).toEqual([
      dates.today,
      dates.tomorrow,
      dates.plus2,
      weekEnd,
    ]);
    expect(rows.some((row) => row.date === dates.yesterday)).toBe(false);
    expect(rows.some((row) => row.date === dates.plus8)).toBe(false);
  });

  it("returns every created row for a wide history/future window", () => {
    const rows = admin.reservationRowsRange(HISTORY_FROM, FUTURE_TO);
    expect(rows).toHaveLength(Object.keys(created).length);
    const ids = new Set(rows.map((row) => row.id));
    for (const row of Object.values(created)) {
      expect(ids.has(row.id)).toBe(true);
    }
  });
});

describe("F14 reservation bucketing", () => {
  it("splits rows into today, tomorrow, next week, past and beyond", () => {
    const rows = admin.reservationRowsRange(HISTORY_FROM, FUTURE_TO);
    const buckets = bucketReservations(rows, today);
    expect(buckets.past.map((row) => row.id)).toEqual([created.yesterday.id]);
    expect(buckets.today.map((row) => row.id)).toEqual([created.today.id]);
    expect(buckets.tomorrow.map((row) => row.id)).toEqual([created.tomorrow.id]);
    expect(new Set(buckets.nextWeek.map((row) => row.id))).toEqual(
      new Set([created.plus2.id, created.plus7.id])
    );
    expect(buckets.beyond.map((row) => row.id)).toEqual([created.plus8.id]);
  });

  it("keeps cancelled rows in their date bucket", () => {
    const cancelled = admin.cancelReservation(created.plus2.id);
    expect(cancelled.status).toBe("cancelled");
    const buckets = bucketReservations([cancelled], today);
    expect(buckets.nextWeek.map((row) => row.id)).toEqual([cancelled.id]);
  });

  it("does robust UTC day arithmetic across month and year boundaries", () => {
    expect(addDaysISO("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDaysISO("2026-01-01", -1)).toBe("2025-12-31");
    expect(addDaysISO("2026-03-01", -1)).toBe("2026-02-28");
  });
});

describe("F14 source wiring", () => {
  it("adds the range query and from/to validation to the admin server", () => {
    const server = readSource("admin/server.mjs");
    expect(server.includes("function reservationRowsRange")).toBe(true);
    expect(server.includes("from === null || to === null")).toBe(true);
    expect(server.includes("from > to")).toBe(true);
  });

  it("exposes the range fetcher in the admin API client", () => {
    const api = readSource("admin/src/api.ts");
    expect(api.includes("fetchReservationsRange")).toBe(true);
  });

  it("renders the grouped reservations view", () => {
    const screen = readSource("admin/src/screens/Reservations.tsx");
    for (const label of ["Hoy", "Mañana", "Próxima semana", "Anteriores", "Más adelante"]) {
      expect(screen.includes(label)).toBe(true);
    }
    expect(screen.includes("button__plus")).toBe(true);
    expect(screen.includes("Nueva reserva")).toBe(true);
  });
});
