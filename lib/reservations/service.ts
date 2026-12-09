import { randomUUID } from "node:crypto";
import type { DatabaseClient, DatabaseRow, DatabaseTransaction } from "../db/driver";
import { databaseErrorKind, isReservationSlotConflict } from "../db/errors";
import { loadSettings } from "./read";
import { allocateBoxes } from "./allocation.mjs";
import {
  InsufficientBoxesError,
  MaintenanceConflictError,
  PaymentMethodUnavailableError,
  ReservationError,
  ServiceUnavailableError,
  SlotConflictError,
  ValidationError,
  type CreateReservationInput,
  type CreateReservationResult,
  type PaymentMethod,
  type ReservationGame,
  type ReservationSource,
  type ReservationVisibility,
  type SlotConflict,
} from "./types";
import { stubMercadoPagoGateway, type MercadoPagoGateway } from "../payments/mercadopago";

export type CreateReservationDeps = {
  db: DatabaseClient;
  gateway?: MercadoPagoGateway;
};

const TIME_ZONE = "America/Argentina/Buenos_Aires";
const MAX_PLAYERS = 6;
const MAX_GAMES = 15;

type SlotPair = { date: string; time: string };

function textValue(row: DatabaseRow, key: string): string {
  const value = row[key];
  if (typeof value !== "string") throw new Error(`Database field "${key}" must contain text.`);
  return value;
}

function integerValue(row: DatabaseRow, key: string): number {
  const value = row[key];
  if (typeof value === "number") return value;
  if (typeof value === "bigint") return Number(value);
  throw new Error(`Database field "${key}" must contain a number.`);
}

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

function minutesFromTime(time: string): number {
  const [hours, minutes] = time.split(":").map(Number);
  return hours * 60 + minutes;
}

function shiftDateTime(date: string, time: string, deltaMinutes: number): { date: string; time: string } {
  const [year, month, day] = date.split("-").map(Number);
  const [hours, minutes] = time.split(":").map(Number);
  const base = Date.UTC(year, month - 1, day, hours, minutes) + deltaMinutes * 60_000;
  const shifted = new Date(base);
  return {
    date: `${shifted.getUTCFullYear()}-${pad(shifted.getUTCMonth() + 1)}-${pad(shifted.getUTCDate())}`,
    time: `${pad(shifted.getUTCHours())}:${pad(shifted.getUTCMinutes())}`,
  };
}

function todayInTimeZone(now: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

function normalizePlayers(organizerProfileId: string, playerProfileIds: readonly string[]): string[] {
  const ordered: string[] = [];
  const seen = new Set<string>();
  const push = (id: string) => {
    if (typeof id !== "string" || id.length === 0 || seen.has(id)) return;
    seen.add(id);
    ordered.push(id);
  };
  push(organizerProfileId);
  for (const id of playerProfileIds) push(id);
  return ordered;
}

function normalizeGameIds(value: readonly string[] | undefined): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) {
    throw new ValidationError("La selección de juegos debe ser una lista.");
  }
  const ordered: string[] = [];
  const seen = new Set<string>();
  for (const raw of value) {
    if (typeof raw !== "string") {
      throw new ValidationError("Cada juego debe ser un identificador válido.");
    }
    const id = raw.trim();
    if (id.length === 0) {
      throw new ValidationError("Cada juego debe ser un identificador válido.");
    }
    if (seen.has(id)) continue;
    seen.add(id);
    ordered.push(id);
  }
  if (ordered.length > MAX_GAMES) {
    throw new ValidationError(`Como máximo se pueden elegir ${MAX_GAMES} juegos por reserva.`);
  }
  return ordered;
}

