import type { DatabaseClient } from "../db/driver";

export type AttendanceToggleState = "pending" | "confirmed";

export type AttendanceUpdateResult =
  | { status: "updated"; state: AttendanceToggleState }
  | { status: "organizer" }
  | { status: "not_participant" };

// Attendance belongs to a registered player row, never to a guest (profile_id
// NULL) and never to the organizer (position 0, auto-confirmed). There is no
// time cutoff: the human decision allows toggling at any time. Keeping this
// mutation free of Next.js imports makes it unit-testable against a temp DB.
export async function setPlayerAttendance(
  db: DatabaseClient,
  input: {
    reservationId: string;
    profileId: string;
    state: AttendanceToggleState;
    now?: Date;
  }
): Promise<AttendanceUpdateResult> {
  const result = await db.execute({
    sql: `SELECT rp.position, r.organizer_profile_id
          FROM reservation_players rp
          JOIN reservations r ON r.id = rp.reservation_id
          WHERE rp.reservation_id = ? AND rp.profile_id = ?
          LIMIT 1`,
    args: [input.reservationId, input.profileId],
  });
  const row = result.rows[0];
  // A missing row means this profile is not a registered participant (guests
  // have no profile_id and anonymous visitors have no session).
  if (!row) return { status: "not_participant" };

  const position = typeof row.position === "number" ? row.position : Number(row.position);
  const organizerProfileId =
    typeof row.organizer_profile_id === "string" ? row.organizer_profile_id : "";
  if (organizerProfileId === input.profileId || position === 0) {
    return { status: "organizer" };
  }

  const nowIso = (input.now ?? new Date()).toISOString();
  await db.execute({
    sql: `UPDATE reservation_players
          SET attendance_status = ?, attendance_responded_at = ?
          WHERE reservation_id = ? AND profile_id = ?`,
    // Confirming stamps the response time; returning to pending clears it so
    // the row reflects "no answer yet" again.
    args: [
      input.state,
      input.state === "confirmed" ? nowIso : null,
      input.reservationId,
      input.profileId,
    ],
  });

  return { status: "updated", state: input.state };
}
