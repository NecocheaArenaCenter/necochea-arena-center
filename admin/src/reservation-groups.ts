import type { ReservationRow } from "./types";

// Wide window used to fetch every visible/past/future row in a single request.
export const HISTORY_FROM = "1900-01-01";
export const FUTURE_TO = "2999-12-31";

export interface ReservationBuckets {
  today: ReservationRow[];
  tomorrow: ReservationRow[];
  nextWeek: ReservationRow[];
  past: ReservationRow[];
  beyond: ReservationRow[];
}

function parseISO(iso: string): [number, number, number] {
  const [year, month, day] = iso.split("-").map(Number);
  return [year, month, day];
}

export function addDaysISO(iso: string, days: number): string {
  const [year, month, day] = parseISO(iso);
  const base = new Date(Date.UTC(year, month - 1, day));
  base.setUTCDate(base.getUTCDate() + days);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${base.getUTCFullYear()}-${pad(base.getUTCMonth() + 1)}-${pad(base.getUTCDate())}`;
}

export function bucketReservations(rows: ReservationRow[], today: string): ReservationBuckets {
  const tomorrow = addDaysISO(today, 1);
  const weekEnd = addDaysISO(today, 7);
  const buckets: ReservationBuckets = {
    today: [],
    tomorrow: [],
    nextWeek: [],
    past: [],
    beyond: [],
  };

  for (const row of rows) {
    if (row.date < today) buckets.past.push(row);
    else if (row.date === today) buckets.today.push(row);
    else if (row.date === tomorrow) buckets.tomorrow.push(row);
    else if (row.date <= weekEnd) buckets.nextWeek.push(row);
    else buckets.beyond.push(row);
  }

  return buckets;
}