async function loadReservationGames(
  db: DatabaseClient | DatabaseTransaction,
  gameIds: readonly string[],
  requireActive: boolean,
  allowArchivedIds?: ReadonlySet<string>
): Promise<ReservationGame[]> {
  if (gameIds.length === 0) return [];
  const placeholders = gameIds.map(() => "?").join(", ");
  const result = await db.execute(
    `SELECT id, title, is_active FROM games WHERE id IN (${placeholders})`,
    [...gameIds]
  );
  const byId = new Map<string, DatabaseRow>();
  for (const row of result.rows) byId.set(textValue(row, "id"), row);
  return gameIds.map((id, position) => {
    const row = byId.get(id);
    if (!row) throw new ValidationError(`El juego "${id}" no existe.`);
    const isActive = integerValue(row, "is_active");
    if (requireActive && isActive !== 1 && !allowArchivedIds?.has(id)) {
      throw new ValidationError(`El juego "${id}" está archivado y no puede seleccionarse.`);
    }
    return { id, title: textValue(row, "title"), is_active: isActive, position };
  });
}

function validateShape(input: CreateReservationInput): void {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date)) {
    throw new ValidationError("La fecha debe tener formato YYYY-MM-DD.");
  }
  if (!/^\d{2}:\d{2}$/.test(input.startTime)) {
    throw new ValidationError("La hora de inicio debe tener formato HH:mm.");
  }
  if (!Number.isInteger(input.durationHours) || input.durationHours <= 0) {
    throw new ValidationError("La duración debe ser un número entero de horas mayor a cero.");
  }
}

async function assertProfiles(
  db: DatabaseClient,
  profileIds: readonly string[],
  requireRealAccounts: boolean
): Promise<void> {
  const placeholders = profileIds.map(() => "?").join(", ");
  const result = await db.execute(
    `SELECT id, is_demo FROM profiles WHERE id IN (${placeholders})`,
    [...profileIds]
  );
  const demoById = new Map<string, number>();
  for (const row of result.rows) {
    demoById.set(textValue(row, "id"), integerValue(row, "is_demo"));
  }
  for (const id of profileIds) {
    const isDemo = demoById.get(id);
    if (isDemo === undefined) {
      throw new ValidationError(`El perfil "${id}" no existe.`);
    }
    if (requireRealAccounts && isDemo !== 0) {
      throw new ValidationError("Todos los jugadores deben ser cuentas NAC registradas.");
    }
  }
}

async function maintenanceRows(
  db: DatabaseClient | DatabaseTransaction,
  dates: readonly string[]
): Promise<Array<{ date: string; boxId: string; start: number; end: number }>> {
  if (dates.length === 0) return [];
  const placeholders = dates.map(() => "?").join(", ");
  const result = await db.execute(
    `SELECT m.date, mb.box_id, m.start_time, m.end_time
     FROM box_maintenance m
     JOIN maintenance_boxes mb ON mb.maintenance_id = m.id
     WHERE m.date IN (${placeholders})`,
    [...dates]
  );
  return result.rows.map((row) => ({
    date: textValue(row, "date"),
    boxId: textValue(row, "box_id"),
    start: minutesFromTime(textValue(row, "start_time")),
    end: minutesFromTime(textValue(row, "end_time")),
  }));
}

function overlapsMaintenance(
  windows: ReadonlyArray<{ date: string; boxId: string; start: number; end: number }>,
  boxId: string,
  slot: SlotPair,
  slotDurationMinutes: number
): boolean {
  const start = minutesFromTime(slot.time);
  const end = start + slotDurationMinutes;
  return windows.some(
    (window) =>
      window.boxId === boxId && window.date === slot.date && window.start < end && window.end > start
  );
}

