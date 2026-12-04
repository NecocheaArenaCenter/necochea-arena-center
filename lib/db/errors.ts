/**
 * Translation of low-level SQLite/libSQL failures into coarse categories.
 * The raw SQL message is never forwarded to callers; the reservation service
 * maps these categories to domain errors and HTTP-ish status codes.
 */
export type DatabaseErrorKind =
  | "unique"
  | "foreign_key"
  | "check"
  | "not_null"
  | "busy"
  | "unknown";

type ErrorLike = {
  code?: unknown;
  errcode?: unknown;
  message?: unknown;
};

// node:sqlite extended result codes.
const SQLITE_BUSY = 5;
const SQLITE_CONSTRAINT_NOTNULL = 1299;
const SQLITE_CONSTRAINT_PRIMARYKEY = 1555;
const SQLITE_CONSTRAINT_UNIQUE = 2067;
const SQLITE_CONSTRAINT_CHECK = 275;
const SQLITE_CONSTRAINT_FOREIGNKEY = 787;

function fields(error: unknown): ErrorLike {
  return typeof error === "object" && error !== null ? (error as ErrorLike) : {};
}

function codeOf(error: unknown): string {
  const value = fields(error).code;
  return typeof value === "string" ? value : "";
}

function errcodeOf(error: unknown): number | undefined {
  const value = fields(error).errcode;
  return typeof value === "number" ? value : undefined;
}

function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message;
  const value = fields(error).message;
  return typeof value === "string" ? value : "";
}

export function databaseErrorKind(error: unknown): DatabaseErrorKind {
  const code = codeOf(error);
  const errcode = errcodeOf(error);
  const message = messageOf(error);

  if (code === "SQLITE_BUSY" || errcode === SQLITE_BUSY || message.includes("database is locked")) {
    return "busy";
  }
  if (
    code === "SQLITE_CONSTRAINT_PRIMARYKEY" ||
    code === "SQLITE_CONSTRAINT_UNIQUE" ||
    errcode === SQLITE_CONSTRAINT_PRIMARYKEY ||
    errcode === SQLITE_CONSTRAINT_UNIQUE ||
    message.includes("UNIQUE constraint failed") ||
    message.includes("PRIMARY KEY constraint failed")
  ) {
    return "unique";
  }
  if (
    code === "SQLITE_CONSTRAINT_FOREIGNKEY" ||
    errcode === SQLITE_CONSTRAINT_FOREIGNKEY ||
    message.includes("FOREIGN KEY constraint failed")
  ) {
    return "foreign_key";
  }
  if (
    code === "SQLITE_CONSTRAINT_CHECK" ||
    errcode === SQLITE_CONSTRAINT_CHECK ||
    message.includes("CHECK constraint failed")
  ) {
    return "check";
  }
  if (
    code === "SQLITE_CONSTRAINT_NOTNULL" ||
    errcode === SQLITE_CONSTRAINT_NOTNULL ||
    message.includes("NOT NULL constraint failed")
  ) {
    return "not_null";
  }
  return "unknown";
}

export function isBusyError(error: unknown): boolean {
  return databaseErrorKind(error) === "busy";
}

export function isUniqueError(error: unknown): boolean {
  return databaseErrorKind(error) === "unique";
}

/** True when the unique violation came from the reservation_slots claim. */
export function isReservationSlotConflict(error: unknown): boolean {
  return isUniqueError(error) && messageOf(error).includes("reservation_slots");
}

export function isConstraintError(error: unknown): boolean {
  const kind = databaseErrorKind(error);
  return kind === "foreign_key" || kind === "check" || kind === "not_null";
}
