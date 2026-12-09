import type { DatabaseClient, DatabaseRow } from "../db/driver";
import type {
  Availability,
  AvailabilityBox,
  AvailabilitySlot,
  PaymentMethod,
  PaymentStatus,
  PublicReservationSummary,
  ReservationGame,
  ReservationStatus,
  SlotState,
} from "./types";

function text(row: DatabaseRow, key: string): string {
  const value = row[key];
  if (typeof value !== "string") {
    throw new Error(`Database field "${key}" must contain text.`);
  }
  return value;
}

function integer(row: DatabaseRow, key: string): number {
  const value = row[key];
  if (typeof value === "number") return value;
  if (typeof value === "bigint") return Number(value);
  throw new Error(`Database field "${key}" must contain a number.`);
}

function nullableText(row: DatabaseRow, key: string): string | null {
  const value = row[key];
  if (value === null || value === undefined) return null;
  if (typeof value !== "string") {
    throw new Error(`Database field "${key}" must contain text or null.`);
  }
  return value;
}

function minutesFromTime(time: string): number {
  const [hours, minutes] = time.split(":").map(Number);
  return hours * 60 + minutes;
}

function formatTime(totalMinutes: number): string {
  const normalized = ((totalMinutes % 1440) + 1440) % 1440;
  const hours = Math.floor(normalized / 60);
  const minutes = normalized % 60;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

function buildTimeGrid(openingTime: string, closingTime: string, stepMinutes: number): string[] {
  const start = minutesFromTime(openingTime);
  const end = minutesFromTime(closingTime);
  const times: string[] = [];
  for (let minute = start; minute < end; minute += stepMinutes) {
    times.push(formatTime(minute));
  }
  return times;
}

function reservationStatus(row: DatabaseRow): ReservationStatus {
  const status = text(row, "status");
  if (
    status !== "pending_payment" &&
    status !== "reserved" &&
    status !== "occupied" &&
    status !== "completed" &&
    status !== "cancelled"
  ) {
    throw new Error(`Reservation has an invalid status "${status}".`);
  }
  return status;
}

function paymentStatus(row: DatabaseRow): PaymentStatus {
  const status = text(row, "payment_status");
  if (
    status !== "pending" &&
    status !== "approved" &&
    status !== "rejected" &&
    status !== "expired" &&
    status !== "refunded" &&
    status !== "partially_refunded"
  ) {
    throw new Error(`Reservation has an invalid payment status "${status}".`);
  }
  return status;
}

function paymentMethod(row: DatabaseRow): PaymentMethod | null {
  const value = nullableText(row, "payment_method");
  if (value === null) return null;
  if (value !== "mercadopago" && value !== "transfer" && value !== "cash") {
    throw new Error(`Reservation has an invalid payment method "${value}".`);
  }
  return value;
}

function boxSide(row: DatabaseRow): "A" | "B" {
  const side = text(row, "side");
  if (side !== "A" && side !== "B") {
    throw new Error(`PC box has an invalid side "${side}".`);
  }
  return side;
}

function statusToSlotState(status: ReservationStatus): SlotState {
  switch (status) {
    case "pending_payment":
      return "pending_payment";
    case "reserved":
      return "reserved";
    case "occupied":
      return "occupied";
    case "completed":
      return "completed";
    case "cancelled":
      return "available";
  }
}

type MaintenanceWindow = { start: number; end: number };

type Settings = {
  openingTime: string;
  closingTime: string;
  slotDurationMinutes: number;
  transferAlias: string;
};

export async function loadSettings(db: DatabaseClient): Promise<Settings> {
  const result = await db.execute(
    `SELECT opening_time, closing_time, slot_duration_minutes, transfer_alias
     FROM site_settings WHERE id = 1`
  );
  const row = result.rows[0];
  if (!row) {
    throw new Error("Missing required NAC site settings in the database.");
  }
  return {
    openingTime: text(row, "opening_time"),
    closingTime: text(row, "closing_time"),
    slotDurationMinutes: integer(row, "slot_duration_minutes"),
    transferAlias: nullableText(row, "transfer_alias") ?? "",
  };
}

type Notice = { date: string; start: string; end: string };

async function loadMaintenance(db: DatabaseClient, dates: readonly string[]): Promise<{
  windowsByBox: Map<string, MaintenanceWindow[]>;
  notices: Notice[];
}> {
  if (dates.length === 0) {
    return { windowsByBox: new Map(), notices: [] };
  }
  const placeholders = dates.map(() => "?").join(", ");
  const [header, links] = await Promise.all([
    db.execute(
      `SELECT id, date, start_time, end_time FROM box_maintenance WHERE date IN (${placeholders})`,
      [...dates]
    ),
    db.execute("SELECT maintenance_id, box_id FROM maintenance_boxes"),
  ]);

  const noticeById = new Map<string, Notice>();
  const notices: Notice[] = [];
  for (const row of header.rows) {
    const notice = {
      date: text(row, "date"),
      start: text(row, "start_time"),
      end: text(row, "end_time"),
    };
    noticeById.set(text(row, "id"), notice);
    notices.push(notice);
  }

  const windowsByBox = new Map<string, MaintenanceWindow[]>();
  for (const row of links.rows) {
    const notice = noticeById.get(text(row, "maintenance_id"));
    if (!notice) continue;
    const boxId = text(row, "box_id");
    const windows = windowsByBox.get(boxId) ?? [];
    windows.push({ start: minutesFromTime(notice.start), end: minutesFromTime(notice.end) });
    windowsByBox.set(boxId, windows);
  }
  return { windowsByBox, notices };
}

/**
 * Authoritative server-side availability for one calendar date. Slots claimed by
 * internal or overnight reservations still block, but this DTO exposes neither
 * reservation ids nor any player/organizer identity.
 */
export async function getAvailability(db: DatabaseClient, date: string): Promise<Availability> {
  const [settings, boxResult, slotResult] = await Promise.all([
    loadSettings(db),
    db.execute("SELECT id, side, number FROM pc_boxes ORDER BY side, number"),
    db.execute(
      `SELECT s.box_id, s.slot_start, r.status
       FROM reservation_slots s
       JOIN reservations r ON r.id = s.reservation_id
       WHERE s.date = ?`,
      [date]
    ),
  ]);
  const { windowsByBox } = await loadMaintenance(db, [date]);

  const claimed = new Map<string, SlotState>();
  for (const row of slotResult.rows) {
    claimed.set(
      `${text(row, "box_id")}|${text(row, "slot_start")}`,
      statusToSlotState(reservationStatus(row))
    );
  }

  const grid = buildTimeGrid(settings.openingTime, settings.closingTime, settings.slotDurationMinutes);
  const boxes: AvailabilityBox[] = boxResult.rows.map((row) => {
    const id = text(row, "id");
    const windows = windowsByBox.get(id) ?? [];
    const slots: AvailabilitySlot[] = grid.map((start) => {
      const startMinute = minutesFromTime(start);
      const endMinute = startMinute + settings.slotDurationMinutes;
      const inMaintenance = windows.some(
        (window) => window.start < endMinute && window.end > startMinute
      );
      return {
        start,
        state: inMaintenance ? "maintenance" : claimed.get(`${id}|${start}`) ?? "available",
      };
    });
    return { id, side: boxSide(row), number: integer(row, "number"), slots };
  });

  return {
    date,
    openingTime: settings.openingTime,
    closingTime: settings.closingTime,
    slotDurationMinutes: settings.slotDurationMinutes,
    boxes,
  };
}

async function boxesByReservation(
  db: DatabaseClient,
  reservationIds: readonly string[]
): Promise<Map<string, string[]>> {
  const map = new Map<string, string[]>();
  if (reservationIds.length === 0) return map;
  const wanted = new Set(reservationIds);
  const result = await db.execute(
    "SELECT reservation_id, box_id FROM reservation_boxes ORDER BY position"
  );
  for (const row of result.rows) {
    const reservationId = text(row, "reservation_id");
    if (!wanted.has(reservationId)) continue;
    const boxes = map.get(reservationId) ?? [];
    boxes.push(text(row, "box_id"));
    map.set(reservationId, boxes);
  }
  return map;
}

async function gamesByReservation(
  db: DatabaseClient,
  reservationIds: readonly string[]
): Promise<Map<string, ReservationGame[]>> {
  const map = new Map<string, ReservationGame[]>();
  if (reservationIds.length === 0) return map;
  const wanted = new Set(reservationIds);
  const result = await db.execute(
    `SELECT rg.reservation_id, rg.game_id, rg.position, g.title, g.is_active
       FROM reservation_games rg
       JOIN games g ON g.id = rg.game_id
      ORDER BY rg.position`
  );
  for (const row of result.rows) {
    const reservationId = text(row, "reservation_id");
    if (!wanted.has(reservationId)) continue;
    const games = map.get(reservationId) ?? [];
    games.push({
      id: text(row, "game_id"),
      title: text(row, "title"),
      is_active: integer(row, "is_active"),
      position: integer(row, "position"),
    });
    map.set(reservationId, games);
  }
  return map;
}

function toPublicSummary(
  row: DatabaseRow,
  boxIds: string[],
  games: ReservationGame[]
): PublicReservationSummary {
  return {
    id: text(row, "id"),
    date: text(row, "date"),
    endDate: text(row, "end_date"),
    startTime: text(row, "start_time"),
    endTime: text(row, "end_time"),
    durationHours: integer(row, "duration_hours"),
    status: reservationStatus(row),
    paymentStatus: paymentStatus(row),
    paymentMethod: paymentMethod(row),
    boxIds,
    games,
  };
}

const PUBLIC_SAME_DAY = "visibility = 'public' AND end_date = date AND status <> 'cancelled'";

/**
 * Public reservation projection for a date range. Internal reservations and
 * reservations that cross midnight are excluded entirely (design §4 / C2).
 */
export async function getPublicReservationsForRange(
  db: DatabaseClient,
  from: string,
  to: string
): Promise<PublicReservationSummary[]> {
  const result = await db.execute(
    `SELECT id, date, end_date, start_time, end_time, duration_hours,
            status, payment_status, payment_method
     FROM reservations
     WHERE date >= ? AND date <= ? AND ${PUBLIC_SAME_DAY}
     ORDER BY date, start_time`,
    [from, to]
  );
  const ids = result.rows.map((row) => text(row, "id"));
  const boxes = await boxesByReservation(db, ids);
  const games = await gamesByReservation(db, ids);
  return result.rows.map((row) =>
    toPublicSummary(
      row,
      boxes.get(text(row, "id")) ?? [],
      games.get(text(row, "id")) ?? []
    )
  );
}

/** Returns null for internal, overnight or cancelled reservations (public 404). */
export async function getPublicReservationById(
  db: DatabaseClient,
  id: string
): Promise<PublicReservationSummary | null> {
  const result = await db.execute(
    `SELECT id, date, end_date, start_time, end_time, duration_hours,
            status, payment_status, payment_method
     FROM reservations
     WHERE id = ? AND ${PUBLIC_SAME_DAY}`,
    [id]
  );
  const row = result.rows[0];
  if (!row) return null;
  const boxes = await boxesByReservation(db, [id]);
  const games = await gamesByReservation(db, [id]);
  return toPublicSummary(row, boxes.get(id) ?? [], games.get(id) ?? []);
}
