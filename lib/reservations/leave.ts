import { randomUUID } from "node:crypto";
import type { DatabaseClient, DatabaseRow } from "../db/driver";

const TIME_ZONE = "America/Argentina/Buenos_Aires";

export type LeaveReservationResult =
  | { status: "left"; message: string }
  | { status: "organizer" }
  | { status: "not_participant" }
  | { status: "started" }
  | { status: "inactive" }
  | { status: "not_found" };

export type LeaveReservationInput = {
  reservationId: string;
  profileId: string;
  /** Injectable clock for deterministic tests. Defaults to the current time. */
  now?: Date;
};

function text(row: DatabaseRow, key: string): string {
  const value = row[key];
  if (typeof value !== "string") {
    throw new Error(`Database field "${key}" must contain text.`);
  }
  return value;
}

/**
 * Wall-clock date and time in the arena time zone. Argentina has no DST, but
 * resolving through Intl keeps the helper correct if the zone rules ever change
 * and avoids relying on a hard-coded UTC offset.
 */
function nowInBuenosAires(now: Date): { date: string; time: string } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const values: Record<string, string> = {};
  for (const part of parts) {
    if (part.type !== "literal") values[part.type] = part.value;
  }
  return {
    date: `${values.year}-${values.month}-${values.day}`,
    time: `${values.hour}:${values.minute}`,
  };
}

/** True once the arena wall clock reaches the reservation start (inclusive). */
export function reservationHasStarted(
  date: string,
  startTime: string,
  now: Date = new Date()
): boolean {
  const current = nowInBuenosAires(now);
  if (current.date !== date) return current.date > date;
  return current.time >= startTime;
}

/**
 * A registered invitee leaves the team ("No es mi team"). The reservation keeps
 * its boxes and slot claims (the organizer keeps the PC paid) but the player row
 * is removed and an organizer-facing event is recorded. Organizer, guests and
 * non-participants cannot leave; the cutoff is the reservation start.
 */
export async function leaveReservation(
  db: DatabaseClient,
  input: LeaveReservationInput
): Promise<LeaveReservationResult> {
  const reservationResult = await db.execute({
    sql: `SELECT r.organizer_profile_id, r.status, r.date, r.start_time
            FROM reservations r
           WHERE r.id = ?
           LIMIT 1`,
    args: [input.reservationId],
  });
  const reservation = reservationResult.rows[0];
  if (!reservation) return { status: "not_found" };

  const organizerProfileId = text(reservation, "organizer_profile_id");
  if (organizerProfileId === input.profileId) return { status: "organizer" };

  const status = text(reservation, "status");
  if (status === "cancelled" || status === "completed") return { status: "inactive" };

  // Idempotent: a profile that is not on the roster (already left, or never
  // invited) is a no-op rather than an error.
  const playerResult = await db.execute({
    sql: `SELECT position FROM reservation_players
           WHERE reservation_id = ? AND profile_id = ?
           LIMIT 1`,
    args: [input.reservationId, input.profileId],
  });
  if (playerResult.rows.length === 0) return { status: "not_participant" };

  if (reservationHasStarted(text(reservation, "date"), text(reservation, "start_time"), input.now)) {
    return { status: "started" };
  }

  const profileResult = await db.execute({
    sql: "SELECT username FROM profiles WHERE id = ? LIMIT 1",
    args: [input.profileId],
  });
  const nick =
    profileResult.rows.length > 0 ? text(profileResult.rows[0], "username") : input.profileId;
  const message = `El usuario ${nick} no quiere formar parte del team. Fijate que tenés un jugador menos.`;
  const nowIso = (input.now ?? new Date()).toISOString();

  const transaction = await db.transaction("write");
  try {
    await transaction.execute({
      sql: "DELETE FROM reservation_players WHERE reservation_id = ? AND profile_id = ?",
      args: [input.reservationId, input.profileId],
    });
    await transaction.execute({
      sql: `INSERT INTO reservation_events
              (id, reservation_id, type, actor_profile_id, actor_role, message, created_at, read_at)
            VALUES (?, ?, 'reservation.player_left', ?, 'player', ?, ?, NULL)`,
      args: [randomUUID(), input.reservationId, input.profileId, message, nowIso],
    });
    await transaction.commit();
  } catch (error) {
    if (!transaction.closed) await transaction.rollback();
    throw error;
  } finally {
    transaction.close();
  }

  return { status: "left", message };
}

export type OrganizerPlayerLeftNotice = {
  eventId: string;
  reservationId: string;
  message: string;
  createdAt: string;
};

/**
 * Unread "player left" notices for an organizer, newest first. This is the
 * in-app notification read model; nothing marks the events read yet, so the
 * banner persists until an explicit read flow is added.
 */
export async function getOrganizerPlayerLeftNotices(
  db: DatabaseClient,
  organizerProfileId: string
): Promise<OrganizerPlayerLeftNotice[]> {
  const result = await db.execute({
    sql: `SELECT e.id, e.reservation_id, e.message, e.created_at
            FROM reservation_events e
            JOIN reservations r ON r.id = e.reservation_id
           WHERE r.organizer_profile_id = ?
             AND e.type = 'reservation.player_left'
             AND e.read_at IS NULL
           ORDER BY e.created_at DESC`,
    args: [organizerProfileId],
  });
  return result.rows.map((row) => ({
    eventId: text(row, "id"),
    reservationId: text(row, "reservation_id"),
    message: text(row, "message"),
    createdAt: text(row, "created_at"),
  }));
}
