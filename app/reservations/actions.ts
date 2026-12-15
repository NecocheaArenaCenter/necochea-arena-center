"use server";

import { revalidatePath } from "next/cache";
import { getCurrentProfile } from "@/lib/auth/session";
import { getDatabase } from "@/lib/db/client";
import { createReservation } from "@/lib/reservations/service";
import {
  InsufficientBoxesError,
  MaintenanceConflictError,
  PaymentMethodUnavailableError,
  ServiceUnavailableError,
  SlotConflictError,
  ValidationError,
} from "@/lib/reservations/types";

export type PublicReservationInput = {
  date: string;
  startTime: string;
  durationHours: number;
  teamSize?: number;
  inviteeUsernames?: readonly string[];
  preferredBoxId?: string | null;
  gameIds?: readonly string[];
};

export type PublicReservationGame = {
  id: string;
  title: string;
  position: number;
};

export type PublicReservationDetails = {
  id: string;
  date: string;
  startTime: string;
  endTime: string;
  durationHours: number;
  status: "pending_payment";
  totalPriceArs: number;
  boxIds: string[];
  games: PublicReservationGame[];
  transferAlias: string;
  players: string[];
  warning: string | null;
};

export type PublicReservationErrorCode =
  | "unauthenticated"
  | "validation_error"
  | "payment_method_unavailable"
  | "slot_conflict"
  | "insufficient_boxes"
  | "maintenance_conflict"
  | "unavailable"
  | "internal_error";

export type PublicReservationResult =
  | {
      ok: true;
      reservation: PublicReservationDetails;
      warning: string | null;
    }
  | {
      ok: false;
      code: PublicReservationErrorCode;
      status: number;
      message: string;
    };

const MAX_PLAYERS = 6;
const MAX_GAMES = 15;
const MAX_DURATION_HOURS = 24;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;
const BOX_ID_PATTERN = /^[AB]\d{1,2}$/;

function validationError(message: string): PublicReservationResult {
  return { ok: false, code: "validation_error", status: 422, message };
}

function isValidCalendarDate(value: string): boolean {
  if (!DATE_PATTERN.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day, 12));
  return (
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day
  );
}

function rowText(row: Record<string, unknown>, key: string): string {
  const value = row[key];
  return typeof value === "string" ? value : "";
}

