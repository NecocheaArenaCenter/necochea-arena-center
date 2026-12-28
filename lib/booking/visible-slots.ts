export const SITE_TIME_ZONE = "America/Argentina/Buenos_Aires";

export type SiteNowParts = {
  /** Calendar date in the site timezone, formatted as YYYY-MM-DD. */
  date: string;
  /** Hours (0-23) in the site timezone. */
  hours: number;
  /** Minutes (0-59) in the site timezone. */
  minute: number;
  /** Minutes elapsed since local midnight in the site timezone. */
  minutes: number;
};

export type SlotLike = {
  start: string;
  end?: string;
};

export type VisibleSlotsOptions = {
  /** Reference instant; defaults to the current clock. */
  now?: Date | number | string;
  /** Length of each generated slot; defaults to 60 minutes. */
  slotDurationMinutes?: number;
};

const siteDateTimeFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: SITE_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

function normalizeNow(now: Date | number | string | undefined): Date {
  if (now instanceof Date) return now;
  if (now === undefined) return new Date();
  return new Date(now);
}

function normalizeDuration(slotDurationMinutes: number | undefined): number {
  if (
    typeof slotDurationMinutes !== "number" ||
    !Number.isFinite(slotDurationMinutes) ||
    slotDurationMinutes <= 0
  ) {
    return 60;
  }
  return slotDurationMinutes;
}

/** Converts an "HH:mm" wall-clock time into minutes since midnight. */
export function parseTimeToMinutes(time: string): number {
  const [hoursPart, minutesPart] = time.split(":");
  const hours = Number(hoursPart);
  const minutes = Number(minutesPart);
  if (!Number.isFinite(hours) || !Number.isFinite(minutes)) return Number.NaN;
  return hours * 60 + minutes;
}

/** Returns the end minute (since midnight) for a slot starting at "HH:mm". */
export function getSlotEndMinutes(start: string, slotDurationMinutes = 60): number {
  return parseTimeToMinutes(start) + normalizeDuration(slotDurationMinutes);
}

/** Breaks an instant into the Argentina (Buenos Aires) local date and clock. */
export function getSiteNowParts(now: Date | number | string = new Date()): SiteNowParts {
  const parts = siteDateTimeFormatter.formatToParts(normalizeNow(now));
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((item) => item.type === type)?.value ?? "";

  const year = part("year");
  const month = part("month");
  const day = part("day");
  const hours = Number(part("hour")) % 24;
  const minute = Number(part("minute"));

  return {
    date: `${year}-${month}-${day}`,
    hours,
    minute,
    minutes: hours * 60 + minute,
  };
}

/**
 * Whether a single slot is still visible/bookable for the selected date.
 *
 * - Future and past dates return true (admin can review historical days; the
 *   public site cannot open past dates).
 * - For today (Argentina), slots whose END time is at or before now are hidden,
 *   so the in-progress slot stays visible until its end (e.g. 13:00-14:00 is
 *   visible at 13:00 and 13:59, hidden at 14:00).
 */
export function isSlotVisible(
  slotStart: string,
  selectedDate: string,
  options: VisibleSlotsOptions = {}
): boolean {
  const nowParts = getSiteNowParts(options.now);
  if (selectedDate !== nowParts.date) return true;

  const endMinutes = getSlotEndMinutes(
    slotStart,
    options.slotDurationMinutes ?? 60
  );
  if (!Number.isFinite(endMinutes)) return false;
  return endMinutes > nowParts.minutes;
}

/**
 * Filters generated time slots for a selected ISO date.
 *
 * Past and future dates return all slots; today (Argentina time) hides only
 * slots whose end time is <= now. The input array is never mutated.
 */
export function filterVisibleSlots<T extends SlotLike>(
  slots: readonly T[],
  selectedDate: string,
  options: VisibleSlotsOptions = {}
): T[] {
  const nowParts = getSiteNowParts(options.now);
  if (selectedDate !== nowParts.date) return [...slots];

  const slotDurationMinutes = normalizeDuration(options.slotDurationMinutes);
  return slots.filter((slot) => {
    const endMinutes = getSlotEndMinutes(slot.start, slotDurationMinutes);
    if (!Number.isFinite(endMinutes)) return false;
    return endMinutes > nowParts.minutes;
  });
}