async function selectBoxes(
  db: DatabaseClient,
  boxes: ReadonlyArray<{ id: string; side: "A" | "B"; number: number }>,
  slots: readonly SlotPair[],
  playerCount: number,
  preferredBoxId: string | null | undefined,
  slotDurationMinutes: number
): Promise<{ boxIds: string[]; contiguous: boolean; warning: string | null }> {
  const dates = Array.from(new Set(slots.map((slot) => slot.date)));
  const times = Array.from(new Set(slots.map((slot) => slot.time)));

  const claimed = new Set<string>();
  if (dates.length > 0 && times.length > 0) {
    const datePlaceholders = dates.map(() => "?").join(", ");
    const timePlaceholders = times.map(() => "?").join(", ");
    const result = await db.execute(
      `SELECT date, box_id, slot_start FROM reservation_slots
       WHERE date IN (${datePlaceholders}) AND slot_start IN (${timePlaceholders})`,
      [...dates, ...times]
    );
    for (const row of result.rows) {
      claimed.add(
        `${textValue(row, "date")}|${textValue(row, "box_id")}|${textValue(row, "slot_start")}`
      );
    }
  }

  const windows = await maintenanceRows(db, dates);
  const isFree = (boxId: string) =>
    slots.every(
      (slot) =>
        !claimed.has(`${slot.date}|${boxId}|${slot.time}`) &&
        !overlapsMaintenance(windows, boxId, slot, slotDurationMinutes)
    );

  const free = boxes.filter((box) => isFree(box.id));
  if (free.length < playerCount) {
    throw new InsufficientBoxesError(undefined, {
      requested: playerCount,
      available: free.length,
    });
  }

  // Delegate ordering to the shared allocator so the public service and the
  // admin produce the same contiguous-first allocation (and the same warning).
  const allocation = allocateBoxes({
    freeBoxes: free,
    teamSize: playerCount,
    preferredBoxId: preferredBoxId ?? null,
  });
  return {
    boxIds: allocation.boxes,
    contiguous: allocation.contiguous,
    warning: allocation.warning,
  };
}

async function assertNoMaintenance(
  tx: DatabaseTransaction,
  boxIds: readonly string[],
  slots: readonly SlotPair[],
  slotDurationMinutes: number
): Promise<void> {
  const dates = Array.from(new Set(slots.map((slot) => slot.date)));
  const windows = await maintenanceRows(tx, dates);
  for (const boxId of boxIds) {
    for (const slot of slots) {
      if (overlapsMaintenance(windows, boxId, slot, slotDurationMinutes)) {
        throw new MaintenanceConflictError(undefined, { boxId, date: slot.date, slotStart: slot.time });
      }
    }
  }
}

function translateTransactionError(error: unknown): unknown {
  if (error instanceof ReservationError) return error;
  const kind = databaseErrorKind(error);
  if (kind === "busy") return new ServiceUnavailableError();
  if (kind === "unique") {
    // The reservation_slots claim converts its own PK violation to SlotConflictError
    // before it reaches here, so a remaining unique failure is a data bug.
    return new ValidationError("Conflicto de datos al crear la reserva.");
  }
  if (kind === "foreign_key" || kind === "check" || kind === "not_null") {
    return new ValidationError("Los datos de la reserva no son válidos.");
  }
  return error;
}

async function releaseReservation(db: DatabaseClient, reservationId: string): Promise<void> {
  const transaction = await db.transaction("write");
  try {
    await transaction.execute(
      `UPDATE reservations
       SET status = 'cancelled', payment_status = 'expired', updated_at = ?
       WHERE id = ? AND status = 'pending_payment'`,
      [new Date().toISOString(), reservationId]
    );
    await transaction.execute("DELETE FROM reservation_slots WHERE reservation_id = ?", [reservationId]);
    await transaction.commit();
  } catch {
    if (!transaction.closed) await transaction.rollback();
  } finally {
    transaction.close();
  }
}

async function updatePaymentPreference(
  db: DatabaseClient,
  reservationId: string,
  preferenceId: string
): Promise<void> {
  const transaction = await db.transaction("write");
  try {
    await transaction.execute(
      "UPDATE reservations SET payment_preference_id = ?, updated_at = ? WHERE id = ?",
      [preferenceId, new Date().toISOString(), reservationId]
    );
    await transaction.commit();
  } catch (error) {
    if (!transaction.closed) await transaction.rollback();
    throw error;
  } finally {
    transaction.close();
  }
}

