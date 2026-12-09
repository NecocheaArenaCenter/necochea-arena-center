export type ReservationStatus =
  | "pending_payment"
  | "reserved"
  | "occupied"
  | "completed"
  | "cancelled";

export type PaymentStatus =
  | "pending"
  | "approved"
  | "rejected"
  | "expired"
  | "refunded"
  | "partially_refunded";

export type PaymentMethod = "mercadopago" | "transfer" | "cash";

export type ReservationVisibility = "public" | "internal";

export type ReservationSource = "online" | "admin";

export type SlotState =
  | "available"
  | "pending_payment"
  | "reserved"
  | "occupied"
  | "completed"
  | "maintenance";

export type AvailabilitySlot = {
  start: string;
  state: SlotState;
};

export type AvailabilityBox = {
  id: string;
  side: "A" | "B";
  number: number;
  slots: AvailabilitySlot[];
};

/**
 * Server-calculated availability. It never carries reservation ids, organizer
 * usernames or player profiles: internal reservations still block their slots
 * but are indistinguishable from public ones here (no PII leaks).
 */
export type Availability = {
  date: string;
  openingTime: string;
  closingTime: string;
  slotDurationMinutes: number;
  boxes: AvailabilityBox[];
};

/** Public projection of a reservation. Deliberately omits organizer and players. */
export type PublicReservationSummary = {
  id: string;
  date: string;
  endDate: string;
  startTime: string;
  endTime: string;
  durationHours: number;
  status: ReservationStatus;
  paymentStatus: PaymentStatus;
  paymentMethod: PaymentMethod | null;
  boxIds: string[];
  /** Ordered game selection resolved from reservation_games (archived included). */
  games: ReservationGame[];
};

export type SlotConflict = {
  date: string;
  boxId: string;
  slotStart: string;
};

export type ReservationGame = {
  id: string;
  title: string;
  is_active: number;
  position: number;
};

export type CreateReservationInput = {
  organizerProfileId: string;
  date: string;
  startTime: string;
  durationHours: number;
  playerProfileIds: readonly string[];
  preferredBoxId?: string | null;
  paymentMethod: PaymentMethod;
  source?: ReservationSource;
  visibility?: ReservationVisibility;
  /** Admin-only: date of the end (next day when crossing midnight). */
  endDate?: string;
  /** Ordered game selection. Position 0 is the primary game (preload contract). */
  gameIds?: readonly string[];
  /** Injectable clock, used by tests and by "not in the past" validation. */
  now?: Date;
};

export type CreateReservationResult = {
  reservationId: string;
  date: string;
  endDate: string;
  startTime: string;
  endTime: string;
  durationHours: number;
  status: ReservationStatus;
  paymentStatus: PaymentStatus;
  paymentMethod: PaymentMethod;
  visibility: ReservationVisibility;
  organizerProfileId: string;
  playerProfileIds: string[];
  boxIds: string[];
  /** Ordered selection of games attached to the reservation. */
  games: ReservationGame[];
  /** Whether the assigned PCs form a same-side contiguous run. */
  contiguous?: boolean;
  /** Present when the allocation is not contiguous (organizer-facing warning). */
  warning?: string | null;
  hourlyPriceArs: number;
  totalPriceArs: number;
  transferAlias?: string;
  initPoint?: string;
};

export class ReservationError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details?: unknown;

  constructor(message: string, code: string, status: number, details?: unknown) {
    super(message);
    this.name = new.target.name;
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export class ValidationError extends ReservationError {
  constructor(message: string, details?: unknown) {
    super(message, "validation_error", 422, details);
  }
}

export class SlotConflictError extends ReservationError {
  readonly conflicts: SlotConflict[];

  constructor(conflicts: SlotConflict[], message = "La franja ya está tomada.") {
    super(message, "slot_conflict", 409, { conflicts });
    this.conflicts = conflicts;
  }
}

export class InsufficientBoxesError extends ReservationError {
  constructor(message = "No hay suficientes boxes disponibles para ese horario.", details?: unknown) {
    super(message, "insufficient_boxes", 409, details);
  }
}

export class MaintenanceConflictError extends ReservationError {
  constructor(message = "El box elegido está en mantenimiento en ese horario.", details?: unknown) {
    super(message, "maintenance_conflict", 409, details);
  }
}

export class PaymentMethodUnavailableError extends ReservationError {
  constructor(message = "La transferencia no está disponible en este momento.") {
    super(message, "payment_method_unavailable", 422);
  }
}

export class ServiceUnavailableError extends ReservationError {
  constructor(message = "La base está ocupada. Reintentá en unos segundos.", details?: unknown) {
    super(message, "unavailable", 503, details);
  }
}
