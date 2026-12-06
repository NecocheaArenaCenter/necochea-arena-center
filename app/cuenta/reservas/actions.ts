"use server";

import { revalidatePath } from "next/cache";
import { getCurrentProfile } from "@/lib/auth/session";
import { getDatabase } from "@/lib/db/client";
import {
  setPlayerAttendance,
  type AttendanceToggleState,
} from "@/lib/reservations/attendance";
import { leaveReservation } from "@/lib/reservations/leave";

export type AttendanceState = {
  ok?: boolean;
  success?: string;
  error?: string;
};

function getText(formData: FormData, key: string) {
  const value = formData.get(key);
  return typeof value === "string" ? value.trim() : "";
}

function parseAttendanceState(value: string): AttendanceToggleState | null {
  if (value === "pending" || value === "confirmed") return value;
  return null;
}

// A player can only change their own registered row. The organizer (position 0)
// is auto-confirmed and cannot be changed; guests have no account and therefore
// no attendance row. There is no time cutoff: confirming again returns the row
// to "pending". "Decline" is intentionally never offered.
export async function setAttendanceAction(
  _previousState: AttendanceState,
  formData: FormData
): Promise<AttendanceState> {
  const profile = await getCurrentProfile();
  if (!profile) {
    return { error: "Tu sesión venció. Volvé a iniciar sesión para cambiar tu asistencia." };
  }

  const reservationId = getText(formData, "reservationId");
  if (reservationId.length === 0 || reservationId.length > 100) {
    return { error: "La reserva indicada no es válida." };
  }

  const state = parseAttendanceState(getText(formData, "state"));
  if (!state) {
    return { error: "El estado de asistencia no es válido." };
  }

  try {
    const result = await setPlayerAttendance(getDatabase(), {
      reservationId,
      profileId: profile.id,
      state,
    });

    if (result.status === "not_participant") {
      return { error: "No participás de esta reserva." };
    }
    if (result.status === "organizer") {
      return { success: "El organizador figura confirmado automáticamente." };
    }
  } catch (error) {
    console.error("Could not update NAC reservation attendance.", error);
    return { error: "No se pudo guardar tu asistencia. Volvé a intentarlo." };
  }

  revalidatePath("/");
  revalidatePath("/cuenta");
  revalidatePath("/cuenta/reservas");
  return {
    ok: true,
    success:
      state === "confirmed" ? "Asistencia confirmada." : "Asistencia marcada como pendiente.",
  };
}

// Backwards-compatible alias for the previous confirm-only action. It forces
// the confirmed state and delegates to the toggle so both callers share rules.
export async function confirmAttendanceAction(
  previousState: AttendanceState,
  formData: FormData
): Promise<AttendanceState> {
  formData.set("state", "confirmed");
  return setAttendanceAction(previousState, formData);
}

export type LeaveState = {
  ok?: boolean;
  success?: string;
  error?: string;
};

// "No es mi team": a registered invitee leaves before the reservation starts.
// The box and slot claims stay (the organizer keeps the PC paid) and the
// organizer receives an in-app notice written by leaveReservation.
export async function leaveReservationAction(
  _previousState: LeaveState,
  formData: FormData
): Promise<LeaveState> {
  const profile = await getCurrentProfile();
  if (!profile) {
    return { error: "Tu sesión venció. Volvé a iniciar sesión para salir del team." };
  }

  const reservationId = getText(formData, "reservationId");
  if (reservationId.length === 0 || reservationId.length > 100) {
    return { error: "La reserva indicada no es válida." };
  }

  try {
    const result = await leaveReservation(getDatabase(), {
      reservationId,
      profileId: profile.id,
    });

    switch (result.status) {
      case "left":
        revalidatePath("/");
        revalidatePath("/cuenta");
        revalidatePath("/cuenta/reservas");
        return { ok: true, success: "Saliste del team. El organizador buscará un reemplazo." };
      case "not_participant":
        revalidatePath("/");
        revalidatePath("/cuenta");
        revalidatePath("/cuenta/reservas");
        return { ok: true, success: "Ya no formás parte de esta reserva." };
      case "organizer":
        return { error: "El organizador no puede salir de su propia reserva." };
      case "started":
        return { error: "La reserva ya comenzó; hablá con el local." };
      case "inactive":
        return { error: "Esta reserva ya no está activa." };
      case "not_found":
        return { error: "No encontramos esa reserva." };
      default:
        return { error: "No se pudo completar la acción. Volvé a intentarlo." };
    }
  } catch (error) {
    console.error("Could not leave NAC reservation.", error);
    return { error: "No se pudo salir del team. Volvé a intentarlo." };
  }
}
