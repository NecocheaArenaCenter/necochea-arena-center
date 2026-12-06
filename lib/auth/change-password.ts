import type { DatabaseClient } from "../db/driver";
import { createPasswordHash, verifyPassword } from "./password";

export type ChangePasswordField = "current_password" | "new_password" | "repeat_password";
export type ChangePasswordFieldErrors = Partial<Record<ChangePasswordField, string>>;

export type ChangePasswordResult =
  | { ok: true }
  | { ok: false; fieldErrors: ChangePasswordFieldErrors; error?: string };

const PASSWORD_MIN = 8;
const PASSWORD_MAX = 128;

// Session-independent core used by the `changePasswordAction` server action.
// It takes the DatabaseClient explicitly so the regression test can run it
// against a throwaway copy of the schema.
export async function changePassword(
  database: DatabaseClient,
  profileId: string,
  input: { currentPassword: string; newPassword: string; repeatPassword: string }
): Promise<ChangePasswordResult> {
  const fieldErrors: ChangePasswordFieldErrors = {};

  if (input.newPassword.length < PASSWORD_MIN || input.newPassword.length > PASSWORD_MAX) {
    fieldErrors.new_password = "La contraseña nueva debe tener entre 8 y 128 caracteres.";
  }
  if (input.newPassword !== input.repeatPassword) {
    fieldErrors.repeat_password = "Las contraseñas nuevas no coinciden.";
  }

  const account = await database.execute({
    sql: "SELECT password_hash FROM auth_accounts WHERE profile_id = ?",
    args: [profileId],
  });
  const passwordHash = account.rows[0]?.password_hash;
  if (typeof passwordHash !== "string") {
    return {
      ok: false,
      fieldErrors,
      error: "No encontramos tu cuenta para cambiar la contraseña.",
    };
  }
  if (!(await verifyPassword(input.currentPassword, passwordHash))) {
    fieldErrors.current_password = "La contraseña actual no es correcta.";
  }

  if (Object.keys(fieldErrors).length > 0) {
    return { ok: false, fieldErrors };
  }

  const newPasswordHash = await createPasswordHash(input.newPassword);
  await database.execute({
    sql: "UPDATE auth_accounts SET password_hash = ?, must_change_password = 0 WHERE profile_id = ?",
    args: [newPasswordHash, profileId],
  });

  return { ok: true };
}

// Forced change used after an admin password reset. The temporary password is
// already valid for the session, so no current password is requested. The
// server-side flag check prevents this path from being used as a bypass.
export async function completeForcedPasswordChange(
  database: DatabaseClient,
  profileId: string,
  input: { newPassword: string; repeatPassword: string }
): Promise<ChangePasswordResult> {
  const fieldErrors: ChangePasswordFieldErrors = {};

  if (input.newPassword.length < PASSWORD_MIN || input.newPassword.length > PASSWORD_MAX) {
    fieldErrors.new_password = "La contraseña nueva debe tener entre 8 y 128 caracteres.";
  }
  if (input.newPassword !== input.repeatPassword) {
    fieldErrors.repeat_password = "Las contraseñas nuevas no coinciden.";
  }

  const account = await database.execute({
    sql: "SELECT password_hash, must_change_password FROM auth_accounts WHERE profile_id = ?",
    args: [profileId],
  });
  const row = account.rows[0];
  if (typeof row?.password_hash !== "string") {
    return {
      ok: false,
      fieldErrors,
      error: "No encontramos tu cuenta para cambiar la contraseña.",
    };
  }
  if (Number(row.must_change_password) !== 1) {
    return {
      ok: false,
      fieldErrors: {},
      error: "No hay un cambio de contraseña pendiente.",
    };
  }

  if (Object.keys(fieldErrors).length > 0) {
    return { ok: false, fieldErrors };
  }

  const newPasswordHash = await createPasswordHash(input.newPassword);
  await database.execute({
    sql: "UPDATE auth_accounts SET password_hash = ?, must_change_password = 0 WHERE profile_id = ?",
    args: [newPasswordHash, profileId],
  });

  return { ok: true };
}