export async function createReservation(
  input: CreateReservationInput,
  deps: CreateReservationDeps
): Promise<CreateReservationResult> {
  const { db } = deps;
  const gateway = deps.gateway ?? stubMercadoPagoGateway;
  const now = input.now ?? new Date();
  const nowIso = now.toISOString();

  const source: ReservationSource = input.source ?? "online";
  let visibility: ReservationVisibility = input.visibility ?? "public";
  if (source === "online") {
    if (visibility !== "public") {
      throw new ValidationError("El sitio público no puede crear reservas internas.");
    }
    visibility = "public";
  }

  const method: PaymentMethod = input.paymentMethod;
  if (method !== "mercadopago" && method !== "transfer" && method !== "cash") {
    throw new ValidationError("Método de pago inválido.");
  }
  if (source === "online" && method === "cash") {
    throw new ValidationError("El sitio público no puede registrar pagos en efectivo.");
  }

  const settings = await loadSettings(db);
  if (method === "transfer" && settings.transferAlias.trim().length === 0) {
    throw new PaymentMethodUnavailableError();
  }

  validateShape(input);
  if (source === "online" && input.date < todayInTimeZone(now)) {
    throw new ValidationError("La fecha no puede ser anterior a hoy.");
  }

  const slotDurationMinutes = settings.slotDurationMinutes;
  const totalMinutes = input.durationHours * 60;
  if (totalMinutes % slotDurationMinutes !== 0) {
    throw new ValidationError("La duración no se alinea con la grilla de turnos.");
  }

  const openingMinute = minutesFromTime(settings.openingTime);
  const closingMinute = minutesFromTime(settings.closingTime);
  const startMinute = minutesFromTime(input.startTime);
  if (startMinute < openingMinute || startMinute >= closingMinute) {
    throw new ValidationError("El horario de inicio está fuera del horario de atención.");
  }
  if ((startMinute - openingMinute) % slotDurationMinutes !== 0) {
    throw new ValidationError("El horario de inicio no cae en la grilla de turnos.");
  }

  const end = shiftDateTime(input.date, input.startTime, totalMinutes);
  if (source === "online" && end.date !== input.date) {
    throw new ValidationError("La reserva pública no puede cruzar medianoche.");
  }
  if (end.date === input.date && minutesFromTime(end.time) > closingMinute) {
    throw new ValidationError("La reserva termina después del horario de cierre.");
  }
  if (input.endDate && input.endDate !== end.date) {
    throw new ValidationError("La fecha de fin no coincide con la duración indicada.");
  }
  const endDate = end.date;

  const gameIds = normalizeGameIds(input.gameIds);
  const players = normalizePlayers(input.organizerProfileId, input.playerProfileIds);
  if (players.length < 1 || players.length > MAX_PLAYERS) {
    throw new ValidationError(`La reserva debe tener entre 1 y ${MAX_PLAYERS} jugadores.`);
  }
  await assertProfiles(db, players, source === "online");

  const slots: SlotPair[] = [];
  for (let index = 0; index < totalMinutes / slotDurationMinutes; index += 1) {
    const shifted = shiftDateTime(input.date, input.startTime, index * slotDurationMinutes);
    slots.push({ date: shifted.date, time: shifted.time });
  }

  const boxResult = await db.execute("SELECT id, side, number FROM pc_boxes ORDER BY side, number");
  const boxes: Array<{ id: string; side: "A" | "B"; number: number }> = boxResult.rows.map((row) => {
    const side = textValue(row, "side");
    if (side !== "A" && side !== "B") throw new Error(`PC box has an invalid side "${side}".`);
    return { id: textValue(row, "id"), side, number: integerValue(row, "number") };
  });
  const allocation = await selectBoxes(
    db,
    boxes,
    slots,
    players.length,
    input.preferredBoxId,
    slotDurationMinutes
  );
  const boxIds = allocation.boxIds;

  const reservationId = randomUUID();
  const conflicts: SlotConflict[] = slots.flatMap((slot) =>
    boxIds.map((boxId) => ({ date: slot.date, boxId, slotStart: slot.time }))
  );

  let pricing: { hourlyPriceArs: number; totalPriceArs: number } | null = null;
  let selectedGames: ReservationGame[] = [];
  const transaction = await db.transaction("write");
  try {
    await assertNoMaintenance(transaction, boxIds, slots, slotDurationMinutes);

    const tierResult = await transaction.execute(
      "SELECT hourly_price_ars FROM pricing_tiers WHERE player_count = ?",
      [players.length]
    );
    const tier = tierResult.rows[0];
    if (!tier) {
      throw new ValidationError("No hay tarifa configurada para esa cantidad de jugadores.");
    }
    const hourlyPriceArs = integerValue(tier, "hourly_price_ars");
    const totalPriceArs = hourlyPriceArs * input.durationHours;
    pricing = { hourlyPriceArs, totalPriceArs };

    await transaction.execute(
      `INSERT INTO reservations (
         id, date, end_date, start_time, end_time, duration_hours, organizer_profile_id, status,
         payment_method, payment_status, visibility, hourly_price_ars, total_price_ars,
         extras_total_ars, final_amount_ars, payment_preference_id, confirmed_by, confirmed_at,
         confirmation_source, proof_reference, notes, source, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending_payment', ?, 'pending', ?, ?, ?, 0, NULL, NULL,
                 NULL, NULL, NULL, NULL, NULL, ?, ?, ?)`,
      [
        reservationId,
        input.date,
        endDate,
        input.startTime,
        end.time,
        input.durationHours,
        input.organizerProfileId,
        method,
        visibility,
        hourlyPriceArs,
        totalPriceArs,
        source,
        nowIso,
        nowIso,
      ]
    );

    for (const [position, profileId] of players.entries()) {
      await transaction.execute(
        "INSERT INTO reservation_players (reservation_id, profile_id, position) VALUES (?, ?, ?)",
        [reservationId, profileId, position]
      );
    }

    for (const [position, boxId] of boxIds.entries()) {
      await transaction.execute(
        "INSERT INTO reservation_boxes (reservation_id, box_id, position) VALUES (?, ?, ?)",
        [reservationId, boxId, position]
      );
    }

    selectedGames = await loadReservationGames(transaction, gameIds, true);
    for (const game of selectedGames) {
      await transaction.execute(
        `INSERT INTO reservation_games (reservation_id, game_id, position, created_at)
         VALUES (?, ?, ?, ?)`,
        [reservationId, game.id, game.position, nowIso]
      );
    }

    // The claim is the last step: any primary-key violation aborts the whole hold.
    try {
      for (const boxId of boxIds) {
        for (const slot of slots) {
          await transaction.execute(
            "INSERT INTO reservation_slots (date, box_id, slot_start, reservation_id) VALUES (?, ?, ?, ?)",
            [slot.date, boxId, slot.time, reservationId]
          );
        }
      }
    } catch (error) {
      if (isReservationSlotConflict(error)) {
        throw new SlotConflictError(conflicts);
      }
      throw error;
    }

    await transaction.commit();
  } catch (error) {
    if (!transaction.closed) await transaction.rollback();
    throw translateTransactionError(error);
  } finally {
    transaction.close();
  }

  if (!pricing) {
    throw new Error("La reserva se creó sin snapshot de precio.");
  }
  const { hourlyPriceArs, totalPriceArs } = pricing;

  if (method === "mercadopago") {
    try {
      const preference = await gateway.createPreference({
        reservationId,
        externalReference: reservationId,
        amountArs: totalPriceArs,
        description: `Necochea Arena Center - reserva ${reservationId}`,
      });
      await updatePaymentPreference(db, reservationId, preference.preferenceId);
      return {
        reservationId,
        date: input.date,
        endDate,
        startTime: input.startTime,
        endTime: end.time,
        durationHours: input.durationHours,
        status: "pending_payment",
        paymentStatus: "pending",
        paymentMethod: method,
        visibility,
        organizerProfileId: input.organizerProfileId,
        playerProfileIds: players,
        boxIds,
        games: selectedGames,
        hourlyPriceArs,
        totalPriceArs,
        initPoint: preference.initPoint,
      };
    } catch {
      await releaseReservation(db, reservationId);
      throw new ServiceUnavailableError("No se pudo iniciar el pago; la reserva fue cancelada.");
    }
  }

  return {
    reservationId,
    date: input.date,
    endDate,
    startTime: input.startTime,
    endTime: end.time,
    durationHours: input.durationHours,
    status: "pending_payment",
    paymentStatus: "pending",
    paymentMethod: method,
    visibility,
    organizerProfileId: input.organizerProfileId,
    playerProfileIds: players,
    boxIds,
    games: selectedGames,
    contiguous: allocation.contiguous,
    warning: allocation.warning,
    hourlyPriceArs,
    totalPriceArs,
    transferAlias: method === "transfer" ? settings.transferAlias : undefined,
  };
}

