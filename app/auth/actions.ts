"use server";

import { createHash, randomBytes, randomUUID } from "node:crypto";
import { redirect } from "next/navigation";
import { getDatabase } from "@/lib/db/client";
import {
  createPasswordHash,
  createSession,
  destroySession,
  verifyPassword,
} from "@/lib/auth/session";

export type AuthFormState = {
  error?: string;
  success?: string;
  confirmationUrl?: string;
};

function getText(formData: FormData, key: string) {
  const value = formData.get(key);
  return typeof value === "string" ? value.trim() : "";
}

function errorText(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

export async function signUpAction(
  _previousState: AuthFormState,
  formData: FormData
): Promise<AuthFormState> {
  if (process.env.NODE_ENV !== "development") {
    return {
      error: "El registro requiere configurar el envío real de correos antes de habilitarse en producción.",
    };
  }

  const username = getText(formData, "username").toLowerCase();
  const fullName = getText(formData, "fullName");
  const phone = getText(formData, "phone");
  const email = getText(formData, "email").toLowerCase();
  const password = formData.get("password");

  if (!/^[a-z0-9_]{3,24}$/.test(username)) {
    return {
      error: "El nick debe tener entre 3 y 24 caracteres: letras, números o guion bajo.",
    };
  }
  if (fullName.length < 2 || fullName.length > 100) {
    return { error: "Ingresá tu nombre y apellido." };
  }
  if (phone.length < 7 || phone.length > 30) {
    return { error: "Ingresá un teléfono válido con código de área." };
  }
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { error: "Ingresá un correo electrónico válido." };
  }
  if (typeof password !== "string" || password.length < 8 || password.length > 128) {
    return { error: "La contraseña debe tener entre 8 y 128 caracteres." };
  }

  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3000";
  let confirmationUrl: string;
  try {
    const url = new URL("/auth/callback", siteUrl);
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      throw new Error("Unsupported site URL protocol.");
    }
    confirmationUrl = url.toString();
  } catch (error) {
    console.error("NEXT_PUBLIC_SITE_URL is invalid.", error);
    return { error: "La dirección del sitio configurada para confirmar el correo no es válida." };
  }

  const profileId = randomUUID();
  const now = new Date();
  const verificationToken = randomBytes(32).toString("base64url");
  const tokenHash = createHash("sha256").update(verificationToken).digest("hex");
  const expiresAt = new Date(now.getTime() + 24 * 60 * 60 * 1000);
  const passwordHash = await createPasswordHash(password);
  const database = getDatabase();

  // The global unique index (migration 0005) covers demo and real nicks alike.
  const usernameOwner = await database.execute({
    sql: "SELECT 1 FROM profiles WHERE lower(username) = ? LIMIT 1",
    args: [username],
  });
  if (usernameOwner.rows.length > 0) {
    return { error: "Ese nick ya está en uso. Elegí otro." };
  }

  const transaction = await database.transaction("write");

  try {
    await transaction.execute({
      sql: `INSERT INTO profiles
            (id, username, full_name, phone, role, is_demo, created_at)
            VALUES (?, ?, ?, ?, 'user', 0, ?)`,
      args: [profileId, username, fullName, phone, now.toISOString()],
    });
    await transaction.execute({
      sql: `INSERT INTO auth_accounts
            (profile_id, email, password_hash, email_verified_at, created_at)
            VALUES (?, ?, ?, NULL, ?)`,
      args: [profileId, email, passwordHash, now.toISOString()],
    });
    await transaction.execute({
      sql: `INSERT INTO email_verification_tokens (token_hash, profile_id, expires_at, created_at)
            VALUES (?, ?, ?, ?)`,
      args: [tokenHash, profileId, expiresAt.toISOString(), now.toISOString()],
    });
    await transaction.commit();
  } catch (error) {
    if (!transaction.closed) await transaction.rollback();
    const message = errorText(error);
    if (
      message.includes("profiles.username") ||
      message.includes("profiles_username_global")
    ) {
      return { error: "Ese nick ya está en uso. Elegí otro." };
    }
    if (message.includes("auth_accounts.email")) {
      return { error: "Ese correo ya tiene una cuenta. Probá iniciar sesión." };
    }
    console.error("SQLite sign-up failed.", error);
    return { error: "No se pudo completar el registro. Volvé a intentarlo." };
  } finally {
    transaction.close();
  }

  const url = new URL(confirmationUrl);
  url.searchParams.set("token", verificationToken);
  return {
    success: "Cuenta creada. Confirmá tu correo usando este enlace local de desarrollo.",
    confirmationUrl: url.toString(),
  };
}

export async function signInAction(
  _previousState: AuthFormState,
  formData: FormData
): Promise<AuthFormState> {
  const identifier = getText(formData, "identifier").toLowerCase();
  const password = formData.get("password");

  if (!identifier || identifier.length > 254) {
    return { error: "Ingresá tu nick o correo electrónico." };
  }
  if (typeof password !== "string" || password.length === 0 || password.length > 128) {
    return { error: "Ingresá tu contraseña." };
  }
  if (identifier.includes("@") && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(identifier)) {
    return { error: "Ingresá un correo electrónico válido." };
  }
  if (!identifier.includes("@") && !/^[a-z0-9_]{3,24}$/.test(identifier)) {
    return { error: "El nick o la contraseña no son correctos." };
  }

  let mustChangePassword = false;
  try {
    const result = await getDatabase().execute({
      sql: `SELECT p.id, a.password_hash, a.email_verified_at, a.must_change_password
            FROM profiles p
            JOIN auth_accounts a ON a.profile_id = p.id
            WHERE p.is_demo = 0 AND
              (p.username = ? COLLATE NOCASE OR a.email = ? COLLATE NOCASE)
            LIMIT 1`,
      args: [identifier, identifier],
    });
    const account = result.rows[0];
    if (
      !account ||
      typeof account.id !== "string" ||
      typeof account.password_hash !== "string" ||
      !(await verifyPassword(password, account.password_hash))
    ) {
      return { error: "El nick o el correo electrónico no son correctos." };
    }
    if (account.email_verified_at === null) {
      return { error: "Primero confirmá tu correo desde el enlace local de desarrollo." };
    }

    await createSession(account.id);
    mustChangePassword = Number(account.must_change_password) === 1;
  } catch (error) {
    console.error("SQLite sign-in failed.", error);
    return { error: "No se pudo iniciar sesión. Volvé a intentarlo." };
  }

  redirect(mustChangePassword ? "/cuenta/cambiar-password" : "/cuenta");
}

export async function signOutAction() {
  try {
    await destroySession();
  } catch (error) {
    console.error("SQLite sign-out failed.", error);
    redirect("/cuenta?error=logout");
  }
  redirect("/");
}
