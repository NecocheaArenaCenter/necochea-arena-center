import type { BoxInfo, ReservationRow, ReservationStatus } from "./types";

/**
 * F41 admin calendar helpers: pure date/time maths with ISO YYYY-MM-DD strings,
 * UTC-safe day arithmetic and Argentina timezone semantics for "today".
 */

export const ARGENTINA_TZ = "America/Argentina/Buenos_Aires";
// Dom-Sab, matching the public calendar and the admin locale.
export const WEEKDAYS = ["Dom", "Lun", "Mar", "Mi\u00e9", "Jue", "Vie", "S\u00e1b"] as const;

export function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

export function parseISO(iso: string): [number, number, number] {
  const [year, month, day] = iso.split("-").map(Number);
  return [year, month, day];
}

export function formatISO(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, "0")}-${pad2(month)}-${pad2(day)}`;
}

export function isCalendarISO(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = parseISO(value);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return (
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day
  );
}

/** "Today" in Argentina (America/Argentina/Buenos_Aires), never UTC-shifted. */
export function todayArgentinaISO(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: ARGENTINA_TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const pick = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return `${pick("year")}-${pick("month")}-${pick("day")}`;
}

/** UTC-safe day arithmetic on an ISO calendar date. */
export function addDaysISO(iso: string, days: number): string {
  const [year, month, day] = parseISO(iso);
  const shifted = new Date(Date.UTC(year, month - 1, day + days));
  return formatISO(shifted.getUTCFullYear(), shifted.getUTCMonth() + 1, shifted.getUTCDate());
}

export function monthStartISO(dateISO: string): string {
  return `${dateISO.slice(0, 7)}-01`;
}

export function monthEndISO(monthISO: string): string {
  const [year, month] = parseISO(monthISO);
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return formatISO(year, month, lastDay);
}

export function shiftMonthISO(monthISO: string, offset: number): string {
  const [year, month] = parseISO(monthISO);
  const shifted = new Date(Date.UTC(year, month - 1 + offset, 1));
  return formatISO(shifted.getUTCFullYear(), shifted.getUTCMonth() + 1, 1);
}

/** Month grid (Dom-Sab) with null cells for padding before/after the month. */
export function monthCells(monthISO: string): Array<string | null> {
  const [year, month] = parseISO(monthISO);
  const totalDays = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const leading = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  const cells: Array<string | null> = Array.from({ length: leading }, () => null);
  for (let day = 1; day <= totalDays; day += 1) {
    cells.push(formatISO(year, month, day));
  }
  while (cells.length % 7 !== 0) cells.push(null);
  return cells;
}

export function monthLabel(monthISO: string): string {
  const [year, month] = parseISO(monthISO);
  const label = new Intl.DateTimeFormat("es-AR", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(year, month - 1, 1, 12)));
  return label.charAt(0).toUpperCase() + label.slice(1);
}

/** Move the visible month keeping the selected day-of-month, clamped to the month. */
export function shiftMonthKeepingDay(
  monthISO: string,
  selectedDate: string,
  offset: number
): { month: string; selectedDate: string } {
  const month = shiftMonthISO(monthISO, offset);
  const wantedDay = Number(selectedDate.slice(8, 10)) || 1;
  const [year, monthNumber] = parseISO(month);
  const lastDay = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
  const day = Math.min(Math.max(wantedDay, 1), lastDay);
  return { month, selectedDate: formatISO(year, monthNumber, day) };
}

export function timeToMinutes(time: string): number {
  const [hours, minutes] = time.split(":").map(Number);
  if (!Number.isFinite(hours) || !Number.isFinite(minutes)) return Number.NaN;
  return hours * 60 + minutes;
}

export function minutesToTime(totalMinutes: number): string {
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return `${pad2(hours)}:${pad2(minutes)}`;
}

export interface TimeSlot {
  start: string;
  end: string;
  startMin: number;
  endMin: number;
}

/** Slots from opening to closing using the configured slot duration. */
export function buildTimeSlots(
  openingTime: string,
  closingTime: string,
  slotDurationMinutes: number
): TimeSlot[] {
  const opening = timeToMinutes(openingTime);
  const closing = timeToMinutes(closingTime);
  const duration = Number(slotDurationMinutes);
  if (
    !Number.isFinite(opening) ||
    !Number.isFinite(closing) ||
    !Number.isFinite(duration) ||
    duration <= 0 ||
    closing <= opening
  ) {
    return [];
  }
  const slots: TimeSlot[] = [];
  for (let start = opening; start + duration <= closing; start += duration) {
    slots.push({
      start: minutesToTime(start),
      end: minutesToTime(start + duration),
      startMin: start,
      endMin: start + duration,
    });
  }
  return slots;
}

/**
 * End minute for a reservation/maintenance window on its start day. Windows
 * that cross midnight (end <= start) occupy the rest of their start day.
 */
export function windowEndMinutes(startTime: string, endTime: string): number {
  const start = timeToMinutes(startTime);
  const end = timeToMinutes(endTime);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return start;
  return end <= start ? 24 * 60 : end;
}

export function overlapsWindow(
  slotStart: string,
  slotEnd: string,
  windowStart: string,
  windowEnd: string
): boolean {
  const start = timeToMinutes(slotStart);
  const end = timeToMinutes(slotEnd);
  const windowStartMin = timeToMinutes(windowStart);
  const windowEndMin = windowEndMinutes(windowStart, windowEnd);
  return start < windowEndMin && end > windowStartMin;
}

export function crossesMidnight(row: {
  date: string;
  end_date?: string | null;
  start_time?: string;
  end_time: string;
}): boolean {
  if (row.end_date && row.end_date !== row.date) return true;
  if (row.start_time) {
    const start = timeToMinutes(row.start_time);
    const end = timeToMinutes(row.end_time);
    if (Number.isFinite(start) && Number.isFinite(end) && end < start) return true;
  }
  return false;
}

export type CalendarCellStatus = "free" | "maintenance" | ReservationStatus;

export interface CalendarCell {
  status: CalendarCellStatus;
  reservationId: string | null;
  organizer: string | null;
}

export const CELL_STATUS_LABELS: Record<CalendarCellStatus, string> = {
  free: "Libre",
  maintenance: "Mantenimiento",
  pending_payment: "Pendiente de pago",
  reserved: "Reservada",
  occupied: "Ocupada",
  completed: "Completada",
  cancelled: "Cancelada",
};

/** Read-only cell resolution: maintenance first, then non-cancelled windows. */
export function resolveBoxSlot(slot: TimeSlot, box: BoxInfo): CalendarCell {
  const maintenance = box.maintenance.find((window) =>
    overlapsWindow(slot.start, slot.end, window.start_time, window.end_time)
  );
  if (maintenance) {
    return { status: "maintenance", reservationId: null, organizer: null };
  }
  const occupied = box.windows.find(
    (window) =>
      window.status !== "cancelled" &&
      overlapsWindow(slot.start, slot.end, window.start_time, window.end_time)
  );
  if (occupied) {
    return {
      status: occupied.status,
      reservationId: occupied.reservation_id,
      organizer: occupied.organizer,
    };
  }
  return { status: "free", reservationId: null, organizer: null };
}

/**
 * Full day cell: occupancy/maintenance comes from /api/boxes; a cancelled
 * reservation only paints a muted overlay on otherwise free cells and never
 * occupies a PC.
 */
export function resolveDayCell(
  slot: TimeSlot,
  box: BoxInfo,
  rows: readonly ReservationRow[]
): CalendarCell {
  const base = resolveBoxSlot(slot, box);
  if (base.status !== "free") return base;
  const cancelled = rows.find(
    (row) =>
      row.status === "cancelled" &&
      row.boxes.includes(box.id) &&
      overlapsWindow(slot.start, slot.end, row.start_time, row.end_time)
  );
  if (cancelled) {
    return {
      status: "cancelled",
      reservationId: cancelled.id,
      organizer: cancelled.organizer,
    };
  }
  return base;
}
export interface DayActivityCount {
  active: number;
  cancelled: number;
}

/** Count reservations per start date; cancelled rows never count as activity. */
export function countReservationsByDate(
  rows: readonly ReservationRow[]
): Record<string, DayActivityCount> {
  const counts: Record<string, DayActivityCount> = {};
  for (const row of rows) {
    const entry = counts[row.date] ?? { active: 0, cancelled: 0 };
    if (row.status === "cancelled") entry.cancelled += 1;
    else entry.active += 1;
    counts[row.date] = entry;
  }
  return counts;
}

/** Reservations for one start date, sorted by start/end time. */
export function reservationsForDate(
  rows: readonly ReservationRow[],
  date: string
): ReservationRow[] {
  return rows
    .filter((row) => row.date === date)
    .slice()
    .sort((left, right) => {
      if (left.start_time !== right.start_time) {
        return left.start_time < right.start_time ? -1 : 1;
      }
      if (left.end_time !== right.end_time) return left.end_time < right.end_time ? -1 : 1;
      return left.organizer.localeCompare(right.organizer);
    });
}