export async function createPublicReservationAction(
  input: PublicReservationInput
): Promise<PublicReservationResult> {
  const profile = await getCurrentProfile();
  if (!profile) {
    return {
      ok: false,
      code: "unauthenticated",
      status: 401,
      message: "Iniciá sesión con tu cuenta verificada para confirmar la reserva.",
    };
  }

  try {
    if (!input || typeof input !== "object") {
      return validationError("Los datos de la reserva no son válidos.");
    }

    const date = typeof input.date === "string" ? input.date.trim() : "";
    if (!isValidCalendarDate(date)) {
      return validationError("La fecha de la reserva no es válida.");
    }

    const startTime = typeof input.startTime === "string" ? input.startTime.trim() : "";
    if (!TIME_PATTERN.test(startTime)) {
      return validationError("La hora de inicio no es válida.");
    }

    const durationHours = typeof input.durationHours === "number" ? input.durationHours : NaN;
    if (
      !Number.isInteger(durationHours) ||
      durationHours <= 0 ||
      durationHours > MAX_DURATION_HOURS
    ) {
      return validationError("La duración debe ser un número entero de horas mayor a cero.");
    }

    const rawInvitees = input.inviteeUsernames ?? [];
    if (!Array.isArray(rawInvitees)) {
      return validationError("Los integrantes del equipo no son válidos.");
    }
    const organizerUsername = profile.username.trim().toLowerCase();
    const inviteeUsernames: string[] = [];
    for (const raw of rawInvitees) {
      if (typeof raw !== "string") {
        return validationError("Los integrantes del equipo no son válidos.");
      }
      const username = raw.trim().toLowerCase();
      if (username.length === 0) {
        return validationError("Completá el nick de cada integrante del equipo.");
      }
      if (username.length > 50) {
        return validationError("Uno de los nicks invitados no es válido.");
      }
      if (username === organizerUsername) {
        return validationError("No podés invitarte a vos mismo: el organizador ya ocupa tu lugar.");
      }
      if (inviteeUsernames.includes(username)) {
        return validationError(`El nick @${username} está repetido en el equipo.`);
      }
      inviteeUsernames.push(username);
    }

    const expectedTeamSize = inviteeUsernames.length + 1;
    if (input.teamSize !== undefined && input.teamSize !== null) {
      if (
        typeof input.teamSize !== "number" ||
        !Number.isInteger(input.teamSize) ||
        input.teamSize < 1 ||
        input.teamSize > MAX_PLAYERS
      ) {
        return validationError(`La reserva debe tener entre 1 y ${MAX_PLAYERS} jugadores.`);
      }
      if (input.teamSize !== expectedTeamSize) {
        return validationError("La cantidad de jugadores no coincide con los integrantes invitados.");
      }
    }
    if (expectedTeamSize < 1 || expectedTeamSize > MAX_PLAYERS) {
      return validationError(`La reserva debe tener entre 1 y ${MAX_PLAYERS} jugadores.`);
    }

    const rawGames = input.gameIds ?? [];
    if (!Array.isArray(rawGames)) {
      return validationError("La selección de juegos no es válida.");
    }
    const gameIds: string[] = [];
    for (const raw of rawGames) {
      if (typeof raw !== "string") {
        return validationError("Cada juego debe ser un identificador válido.");
      }
      const id = raw.trim();
      if (id.length === 0 || id.length > 100) {
        return validationError("Cada juego debe ser un identificador válido.");
      }
      if (!gameIds.includes(id)) gameIds.push(id);
    }
    if (gameIds.length > MAX_GAMES) {
      return validationError(`Como máximo se pueden elegir ${MAX_GAMES} juegos por reserva.`);
    }

    let preferredBoxId: string | null = null;
    if (input.preferredBoxId !== undefined && input.preferredBoxId !== null) {
      if (typeof input.preferredBoxId !== "string") {
        return validationError("La PC elegida no es válida.");
      }
      const trimmedBoxId = input.preferredBoxId.trim();
      if (trimmedBoxId.length > 0) {
        if (!BOX_ID_PATTERN.test(trimmedBoxId)) {
          return validationError("La PC elegida no es válida.");
        }
        preferredBoxId = trimmedBoxId;
      }
    }

    const database = getDatabase();

    if (preferredBoxId) {
      const boxResult = await database.execute({
        sql: "SELECT id FROM pc_boxes WHERE id = ?",
        args: [preferredBoxId],
      });
      if (boxResult.rows.length === 0) {
        return validationError("La PC elegida no existe.");
      }
    }

    const resolvedInvitees: Array<{ id: string; username: string }> = [];
    if (inviteeUsernames.length > 0) {
      const placeholders = inviteeUsernames.map(() => "?").join(", ");
      const inviteeResult = await database.execute({
        sql: `SELECT id, username, is_demo FROM profiles WHERE lower(username) IN (${placeholders})`,
        args: inviteeUsernames,
      });
      const byUsername = new Map<string, { id: string; username: string; isDemo: number }>();
      for (const row of inviteeResult.rows) {
        const rowRecord = row as Record<string, unknown>;
        const username = rowText(rowRecord, "username").toLowerCase();
        const id = rowText(rowRecord, "id");
        if (!username || !id) continue;
        byUsername.set(username, {
          id,
          username: rowText(rowRecord, "username"),
          isDemo: Number(rowRecord.is_demo),
        });
      }

      const seenIds = new Set<string>();
      for (const username of inviteeUsernames) {
        const invitee = byUsername.get(username);
        if (!invitee) {
          return validationError(
            `El jugador @${username} no tiene una cuenta NAC registrada.`
          );
        }
        if (invitee.isDemo !== 0) {
          return validationError(
            `El jugador @${username} no es una cuenta NAC real; no se puede invitar.`
          );
        }
        if (invitee.id === profile.id) {
          return validationError("No podés invitarte a vos mismo: el organizador ya ocupa tu lugar.");
        }
        if (seenIds.has(invitee.id)) {
          return validationError(`El nick @${username} está repetido en el equipo.`);
        }
        seenIds.add(invitee.id);
        resolvedInvitees.push({ id: invitee.id, username: invitee.username });
      }
    }

    const created = await createReservation(
      {
        organizerProfileId: profile.id,
        date,
        startTime,
        durationHours,
        playerProfileIds: resolvedInvitees.map((invitee) => invitee.id),
        preferredBoxId,
        gameIds,
        paymentMethod: "transfer",
        source: "online",
        visibility: "public",
      },
      { db: database }
    );

    const usernameById = new Map<string, string>([
      [profile.id, profile.username],
      ...resolvedInvitees.map((invitee) => [invitee.id, invitee.username] as const),
    ]);
    const players = created.playerProfileIds
      .map((profileId) => usernameById.get(profileId))
      .filter((username): username is string => Boolean(username));
    const games = [...created.games]
      .sort((left, right) => left.position - right.position)
      .map((game) => ({ id: game.id, title: game.title, position: game.position }));
    const warning = created.warning ?? null;

    revalidatePath("/");
    revalidatePath("/cuenta/reservas");
    revalidatePath("/cuenta");

    return {
      ok: true,
      reservation: {
        id: created.reservationId,
        date: created.date,
        startTime: created.startTime,
        endTime: created.endTime,
        durationHours: created.durationHours,
        status: "pending_payment",
        totalPriceArs: created.totalPriceArs,
        boxIds: created.boxIds,
        games,
        transferAlias: created.transferAlias ?? "",
        players,
        warning,
      },
      warning,
    };
  } catch (error) {
    if (error instanceof PaymentMethodUnavailableError) {
      return {
        ok: false,
        code: "payment_method_unavailable",
        status: 422,
        message:
          "La transferencia no está disponible en este momento: falta configurar el alias de transferencia en Contenido web.",
      };
    }
    if (error instanceof SlotConflictError) {
      return {
        ok: false,
        code: "slot_conflict",
        status: 409,
        message:
          "Ese horario o alguna de las PCs elegidas ya no está disponible. Actualizamos la disponibilidad: probá con otro turno o PC.",
      };
    }
    if (error instanceof InsufficientBoxesError) {
      return {
        ok: false,
        code: "insufficient_boxes",
        status: 409,
        message:
          "No hay suficientes PCs libres para ese horario y duración. Probá con menos jugadores u otro turno.",
      };
    }
    if (error instanceof MaintenanceConflictError) {
      return {
        ok: false,
        code: "maintenance_conflict",
        status: 409,
        message:
          "Una de las PCs elegidas está en mantenimiento en ese horario. Probá con otro turno o PC.",
      };
    }
    if (error instanceof ValidationError) {
      return {
        ok: false,
        code: "validation_error",
        status: 422,
        message: error.message,
      };
    }
    if (error instanceof ServiceUnavailableError) {
      return {
        ok: false,
        code: "unavailable",
        status: 503,
        message: "La base está ocupada. Reintentá en unos segundos.",
      };
    }
    console.error("Could not create public NAC reservation.", error);
    return {
      ok: false,
      code: "internal_error",
      status: 500,
      message: "No se pudo crear la reserva. Volvé a intentarlo.",
    };
  }
}
