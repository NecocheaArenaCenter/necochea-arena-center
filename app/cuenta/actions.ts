"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getCurrentProfile } from "@/lib/auth/session";
import { changePassword, completeForcedPasswordChange } from "@/lib/auth/change-password";
import { getDatabase } from "@/lib/db/client";
import { normalizePhoneParts } from "@/lib/messages/phone.mjs";

type ProfileField = "fullName" | "phone" | "username" | "email";

export type ProfileFormState = {
  ok?: boolean;
  success?: string;
  error?: string;
  fieldErrors?: Partial<Record<ProfileField, string>>;
};

export type PasswordField = "current_password" | "new_password" | "repeat_password";

export type PasswordFormState = {
  ok?: boolean;
  success?: string;
  error?: string;
  fieldErrors?: Partial<Record<PasswordField, string>>;
};

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const USERNAME_PATTERN = /^[a-z0-9_]{3,24}$/;

function getText(formData: FormData, key: string) {
  const value = formData.get(key);
  return typeof value === "string" ? value.trim() : "";
}

function getRaw(formData: FormData, key: string) {
  const value = formData.get(key);
  return typeof value === "string" ? value : "";
}

function errorText(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

// Editable user area: name, phone and nick update in place. Email never changes
// the login identifier directly: a new address is stored in
// auth_accounts.pending_email until a real provider can re-verify it. Role and
// address are intentionally never read from the form (the address column stays
// in the schema but is no longer part of the profile UI).
export async function updateProfileAction(
  _previousState: ProfileFormState,
  formData: FormData
): Promise<ProfileFormState> {
  const profile = await getCurrentProfile();
  if (!profile) {
    return { error: "Tu sesión venció. Volvé a iniciar sesión para editar tu perfil." };
  }

  const fullName = getText(formData, "fullName");
  const phone = normalizePhoneParts(
    getText(formData, "phoneArea"),
    getText(formData, "phoneNumber")
  );
  const username = getText(formData, "username").toLowerCase();
  const email = getText(formData, "email").toLowerCase();
  const fieldErrors: Partial<Record<ProfileField, string>> = {};

  if (fullName.length < 2 || fullName.length > 100) {
    fieldErrors.fullName = "Ingresá tu nombre y apellido (2 a 100 caracteres).";
  }
  if (!phone) {
    fieldErrors.phone = "Ingresá el código de área y el número sin 15 (ej. 2262 y 217319).";
  }
  if (!USERNAME_PATTERN.test(username)) {
    fieldErrors.username = "El nick debe tener entre 3 y 24 caracteres: letras, números o guion bajo.";
  }
  if (email.length > 254 || !EMAIL_PATTERN.test(email)) {
    fieldErrors.email = "Ingresá un correo electrónico válido.";
  }

  if (Object.keys(fieldErrors).length > 0 || !phone) {
    return { fieldErrors };
  }

  const currentEmail = profile.email.toLowerCase();
  const emailChanged = email !== currentEmail;
  const database = getDatabase();
  const transaction = await database.transaction("write");

  try {
    const usernameOwner = await transaction.execute({
      sql: "SELECT id FROM profiles WHERE lower(username) = ? AND id <> ? LIMIT 1",
      args: [username, profile.id],
    });
    if (usernameOwner.rows.length > 0) {
      await transaction.rollback();
      return { fieldErrors: { username: "Ese nick ya está en uso. Elegí otro." } };
    }

    if (emailChanged) {
      const emailOwner = await transaction.execute({
        sql: `SELECT profile_id FROM auth_accounts
              WHERE profile_id <> ? AND (lower(email) = ? OR lower(pending_email) = ?)
              LIMIT 1`,
        args: [profile.id, email, email],
      });
      if (emailOwner.rows.length > 0) {
        await transaction.rollback();
        return { fieldErrors: { email: "Ese correo ya está en uso. Probá con otro." } };
      }
    }

    await transaction.execute({
      sql: `UPDATE profiles
            SET full_name = ?, phone = ?, username = ?
            WHERE id = ?`,
      args: [fullName, phone, username, profile.id],
    });
    await transaction.execute({
      sql: "UPDATE auth_accounts SET pending_email = ? WHERE profile_id = ?",
      args: [emailChanged ? email : null, profile.id],
    });

    await transaction.commit();
  } catch (error) {
    if (!transaction.closed) await transaction.rollback();
    const message = errorText(error);
    if (message.includes("profiles_username_global") || message.includes("profiles.username")) {
      return { fieldErrors: { username: "Ese nick ya está en uso. Elegí otro." } };
    }
    if (message.includes("auth_accounts.email")) {
      return { fieldErrors: { email: "Ese correo ya está en uso. Probá con otro." } };
    }
    console.error("Could not update the NAC profile.", error);
    return { error: "No se pudo guardar tu perfil. Volvé a intentarlo." };
  } finally {
    transaction.close();
  }

  revalidatePath("/");

  return {
    ok: true,
    success: emailChanged
      ? "Perfil actualizado. Te enviamos el cambio de correo a verificación pendiente."
      : "Perfil actualizado.",
  };
}

// Change password: verify the current password against the stored scrypt hash,
// validate the new one with the same rules as sign-up, then update it in place.
// The existing session is intentionally left untouched so the user stays logged in.
export async function changePasswordAction(
  _previousState: PasswordFormState,
  formData: FormData
): Promise<PasswordFormState> {
  const profile = await getCurrentProfile();
  if (!profile) {
    return { error: "Tu sesión venció. Volvé a iniciar sesión para cambiar tu contraseña." };
  }

  const result = await changePassword(getDatabase(), profile.id, {
    currentPassword: getRaw(formData, "current_password"),
    newPassword: getRaw(formData, "new_password"),
    repeatPassword: getRaw(formData, "repeat_password"),
  });

  if (!result.ok) {
    return { fieldErrors: result.fieldErrors, error: result.error };
  }

  revalidatePath("/");

  return { ok: true, success: "Contraseña actualizada. Tu sesión sigue activa." };
}

// Forced change after an admin reset. Only the new password is asked; the
// pending flag is re-checked server-side and cleared on success.
export async function completePasswordChangeAction(
  _previousState: PasswordFormState,
  formData: FormData
): Promise<PasswordFormState> {
  const profile = await getCurrentProfile();
  if (!profile) {
    return { error: "Tu sesión venció. Volvé a iniciar sesión para cambiar tu contraseña." };
  }

  const result = await completeForcedPasswordChange(getDatabase(), profile.id, {
    newPassword: getRaw(formData, "new_password"),
    repeatPassword: getRaw(formData, "repeat_password"),
  });

  if (!result.ok) {
    return { fieldErrors: result.fieldErrors, error: result.error };
  }

  revalidatePath("/");
  redirect("/?cuenta=perfil");
}
