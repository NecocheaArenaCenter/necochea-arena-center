"use server";

import { revalidatePath } from "next/cache";
import { getCurrentProfile } from "@/lib/auth/session";
import { getDatabase } from "@/lib/db/client";

export type AttendanceState = {
  ok?: boolean;
  success?: string;
  error?: string;
};

function getText(formData: FormData, key: string) {
  const value = formData.get(key);
  return typeof value === "string" ? value.trim() : "";
}

// A player can only confirm their own row. The organizer (position 0) is
// auto-confirmed and cannot be changed; guests have no account and therefore no
// attendance row to confirm. "Decline" is intentionally never offered.
export async function confirmAttendanceAction(
  _previousState: AttendanceState,
  formData: FormData
): Promise<AttendanceState> {
  const profile = await getCurrentProfile();
  if (!profile) {
    return { error: "Tu sesión venció. Volvé a iniciar sesión para confirmar." };
  }

  const reservationId = getText(formData, "reservationId");
  if (reservationId.length === 0 || reservationId.length > 100) {
    return { error: "La reserva indicada no es válida." };
  }

  try {
    const database = getDatabase();
    const result = await database.execute({
      sql: `SELECT rp.position, r.organizer_profile_id
            FROM reservation_players rp
            JOIN reservations r ON r.id = rp.reservation_id
            WHERE rp.reservation_id = ? AND rp.profile_id = ?
            LIMIT 1`,
      args: [reservationId, profile.id],
    });
    const row = result.rows[0];
    if (!row) {
      return { error: "No participás de esta reserva." };
    }

    const position = typeof row.position === "number" ? row.position : Number(row.position);
    const organizerProfileId =
      typeof row.organizer_profile_id === "string" ? row.organizer_profile_id : "";
    if (organizerProfileId === profile.id || position === 0) {
      return { success: "El organizador ya figura como confirmado." };
    }

    await database.execute({
      sql: `UPDATE reservation_players
            SET attendance_status = 'confirmed', attendance_responded_at = ?
            WHERE reservation_id = ? AND profile_id = ? AND attendance_status <> 'confirmed'`,
      args: [new Date().toISOString(), reservationId, profile.id],
    });
  } catch (error) {
    console.error("Could not confirm NAC reservation attendance.", error);
    return { error: "No se pudo confirmar tu asistencia. Volvé a intentarlo." };
  }

  revalidatePath("/");
  revalidatePath("/cuenta");
  revalidatePath("/cuenta/reservas");
  return { ok: true, success: "Asistencia confirmada." };
}