export type UpdateReservationGamesDeps = {
  db: DatabaseClient;
  now?: Date;
};

/**
 * Replaces the ordered game selection of an existing reservation in one
 * transaction. Position 0 is the primary game. A change of primary is recorded
 * as a reservation event so the future PC preload contract has an audit trail.
 */
export async function updateReservationGames(
  reservationId: string,
  gameIds: readonly string[] | undefined,
  deps: UpdateReservationGamesDeps
): Promise<ReservationGame[]> {
  const normalized = normalizeGameIds(gameIds);
  const nowIso = (deps.now ?? new Date()).toISOString();
  const transaction = await deps.db.transaction("write");
  try {
    const reservation = await transaction.execute(
      "SELECT id, status FROM reservations WHERE id = ?",
      [reservationId]
    );
    if (!reservation.rows[0]) {
      throw new ValidationError(`La reserva "${reservationId}" no existe.`);
    }
    const currentStatus = textValue(reservation.rows[0], "status");
    if (currentStatus === "cancelled" || currentStatus === "completed") {
      throw new ValidationError(
        "No se pueden editar los juegos de una reserva cancelada o completada."
      );
    }
    const previous = await transaction.execute(
      "SELECT game_id, position FROM reservation_games WHERE reservation_id = ? ORDER BY position",
      [reservationId]
    );
    const previousPrimary =
      previous.rows.length > 0 ? textValue(previous.rows[0], "game_id") : null;
    const previousIds = new Set<string>(
      previous.rows.map((row) => textValue(row, "game_id"))
    );
    const games = await loadReservationGames(transaction, normalized, true, previousIds);

    await transaction.execute("DELETE FROM reservation_games WHERE reservation_id = ?", [
      reservationId,
    ]);
    for (const game of games) {
      await transaction.execute(
        `INSERT INTO reservation_games (reservation_id, game_id, position, created_at)
         VALUES (?, ?, ?, ?)`,
        [reservationId, game.id, game.position, nowIso]
      );
    }

    const nextPrimary = games.length > 0 ? games[0].id : null;
    if ((previousPrimary ?? "") !== (nextPrimary ?? "")) {
      await transaction.execute(
        `INSERT INTO reservation_events
           (id, reservation_id, type, actor_profile_id, actor_role, message, created_at, read_at)
         VALUES (?, ?, 'reservation.primary_game_changed', NULL, NULL, ?, ?, NULL)`,
        [
          randomUUID(),
          reservationId,
          `Juego primario: ${previousPrimary ?? "ninguno"} -> ${nextPrimary ?? "ninguno"}`,
          nowIso,
        ]
      );
    }

    await transaction.commit();
    return games;
  } catch (error) {
    if (!transaction.closed) await transaction.rollback();
    throw translateTransactionError(error);
  } finally {
    transaction.close();
  }
}
